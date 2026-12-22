import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * Android's top bar actions, title and docked bar as Material 3 draws them (iOS keeps its own): icon buttons with no
 * container and the overflow last, the bar's end 4 from the edge, menus from their button, a saving word with its own
 * spinner, the conversation's title with no pill, counts as badges, a sheet's action rows as list items, the snackbar
 * over a docked bar, and no app toast after a copy where the system confirms it itself.
 */
const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");
/** A function's text, from its signature to the next top-level declaration. */
const body = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return source.slice(from, source.indexOf(end, from + start.length));
};

describe("a copy on Android 13 and later is the system's to confirm", () => {
  const parts = src("features/shared/parts.tsx");

  test("copyText says it only where the system doesn't, and keeps a sensitive text out of its preview", () => {
    expect(parts).toContain(
      'const SYSTEM_SAYS_COPIED = Platform.OS === "android" && typeof Platform.Version === "number" && Platform.Version >= 33;',
    );
    const copy = body(parts, "export function copyText(", "\n}\n");
    expect(copy).toContain("sensitive ? { android: { isSensitive: true } } : undefined");
    expect(copy).toContain("if (copied && !SYSTEM_SAYS_COPIED) confirm?.();");
  });
});
