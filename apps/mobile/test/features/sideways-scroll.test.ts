import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A screen of its own, where nothing comes under the scroller: a code card's full screen, a consultation's choices. */
const NOT_IN_A_MESSAGE = ["CodeCard.tsx styles.sheetBody", "ConsultationScreen.tsx styles.pad"];

test("a sideways scroller in a message never grows downward", () => {
  // React Native's scroll view takes `flexGrow: 1`: inside a message it grew into the row's height on every layout, an
  // empty block under the words that never ended.
  const chat = join(import.meta.dir, "../../src/features/chat");
  const grows: string[] = [];
  let still = 0;
  for (const file of readdirSync(chat)) {
    if (!file.endsWith(".tsx")) continue;
    const source = readFileSync(join(chat, file), "utf8");
    for (const element of source.split(/<(?=[A-Z])/)) {
      if (!/^[\w.]+[^<]*?\shorizontal[\s>]/.test(element)) continue;
      const [, style = ""] = /\sstyle=\{([^}]*)\}/.exec(element) ?? [];
      const names = [...style.matchAll(/styles\.(\w+)/g)].map(([, name]) => name);
      if (names.some((name) => new RegExp(`\\b${name}: \\{[^}]*flexGrow: 0\\b`).test(source))) still++;
      else grows.push(`${file} ${/contentContainerStyle=\{([^}]*)\}/.exec(element)?.[1] ?? style}`);
    }
  }
  expect(grows.sort()).toEqual(NOT_IN_A_MESSAGE);
  expect(still).toBeGreaterThan(2);
});
