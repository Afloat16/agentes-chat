import { requireNativeView, requireOptionalNativeModule } from "expo";
import { LinearGradient } from "expo-linear-gradient";
import { memo, useMemo } from "react";
import { Platform, type StyleProp, StyleSheet, View, type ViewProps, type ViewStyle } from "react-native";
import { type Edge, edgeStrengths, edgeWash, type Wash } from "./edge-blur";
import { withAlpha } from "./palette";
import { useTheme } from "./theme";

/**
 * The soft edges' blur: iOS only. The one switch for it: off, a conversation keeps only the wash under the bar, and the
 * field's box its own ground.
 */
export const EDGE_BLUR = Platform.OS === "ios" && requireOptionalNativeModule("ChatEdge") !== null;

const Material = EDGE_BLUR
  ? requireNativeView<ViewProps & { dark: boolean; strengths: number[] }>("ChatEdge", "ChatEdgeView")
  : null;
const Anchor =
  EDGE_BLUR && Number.parseInt(String(Platform.Version), 10) >= 26
    ? requireNativeView<ViewProps>("ChatEdge", "ChatScrollAnchor")
    : null;

/**
 * Keeps the list's native top scroll edge off while the conversation is on screen (it ended at the navigation bar,
 * halfway through the name pill), and turns it back on as the conversation leaves the window: React Native hands a list
 * that leaves the screen to the next screen that mounts one, and an edge left off there took the system's edge effect
 * from under that screen's bar (You, Settings: rows sharp under the title and the clock).
 */
export const chatScrollAnchor = Anchor ? (
  <Anchor pointerEvents="none" collapsable={false} style={{ position: "absolute", width: 0, height: 0 }} />
) : null;

/**
 * Where a conversation goes under the floating bar or the field (`edge`): it blurs more and more toward the screen's
 * edge (`edgeStrengths`) under a wash of the page's `color` (`edgeWash`), as the system's soft edge does under its own
 * bars, so a message passing there dissolves instead of being cut by a ruler. Sized and placed by `style`; never in
 * the way of a touch. `wash: false` over a background, whose own band (`WallpaperBand`) is the wash; stops of its own
 * under the message field's glass (`glassGround`). The wash alone on Android, on builds without the native view and with
 * Reduce Transparency.
 */
export const EdgeBlur = memo(function EdgeBlur({
  edge,
  color,
  hold,
  wash = true,
  style,
}: {
  edge: Edge;
  color: string;
  /** How far from the edge the wash stays strong, as a share of the band (`edgeWash`). */
  hold: number;
  wash?: boolean | Wash;
  style?: StyleProp<ViewStyle>;
}) {
  const { scheme, reducedTransparency } = useTheme();
  const strengths = useMemo(() => edgeStrengths(edge, hold), [edge, hold]);
  const { alphas, locations } = typeof wash === "object" ? wash : edgeWash(edge, hold);
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.band, style]}
    >
      {Material && !reducedTransparency ? (
        <Material dark={scheme === "dark"} strengths={strengths} style={StyleSheet.absoluteFill} />
      ) : null}
      {wash ? (
        <LinearGradient colors={washColors(color, alphas)} locations={locations} style={StyleSheet.absoluteFill} />
      ) : null}
    </View>
  );
});

/** The page's color at each of a wash's alphas, as the gradient takes them (two at least). */
function washColors(color: string, alphas: Wash["alphas"]): [string, string, ...string[]] {
  const [first, second, ...rest] = alphas;
  return [withAlpha(color, first), withAlpha(color, second), ...rest.map((alpha) => withAlpha(color, alpha))];
}

const styles = StyleSheet.create({
  band: { position: "absolute", left: 0, right: 0, overflow: "hidden" },
});
