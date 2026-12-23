import { onSight, outOfSight } from "@agenteschat/ui/sight";
import { recorderHandle } from "../recorder/handle";

/** A quick look at another window loses nothing. */
export const UNSEEN_MS = 10_000;

/**
 * Says `true` once nobody has been able to see `el` for `UNSEEN_MS` and `false` as soon as someone can again, so what
 * streams to it can stop meanwhile. A window of its own (a popped-out call) stays in sight whatever covers the page,
 * and a recording films its page for good. Returns the unsubscribe.
 */
export function onUnseen(el: Element, cb: (unseen: boolean) => void): () => void {
  if (recorderHandle() || el.ownerDocument !== document) return () => {};
  let unseen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = () => {
    if (outOfSight()) {
      if (!unseen)
        timer ??= setTimeout(() => {
          unseen = true;
          cb(true);
        }, UNSEEN_MS);
      return;
    }
    clearTimeout(timer);
    timer = undefined;
    if (!unseen) return;
    unseen = false;
    cb(false);
  };
  const off = onSight(read);
  read();
  return () => {
    off();
    clearTimeout(timer);
  };
}
