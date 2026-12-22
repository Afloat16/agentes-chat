import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");
/** A function's text, from its signature to the next top-level declaration. */
const body = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return source.slice(from, source.indexOf(end, from + start.length));
};

describe("the kit on Android and iOS alike", () => {
  test("Android's touch feedback is the system's own, never the vibration motor, and nothing on phones without it", () => {
    const haptics = src("ui/haptics.ts");
    expect(haptics).toContain("Haptics.performAndroidHapticsAsync(haptic as Haptics.AndroidHaptics).catch(() => {});");
    // A constant newer than the phone plays nothing: no discordant stand-in (and expo-haptics rejects it anyway).
    expect(haptics).toContain('"segment-tick": 34,');
    expect(haptics).toContain('"toggle-on": 34,');
    expect(haptics).toContain('"toggle-off": 34,');
    expect(haptics).toContain("confirm: 30,");
    expect(haptics).toContain("reject: 30,");
    expect(haptics).toContain("if (since !== undefined && ANDROID_API < since) return;");
    expect(haptics).not.toContain("since.older");
    // Every kind but the plain tap answers on Android before the iOS generators (impact, selection, notification).
    const kinds = body(haptics, "export const haptics = {", "\n};");
    for (const [kind, android] of [
      ["firm", 'android("virtual-key")'],
      ["medium", 'android("long-press")'],
      ["selection", 'android("segment-tick")'],
      ["toggle", 'android(on ? "toggle-on" : "toggle-off")'],
      ["success", 'android("confirm")'],
      ["warning", 'android("reject")'],
      ["error", 'android("reject")'],
    ] as const) {
      const one = body(kinds, `  ${kind}: (`, "\n  },");
      expect({ kind, android: one.includes(`if (ANDROID) return ${android};`) }).toEqual({ kind, android: true });
    }
    // A plain tap (a press, a send) plays nothing on Android, as Material's presses don't.
    const light = body(kinds, "  light: () => {", "\n  },");
    expect(light).toMatch(/light: \(\) => \{\n {4}if \(ANDROID\) return;\n/);
    expect(light).not.toContain("context-click");
  });

  test("a leading bar button on Android stands where the system's back does, and its whole 48 takes the finger", () => {
    const bar = src("ui/headerActions.tsx");
    expect(bar).toContain("navigation: { marginStart: -12 },");
    // Pulled 12 out of the bar's leading view: React Native drops a touch outside a group that clips its children, so
    // the view the native header holds it in must not.
    const screens = src("../../../patches/react-native-screens@4.30.0.patch");
    const subview = body(screens, "rnscreens/ScreenStackHeaderSubview.kt b/", "diff --git");
    expect(subview).toContain("+        clipChildren = false");
  });
});
