import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");

describe("the standard components, never look-alikes", () => {
  test("forms ask before leaving with changes", () => {
    expect(src("features/settings/SkillsScreen.tsx")).toContain("const leave = useUnsavedGuard(dirty);");
  });
});
