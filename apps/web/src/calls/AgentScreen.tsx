import type { DesktopViewState } from "@agenteschat/client";
import { useEffect, useRef, useState } from "react";
import { DesktopView } from "@/components/desktop/DesktopView";
import { liveCanvas } from "@/lib/canvas";

/**
 * An agent's computer shown in the call when it shares its screen: the computer's own live view, watch only, as a
 * browser card shows it (ADR 0058 §7), waking its computer when it sleeps: the agent chose to show it. Who may not watch
 * that computer gets the agent's face back (`onView`). `onShape`: the screen's width over its height, once it shows and
 * whenever its computer changes it.
 */
export default function AgentScreen({
  agentId,
  name,
  onView,
  onShape,
}: {
  agentId: string;
  name: string;
  onView: (state: DesktopViewState) => void;
  onShape: (shape: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!live || !el) return;
    // The viewer's canvas has the computer's own size in its attributes; only its style is scaled to the tile.
    const read = () => {
      const canvas = liveCanvas(el);
      if (canvas?.width && canvas.height) onShape(canvas.width / canvas.height);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(el, { subtree: true, childList: true, attributeFilter: ["width", "height"] });
    return () => watch.disconnect();
  }, [live, onShape]);
  return (
    <div ref={box} className="call-agent-screen">
      <DesktopView
        preview
        wake
        agentId={agentId}
        name={name}
        computer=""
        // Only its covers read these, and a preview shows none but "opening".
        edition="selfhost"
        machine={null}
        canTakeOver={false}
        onView={(state) => {
          setLive(state === "live");
          onView(state);
        }}
      />
    </div>
  );
}
