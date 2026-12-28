import { GlassView } from "expo-glass-effect";
import { useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  Keyframe,
  LayoutAnimationConfig,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DOCK, dockCorner, dockLift, footGround, footOver } from "./dock-shape";
import { FADE_OUT } from "./entrances";
import { composerGlass, dockSurface, dockVeil } from "./field-surface";
import { liquidHere } from "./Glass";
import { useContentWidth, usePane, useReadableSide } from "./pane";
import { FootGround } from "./TabFoot";
import { os } from "./Text";
import { ToastAnchorInView } from "./Toast";
import { useFoldRoom } from "./TwoPane";
import { motion, useTheme } from "./theme";

const AnimatedGlass = Animated.createAnimatedComponent(GlassView);

/** From one shape to the next. */
const MORPHS = { duration: 400, dampingRatio: 0.88 } as const;
/** The same shape a line taller, as one writes. */
const GROWS = { duration: motion.fast, easing: motion.easeOut } as const;
/** What a shape says waits for what the last one said to be nearly gone, so two lines are never read one over the other. */
const SAYS = new Keyframe({ 0: { opacity: 0 }, 100: { opacity: 1, easing: motion.easeOut } })
  .duration(motion.base)
  .delay(60);

export interface DockShape {
  /** Names it: under the same name the glass only grows with what it holds, under another it turns into this one. */
  key: string;
  height: number;
  /** How far from the screen's sides (the page's own, by default). */
  side?: number | undefined;
  /** What it holds, laid out once at this shape's own size, whatever the glass measures on its way to it. */
  content: ReactNode;
}

/**
 * The one glass that floats at the foot of a page (ADR 0339), in place of a bar over a bar: the page says its shape and
 * it turns from one into the next where it stands, what it says changing as it goes. It rides the keyboard of any field
 * of the page, its own or the page's. On iOS 26 it is the system's Liquid Glass; elsewhere the lifted fill of the
 * search's field at the tabs' foot, whose place it takes, so from a place into a page the glass never moves.
 *
 * `ground`: what scrolls under it dissolves into the page's color before it. `null` over a drawing that runs to the
 * screen's edges, whatever it holds: its words then have a ground of their own in the glass (`dockVeil`). Place it last
 * in the page, which keeps `dockRoom` at its own end.
 */
export function Dock({ shape, ground }: { shape: DockShape; ground?: null }) {
  const theme = useTheme();
  const { colors, fieldEdges, scheme } = theme;
  const insets = useSafeAreaInsets();
  const below = usePane()?.below ?? 0;
  const width = useContentWidth();
  const edge = (shape.side ?? DOCK.side) + useReadableSide();
  const fold = useFoldRoom();
  const left = edge + (fold?.left ?? 0);
  const right = edge + (fold?.right ?? 0);
  const glass = composerGlass(liquidHere, theme);
  const rest = footOver(os, insets.bottom);
  const lift = useRide(rest, below);
  const box = useBox({ left, right, height: shape.height, corner: dockCorner(shape.height) }, shape.key);
  const rides = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.get() }] }), [lift]);
  const placed = useAnimatedStyle(() => ({
    left: box.left.get(),
    right: box.right.get(),
    height: box.height.get(),
    borderRadius: box.corner.get(),
  }));
  const corners = useAnimatedStyle(() => ({ borderRadius: box.corner.get() }));
  const top = rest + DOCK.height;
  const bar = useMemo(() => ({ lift, ground: footGround(top, glass) }), [lift, top, glass]);
  const veil = glass && ground === null ? { backgroundColor: dockVeil(colors, fieldEdges) } : null;
  return (
    <>
      {ground === null ? null : <FootGround bar={bar} color={colors.bg} />}
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, rides]}>
        <Animated.View style={[styles.box, { bottom: rest }, glass ? null : dockSurface(colors, fieldEdges), placed]}>
          {glass ? (
            <AnimatedGlass
              glassEffectStyle="regular"
              // What stands on it draws its own presses.
              isInteractive={false}
              colorScheme={scheme}
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, styles.glass, corners]}
            />
          ) : null}
          <Animated.View style={[StyleSheet.absoluteFill, styles.clip, veil, corners]}>
            <LayoutAnimationConfig skipEntering>
              <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
                <Animated.View
                  key={shape.key}
                  entering={theme.reducedMotion ? undefined : SAYS}
                  exiting={theme.reducedMotion ? undefined : FADE_OUT}
                  pointerEvents="box-none"
                  style={styles.layer}
                >
                  <View style={{ width: width - left - right, height: shape.height }}>{shape.content}</View>
                </Animated.View>
              </View>
            </LayoutAnimationConfig>
          </Animated.View>
        </Animated.View>
      </Animated.View>
      {Platform.OS === "android" ? (
        <ToastAnchorInView height={rest + shape.height} ridesKeyboard keyboardLift={rest - DOCK.keys.gap + below} />
      ) : null}
    </>
  );
}

/**
 * How much of its page's foot the glass takes while it is `height` tall, the keyboard under it too: what a page that
 * moves by a camera of its own (a sheet, a drawing) keeps clear of. One that scrolls keeps `dockRoom` at its end.
 */
export function useDockRoom(height: number): SharedValue<number> {
  const rest = footOver(os, useSafeAreaInsets().bottom);
  const lift = useRide(rest, usePane()?.below ?? 0);
  return useDerivedValue(() => rest + lift.get() + height + DOCK.air, [rest, lift, height]);
}

/**
 * How far the glass stands over its place, as the keyboard goes. Whose keyboard it is is settled while it is down: the
 * page's in front. So a page that has another over it by the time one comes up keeps its glass at its foot, and one that
 * comes back while the other's keyboard still leaves doesn't jump to meet it.
 */
function useRide(rest: number, below: number): SharedValue<number> {
  const { height } = useReanimatedKeyboardAnimation();
  const focused = useIsFocused();
  const front = useSharedValue(focused);
  const mine = useSharedValue(focused);
  useEffect(() => front.set(focused), [focused, front]);
  useAnimatedReaction(
    () => (height.get() === 0 ? front.get() : null),
    (now) => {
      if (now !== null) mine.set(now);
    },
    [height, front, mine],
  );
  return useDerivedValue(() => (mine.get() ? dockLift(-height.get() - below, rest) : 0), [height, mine, below, rest]);
}

interface Box {
  left: number;
  right: number;
  height: number;
  corner: number;
}

/** The glass on its way to `to`: a spring from one shape to the next, at once with Reduce Motion. */
function useBox(to: Box, key: string): Record<keyof Box, SharedValue<number>> {
  const { reducedMotion } = useTheme();
  const box = {
    left: useSharedValue(to.left),
    right: useSharedValue(to.right),
    height: useSharedValue(to.height),
    corner: useSharedValue(to.corner),
  };
  const last = useRef(key);
  const { left, right, height, corner } = box;
  useLayoutEffect(() => {
    const same = last.current === key;
    last.current = key;
    const go = (v: number) => (reducedMotion ? v : same ? withTiming(v, GROWS) : withSpring(v, MORPHS));
    left.set(go(to.left));
    right.set(go(to.right));
    height.set(go(to.height));
    corner.set(go(to.corner));
  }, [key, to.left, to.right, to.height, to.corner, reducedMotion, left, right, height, corner]);
  return box;
}

const styles = StyleSheet.create({
  box: { position: "absolute", borderCurve: "continuous" },
  // Not clipped to its box: the shadow the system draws around its glass is what lifts it.
  glass: { borderCurve: "continuous", overflow: "visible" },
  clip: { borderCurve: "continuous", overflow: "hidden" },
  // Each shape's words stand where they will be from the start, and the glass opens over them.
  layer: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "flex-end" },
});
