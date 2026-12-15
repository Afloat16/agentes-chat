import type { CallBackground } from "@agenteschat/client/lib/call-backgrounds";
import { CALL_ART_PIXEL } from "@agenteschat/ui/sky/call-art";
import { BackgroundProcessor, type BackgroundProcessorWrapper } from "#segmenter";
import { CALL_ART_H, CALL_ART_W, paintCallArtOn } from "../lib/call-art-paint";

/**
 * The camera's background, cut out on this device (loaded only when someone picks one): the segmentation runtime
 * and its model are served by this server (the build copies them, see vite.config.ts), never fetched from elsewhere.
 */
/** Set by the build (vite.config.ts): the runtime's versioned folder. */
declare const __SEGMENTER_DIR__: string;
export const SEGMENTER_FILES = typeof __SEGMENTER_DIR__ === "string" ? __SEGMENTER_DIR__ : "/assets/segmenter";
/** The model, a static file of the app (apps/web/public). */
const MODEL_URL = "/segmenter.tflite";

const arts = new Map<string, Promise<string>>();

/** One of the product's pictures as an image address at the camera's size, painted once per page. */
export function artUrl(background: Extract<CallBackground, { kind: "art" }>): Promise<string> {
  let url = arts.get(background.id);
  if (!url) {
    url = new Promise<string>((resolve, reject) => {
      const sky = document.createElement("canvas");
      const out = document.createElement("canvas");
      out.width = CALL_ART_W * CALL_ART_PIXEL;
      out.height = CALL_ART_H * CALL_ART_PIXEL;
      const ctx = out.getContext("2d");
      if (!ctx || !paintCallArtOn(sky, background.id)) return reject(new Error("no canvas"));
      // Scaled up in whole squares, never smoothed: the pixel world stays pixels.
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sky, 0, 0, out.width, out.height);
      out.toBlob((blob) => (blob ? resolve(URL.createObjectURL(blob)) : reject(new Error("no picture"))), "image/png");
    });
    arts.set(background.id, url);
    url.catch(() => arts.delete(background.id));
  }
  return url;
}

/** The camera's own track, as the media room gives it. */
export interface CameraTrack {
  setProcessor(processor: BackgroundProcessorWrapper): Promise<void>;
  stopProcessor(): Promise<void>;
}

const processors = new WeakMap<CameraTrack, BackgroundProcessorWrapper>();

/** Puts `background` behind the person on this camera track, switching in place when one is on already. */
export async function applyBackground(track: CameraTrack, background: CallBackground): Promise<void> {
  const current = processors.get(track);
  if (background.kind === "off") {
    if (current) {
      processors.delete(track);
      await track.stopProcessor();
    }
    return;
  }
  const mode =
    background.kind === "blur"
      ? ({ mode: "background-blur", blurRadius: background.radius } as const)
      : ({ mode: "virtual-background", imagePath: await artUrl(background) } as const);
  if (current) return current.switchTo(mode);
  const processor = BackgroundProcessor({
    ...mode,
    assetPaths: { tasksVisionFileSet: SEGMENTER_FILES, modelAssetPath: MODEL_URL },
  });
  processors.set(track, processor);
  await track.setProcessor(processor);
}
