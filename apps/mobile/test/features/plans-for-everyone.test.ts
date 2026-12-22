import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { notificationHref } from "../../src/features/links/logic";

/*
 * The phone's side of plans that serve the whole workspace (ADR 0059 §3, amended 2026-11-12), a Vault key a routine
 * may use (ADR 0144 §2) and a new address on the same account: the same choices as the web.
 */

const source = (path: string) => readFileSync(join(import.meta.dir, "../../src/features", path), "utf8");

test("IA e uso: an account opens its usage screen, where its owner chooses whom it serves", () => {
  // From the account in AI accounts: Uso lists no accounts.
  expect(source("ai/AiHubScreens.tsx")).toContain("openUsageAccount(used.key)");
  expect(source("usage/UsageScreen.tsx")).not.toContain("servesText(t, account)");
  // The choice is on the account's own screen, two rows with the one in force checked.
  const detail = source("usage/UsageAccountScreen.tsx");
  expect(detail).toContain("{account.mine && account.accountId && account.serves ? (");
  expect(detail).toContain("api.machines.setAccountServes(orgId, accountId, next)");
  expect(detail).toContain('t("usageViews.serves.me")');
  expect(detail).toContain('checked={serves === "owner"}');
  // Its note opens AI accounts, where the account and its usage screen are.
  expect(notificationHref({ kind: "plan_serves", source: { accountId: "a1" } })).toBe("/ai-accounts");
});

test("a routine's page lists the Vault keys its commands use, each taken out on its own", () => {
  const screen = source("routines/RoutineScreen.tsx");
  expect(screen).toContain('t("routines.vaultKeys.title")');
  expect(screen).toContain("(r.ownActions ?? []).filter((a) => routineVaultKey(a) !== key)");
});
