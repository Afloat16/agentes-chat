import { usePreventRemove } from "expo-router";
import { createContext, useContext, useLayoutEffect, useRef } from "react";

/** What a screen held does as it would go: it asks, or nothing. `repeat` lets it go. */
export type OnLeave = (leaving: { repeat: () => void }) => void;

/**
 * Set by a section's sheet (`SectionSheetStack`): a screen in it holds the whole sheet up, and is asked when it is
 * flicked away. The function returned lets the sheet go.
 */
export const HoldSheet = createContext<((ask: OnLeave) => () => void) | null>(null);

/**
 * While `on`, this screen doesn't go: back, the edge's swipe, or a flick on the section's sheet it stands in call
 * `onLeave` instead. The router alone holds a screen in its own stack: a flick takes the sheet away on the system's
 * side, and the router hears of it once nothing is left to keep.
 */
export function useHoldScreen(on: boolean, onLeave: OnLeave) {
  const holdSheet = useContext(HoldSheet);
  const letGo = usePreventRemove(on, onLeave);
  const latest = useRef(onLeave);
  useLayoutEffect(() => {
    latest.current = onLeave;
  });
  useLayoutEffect(() => {
    if (!on || !holdSheet) return;
    return holdSheet(({ repeat }) =>
      latest.current({
        repeat: () => {
          letGo();
          repeat();
        },
      }),
    );
  }, [on, holdSheet, letGo]);
}
