import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", "..", "src", path), "utf8");

describe("a form that is sending turns its controls off", () => {
  test("answering a choice card leaves the keyboard to the composer, which `Locked` would close", () => {
    const card = read("features/blocks/ChoicesCard.tsx");
    expect(card).not.toContain("<Locked");
    expect(card).toContain("busy={answer.isPending}");
    expect(card).toContain("answer.isPending && styles.sending");
  });
});
