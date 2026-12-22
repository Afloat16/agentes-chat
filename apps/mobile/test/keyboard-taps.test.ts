import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = (file: string) => readFileSync(join(import.meta.dir, "../src", file), "utf8");

test("deleting the account or the workspace: the password field waits, so the keyboard doesn't hide what goes", () => {
  for (const file of ["features/me/DeleteAccountScreen.tsx", "features/settings/DeleteWorkspaceScreen.tsx"]) {
    const field = source(file).match(/<PasswordField[\s\S]*?\/>/)?.[0] ?? "";
    expect({ file, waits: field.includes("autoFocus={false}") }).toEqual({ file, waits: true });
  }
});
