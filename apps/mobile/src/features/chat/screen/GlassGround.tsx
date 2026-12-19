import { useState } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { EdgeBlur } from "@/ui/EdgeBlur";
import { glassGround } from "@/ui/edge-blur";

/**
 * The ground under the field's glass on a plain page (`DockBox`): the conversation keeps passing under the box, blurred
 * whole from its top down and under a light wash of the page's color (`glassGround`), so the glass shows the colors
 * going by behind it, never their words; the wash grows to the page's color at the foot. On the page's color alone the
 * glass had nothing to show and read as a flat white plate. The stops are in points (`lead` over the box's top, `foot`
 * under the field), so the band is measured as laid out, from `lead + atRest + foot` (the box with one line in its
 * field) until then; in a leaf of its own, so the box growing with its field never draws the whole dock again.
 */
export function GlassGround({
  lead,
  atRest,
  foot,
  color,
  style,
}: {
  lead: number;
  atRest: number;
  foot: number;
  color: string;
  style?: StyleProp<ViewStyle>;
}) {
  const [band, setBand] = useState(lead + atRest + foot);
  const ground = glassGround(band, lead, foot);
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, style]}
      onLayout={(e) => setBand(e.nativeEvent.layout.height)}
    >
      <EdgeBlur edge="bottom" color={color} hold={ground.hold} wash={ground} style={StyleSheet.absoluteFill} />
    </View>
  );
}
