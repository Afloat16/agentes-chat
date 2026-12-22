import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * Android's top bar and what goes with it as Material 3 draws them: the bar's title, its tone once a page scrolls under
 * it, the band behind three-button navigation, the keyboard with no bar of iOS's over it, and a copy the system
 * confirms itself. iOS keeps its own in every case.
 */
const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");
/** A function's text, from its signature to the next top-level declaration. */
const body = (source: string, start: string, end = "\n}\n") => {
  const from = source.indexOf(start);
  expect(from).toBeGreaterThan(-1);
  return source.slice(from, source.indexOf(end, from + start.length));
};

test("Android 13 and later confirm a copy themselves: a command's toast is copyText's to show, the row still says Copiado", () => {
  const parts = src("features/settings/parts.tsx");
  // copyText alone decides where the system confirms a copy (Android 13 and later): the command has no check of its own.
  expect(parts).not.toContain("SYSTEM_SAYS_COPIED");
  expect(src("features/shared/parts.tsx")).toContain("if (copied && !SYSTEM_SAYS_COPIED) confirm?.();");
  const block = body(parts, "export function CommandBlock(");
  expect(block).toMatch(
    /void copyText\(command, \{\s*sensitive,\s*confirm: \(\) => toast\(\{ title: copiedTitle \?\? t\("machines\.commandCopied"\), icon: "copy" \}\),\s*\}\)\.then\(\(ok\) => \{\s*if \(!ok\) return;\s*successHaptic\(\);\s*setCopied\(true\);\s*\}\)/,
  );
  expect(block).toContain('label={copied ? t("common.copied") : t("common.copy")}');
  expect(block).toContain("sensitive = false,");
  // A token or a secret stays out of Android's preview of the copy and the keyboard's clipboard suggestions.
  for (const [file, call] of [
    [
      "features/settings/IntegrationsScreen.tsx",
      '<CommandBlock command={shown.token} copiedTitle={t("apps.tokens.copied")} sensitive />',
    ],
    [
      "features/routines/WebhookCard.tsx",
      '<CommandBlock command={secret} copiedTitle={t("routines.webhook.secretCopied")} sensitive />',
    ],
    [
      "features/routines/EventWebhookSetup.tsx",
      '<CommandBlock command={setup.secret} copiedTitle={t("routines.setup.copied")} sensitive />',
    ],
  ])
    expect({ file, sensitive: src(file).includes(call) }).toEqual({ file, sensitive: true });
  // The webhook's example request carries the secret while it is shown.
  expect(src("features/routines/WebhookCard.tsx")).toContain("sensitive={Boolean(data.signed && secret)}");
});
