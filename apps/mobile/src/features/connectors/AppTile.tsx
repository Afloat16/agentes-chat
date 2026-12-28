import type { ComponentProps } from "react";
import { StyleSheet, View } from "react-native";
import { Icon, type IconName, PressScale, Text } from "@/ui";
import { corners, RADIUS } from "@/ui/radius";
import { SPACE } from "@/ui/rhythm";
import { useColors } from "../shared/hooks";
import { ConnectorIcon } from "./ConnectorIcon";

/** An app's side on a shelf of them. */
export const APP_TILE = 70;
const LOGO = 32;
/** The name under it is pressed with it. */
const NAMED = { bottom: 40 };

/** An app as it stands on a shelf: its mark on a soft tile, its name under it. `icon`: one of ours in a mark's place. */
export function AppTile({
  name,
  def = null,
  image,
  icon,
  onPress,
}: {
  name: string;
  icon?: IconName;
  onPress: () => void;
} & Partial<Pick<ComponentProps<typeof ConnectorIcon>, "def" | "image">>) {
  const c = useColors();
  return (
    <View style={styles.app}>
      <PressScale
        to={0.94}
        onPress={onPress}
        hitSlop={NAMED}
        accessibilityRole="button"
        accessibilityLabel={name}
        style={[styles.tile, { backgroundColor: c.raised }]}
        contentStyle={styles.centred}
      >
        {icon ? (
          <Icon name={icon} size={LOGO - SPACE[1]} color={c.ink} />
        ) : (
          <ConnectorIcon def={def} image={image ?? null} label={name} size={LOGO} bare />
        )}
      </PressScale>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.named}
      >
        <Text variant="caption" numberOfLines={2} style={styles.name}>
          {name}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  app: { width: APP_TILE, gap: SPACE[2] },
  tile: {
    height: APP_TILE,
    borderCurve: "continuous",
    ...corners(RADIUS.section, RADIUS.section, RADIUS.section, RADIUS.sm),
  },
  centred: { alignItems: "center", justifyContent: "center" },
  // A little into the room beside it on each side, for a name longer than its tile.
  named: { marginHorizontal: -SPACE[1] },
  name: { textAlign: "center" },
});
