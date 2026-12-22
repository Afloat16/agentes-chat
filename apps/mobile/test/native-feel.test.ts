import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sfSymbolOf } from "../src/ui/icons.sf";

const src = (file: string) => readFileSync(join(import.meta.dir, "..", file), "utf8");

describe("the system's symbols", () => {
  test("a tile takes the filled symbol where the system has one, the line one where it doesn't", () => {
    expect(sfSymbolOf("bell")).toBe("bell");
    expect(sfSymbolOf("bell", true)).toBe("bell.fill");
    expect(sfSymbolOf("globe", true)).toBe("globe");
    expect(sfSymbolOf("agent", true)).toBeNull();
  });
});

describe("the app's shared row data", () => {
  test("stands at the app's root before any workspace is chosen: its reads mount only with one", () => {
    const rows = src("src/features/chat/row-data.tsx");
    // `useOrg` throws until a workspace is chosen, and the root is drawn before that (it crashed the app at launch).
    const root = rows.slice(rows.indexOf("export function WorkspaceRowData"), rows.indexOf("function WorkspaceReads"));
    expect(root).toContain("const org = useOrgMaybe();");
    expect(root).not.toContain("useOrgId()");
    expect(root).toContain(
      "{org ? <WorkspaceReads key={org.orgId} onDirectory={setDir} onPeople={setPeople} /> : null}",
    );
    expect(src("src/providers/AppProviders.tsx")).toContain("<WorkspaceRowData>");
  });
});
