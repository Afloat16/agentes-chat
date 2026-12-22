import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
// React Native as the tests run it (iOS), mocked before the rhythm loads: `TOUCH` is the running system's.
import "./app-state";

const { SPACE, TOUCH_OF } = await import("../src/ui/rhythm");
const { MATERIAL_PANE_BAR } = await import("../src/ui/pane-bar");

const SRC = join(import.meta.dir, "../src");
const source = (file: string) => readFileSync(new URL(`../src/ui/${file}`, import.meta.url), "utf8");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

test("a small button and a card's footer button are 34 tall (Android: 40), their targets grown to a finger's above and below only", () => {
  const button = source("Button.tsx");
  expect(button).toMatch(/const SMALL: ButtonMetrics = \{\s*height: 34,\s*radius: controlRadius\(34\),\s*padding: 14,/);
  // The wide one is 50 tall. The primary uses ink by default, with an optional tint for notifications, its words white
  // unless the tint asks for its own (`tintInk`: a widget's ground's main button, ADR 0324).
  // A request's other choices use the keys of its card (`DecisionKeys`) in place of the usual tonal fill.
  expect(button).toMatch(
    /md: \{ height: 50, radius: controlRadius\(50\), padding: 22, text: "headline", weight: weights\.semibold \},/,
  );
  expect(button).toContain(
    'const fill = primary ? (tint ?? colors.ink) : key ? key.fill : variant === "secondary" ? colors.tonal : null;',
  );
  expect(button).toMatch(/tint\s*\?\s*\(tintInk \?\? TINT_TEXT\)\s*:\s*look\.text/);
  expect(button).not.toContain("LinearGradient");
  expect(button).toMatch(/card: SMALL,\s*sm: SMALL,/);
  // Android: Material 3's buttons. Small 40 with 16 at its sides and Label Large words; medium (the wide one) 56 with
  // 24 and Title Medium words. A word in the top bar is the small one on each system.
  const android = button.slice(button.indexOf("const ANDROID_SMALL"));
  expect(android).toMatch(
    /height: 40,\s*radius: controlRadius\(40\),\s*padding: 16,\s*text: "subhead",\s*weight: weights\.medium,\s*tracking: 0\.1,/,
  );
  expect(android).toMatch(
    /md: \{\s*height: 56,\s*radius: controlRadius\(56\),\s*padding: 24,\s*text: "headline",\s*weight: weights\.medium,\s*tracking: 0\.15,?\s*\},/,
  );
  expect(android).toMatch(/card: ANDROID_SMALL,\s*sm: ANDROID_SMALL,/);
  expect(button).toMatch(/bar: SMALL,/);
  expect(android).toMatch(/bar: ANDROID_SMALL,/);
  expect(button).toContain("export const BUTTON_SIZES = SIZES[os];");
  expect(button).toContain("const grow = (TOUCH - height) / 2;");
  expect(button).toContain("return grow > 0 ? { top: grow, bottom: grow } : undefined;");
  expect(button).toContain("hitSlop={slopOf(s.height)}");
  expect(source("HoldButton.tsx")).toContain("hitSlop={slopOf(s.height)}");
  // A held button keeps its size's side room as a pressed one does: its words never touch its rounded ends.
  expect(button).toContain("paddingHorizontal: sides");
  expect(source("HoldButton.tsx")).toContain("paddingHorizontal: s.padding");
  // The small one grows to the finger's target on each system; Android's wide one (56) is already past it.
  expect([(TOUCH_OF.ios - 34) / 2, (TOUCH_OF.android - 40) / 2]).toEqual([5, 4]);
  // Nothing sizes a button of its own past the kit's sizes.
  const sized = files(SRC).filter((f) => /<(Button|HoldButton)\b[^>]*\bminHeight/.test(readFileSync(f, "utf8")));
  expect(sized.map((f) => relative(SRC, f))).toEqual([]);
});

test("Android's pane bar sizes its title by its icon buttons' real width: the finger's target they are laid out in", () => {
  // pane-bar.ts stays pure (no React Native), so its 48 is a number of its own: held to Android's target, which
  // `IconButton` lays a bar's buttons out in there (`ICON_BUTTON_SIZE`). If either moved, the pane's title math would
  // drift from the buttons beside it.
  expect(MATERIAL_PANE_BAR.button).toBe(TOUCH_OF.android);
  expect(source("IconButton.tsx")).toContain("export const ICON_BUTTON_SIZE = ANDROID ? TOUCH : CIRCLE;");
});

test("no screen keeps a 20-point side of its own: screens read SCREEN_X and cards CARD_PAD", () => {
  // A button's own padding isn't a screen's side.
  const NOT_A_SIDE = new Set(["ui/Button.tsx"]);
  const offenders = files(SRC)
    .filter((path) => !NOT_A_SIDE.has(relative(SRC, path)))
    .flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .flatMap((line, i) =>
          /\b(padding|paddingHorizontal|marginHorizontal): 20\b/.test(line) ? [`${relative(SRC, path)}:${i + 1}`] : [],
        ),
    );
  expect(offenders).toEqual([]);
});

test("no screen keeps a grouped row of its own at the old 50: its rows and fields read GROUPED_ROW", () => {
  // Not a grouped list's rows: the chat's receipt cards (a 50 row around a 32 action) and a new channel's bordered name
  // field. The sheets' bars are the kit's `SheetBar` now.
  const CARD_ROWS = new Set([
    "features/chat/TeamChecks.tsx",
    "features/chat/ReachLines.tsx",
    "features/new/NewChannelForm.tsx",
  ]);
  const offenders = files(join(SRC, "features"))
    .filter((path) => !CARD_ROWS.has(relative(SRC, path)))
    .flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .flatMap((line, i) => (/\bminHeight: 50\b/.test(line) ? [`${relative(SRC, path)}:${i + 1}`] : [])),
    );
  expect(offenders).toEqual([]);
});

/**
 * The spacing ratchet: per file, how many paddings, margins and gaps are written as a number off the scale (`SPACE`).
 * A file's count may only go down, a new file starts at none. `UPDATE_SPACING=1 bun test test/rhythm.test.ts` writes
 * the counts as they are, after moving a screen onto the scale.
 */
test("every padding, margin and gap is on the spacing scale, or one of a file's old ones that only go down", () => {
  expect(SPACE).toEqual({ 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 });
  const onScale = new Set<number>([0, ...Object.values(SPACE)]);
  const SPACING =
    /\b(?:(?:padding|margin)(?:Horizontal|Vertical|Top|Bottom|Left|Right|Start|End)?|gap|rowGap|columnGap): (-?\d+(?:\.\d+)?)\b/g;
  const root = join(import.meta.dir, "..");
  const counts: Record<string, number> = {};
  for (const path of [...files(SRC), ...files(join(root, "app"))]) {
    const off = [...readFileSync(path, "utf8").matchAll(SPACING)].filter((m) => !onScale.has(Math.abs(Number(m[1]))));
    if (off.length) counts[relative(root, path)] = off.length;
  }
  const baselinePath = join(import.meta.dir, "spacing-ratchet.json");
  if (process.env.UPDATE_SPACING)
    writeFileSync(baselinePath, `${JSON.stringify(counts, Object.keys(counts).sort(), 2)}\n`);
  const baseline: Record<string, number> = JSON.parse(readFileSync(baselinePath, "utf8"));
  const grew = Object.entries(counts)
    .filter(([file, n]) => n > (baseline[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} (was ${baseline[file] ?? 0})`);
  expect(grew).toEqual([]);
});
