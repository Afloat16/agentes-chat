import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src/features", path), "utf8");

describe("headers are the system's own", () => {
  test("New page is the sheet's bar and form fields; who sees never opens a list under a row", () => {
    const sheet = src("wiki/WikiWrite.tsx");
    expect(sheet).toContain('<SheetHeader title={t("wiki.newPage")} />');
    expect(sheet).toContain("<WhoSeesRows draft={sees} />");
    expect(sheet).not.toContain("setChoosing");
    expect(sheet).not.toContain('<Text variant="title2" accessibilityRole="header">\n        {t("wiki.newPage")}');
  });
});
