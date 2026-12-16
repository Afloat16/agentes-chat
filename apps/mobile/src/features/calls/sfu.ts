import type { CallMediaList, IceServer, Layer, MediaRequest, MediaResponse, TrackName } from "./types";

/**
 * The shared media engine's contract (one device = one media session = one RTCPeerConnection, every mutation queued),
 * the same for the web and the phone.
 */

export interface SfuDeps {
  media(req: MediaRequest): Promise<MediaResponse>;
  createPeer(iceServers: IceServer[]): RTCPeerConnection;
  iceServers: IceServer[];
  /** How long candidates gather before the first offer; default 1500. */
  gatherMs?: number;
}

export interface SfuSession {
  readonly sessionId: string;
  publish(
    name: TrackName,
    track: MediaStreamTrack,
    layers?: { rid: Layer; scaleResolutionDownBy: number; maxBitrate?: number }[],
  ): Promise<void>;
  unpublish(name: TrackName): Promise<void>;
  /** On every change, and the 10 s heartbeat. */
  setState(state: { mic: boolean; camera: boolean; screen: boolean }): void;
  /** null unsubscribes; diffed and batched. */
  want(identity: string, name: TrackName, layer: Layer | null): void;
  apply(list: CallMediaList): void;
  onTrack(cb: (identity: string, name: TrackName, track: MediaStreamTrack | null) => void): () => void;
  onList(cb: (list: CallMediaList) => void): () => void;
  onStatus(cb: (status: "connected" | "reconnecting" | "ended") => void): () => void;
  close(): Promise<void>;
}

export type OpenSfu = (deps: SfuDeps, first: { mic: MediaStreamTrack | null }) => Promise<SfuSession>;

// ponytail: placeholder until packages/client ships the shared engine; this file's body then becomes a re-export.
export const openSfu: OpenSfu = () => Promise.reject(new Error("media engine missing"));
