import { useRef } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";

/** A list that takes more rows as its end comes near: `more` gives them, `of` says which list it is. */
export interface Grows {
  of: string;
  more: () => void;
}

/** How far ahead of its end a list is asked for more, in screens of it. */
const NEAR_END = 1.5;

/** Whether the end of a list (`content` long, scrolled to `y` on a `screen` that tall) comes near. */
export function nearsEnd(y: number, screen: number, content: number): boolean {
  "worklet";
  return content > 0 && screen > 0 && content - y - screen < screen * NEAR_END;
}

/** Told of a scroll this often (ms): enough to be ahead of a finger, too little to hold it. */
const TOLD_EVERY_MS = 100;

/**
 * Asks a page's list for more rows as its end comes near, once for each length its content has: for a page that draws
 * nothing by its scroll. Where the bar follows the scroll on the UI thread the list is asked from there
 * (`LargeTitleScreen`).
 */
export function useGrowsNearEnd(grows: Grows | undefined) {
  const at = useRef({ y: 0, screen: 0, content: 0 });
  const asked = useRef({ of: "", content: 0 });
  if (!grows) return null;
  const look = (now: Partial<typeof at.current>) => {
    Object.assign(at.current, now);
    const { y, screen, content } = at.current;
    if (!nearsEnd(y, screen, content)) return;
    if (asked.current.of === grows.of && asked.current.content === content) return;
    asked.current = { of: grows.of, content };
    grows.more();
  };
  return {
    scrollEventThrottle: TOLD_EVERY_MS,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => look({ y: e.nativeEvent.contentOffset.y }),
    onLayout: (e: LayoutChangeEvent) => look({ screen: e.nativeEvent.layout.height }),
    onContentSizeChange: (_width: number, height: number) => look({ content: height }),
  };
}
