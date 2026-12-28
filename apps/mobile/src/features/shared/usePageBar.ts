import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useMemo } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { needsHeaderBlur } from "@/lib/nav";
import { usePane } from "@/ui/pane";

/** The bar's height where no stack measures one (a peek, which has no bar): the iPhone's. */
const PEEK_BAR = 44;
const IOS = Platform.OS === "ios";
/** iOS 26's bar goes on for this much under its buttons. */
const UNDER_BUTTONS = IOS && !needsHeaderBlur(Platform.OS, Platform.Version) ? 10 : 0;

/** What the bar's buttons take at its end, with some air before them. */
const endRoom = (buttons: number) => (IOS ? 24 + 44 * Math.max(1, buttons) : 12 + 48 * buttons);
/** The same on iOS 26, whose buttons share one glass capsule: 54 each, 10 from the screen's edge. */
const capsuleRoom = (buttons: number) => 20 + 54 * Math.max(1, buttons);

/**
 * The bar over a page that runs under it: where it ends (`bar`), and for a small title the page draws there itself, the
 * line its buttons stand on (`row`) and the room so many of them take at its end (`end`).
 */
export function usePageBar(): {
  bar: number;
  row: { top: number; height: number };
  end: (buttons: number) => number;
} {
  const { top } = useSafeAreaInsets();
  // The stack's own measure (Android's toolbar is taller than iOS's bar, a pane's bar is its own), read without
  // `useHeaderHeight`, which throws where no stack's header is.
  const measured = useContext(HeaderHeightContext);
  const inPane = usePane() !== null;
  const bar = measured || top + PEEK_BAR;
  const under = measured && !inPane ? UNDER_BUTTONS : 0;
  const end = under ? capsuleRoom : endRoom;
  return useMemo(() => ({ bar, row: { top, height: bar - top - under }, end }), [bar, top, under, end]);
}
