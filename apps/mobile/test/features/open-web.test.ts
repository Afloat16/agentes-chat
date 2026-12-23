import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../..");

test("a page of this workspace opens through what knows the app's screens (`openWebPath`), never straight in the browser", () => {
  const files = ["app", "src"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => join(dir, name)),
  );
  expect(files.length).toBeGreaterThan(500);
  const straight = /\bopenPage\(\s*(`\$\{)?serverUrl\(\)/;
  expect(files.filter((file) => straight.test(readFileSync(join(ROOT, file), "utf8")))).toEqual([]);
});
