import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The team's right hand on a plan (ADR 0137 §1, §7) on the phone: components the tests can't render, read as text. */
const source = (path: string) => readFileSync(join(import.meta.dir, "../../src/features/ai", path), "utf8");

test("a guard's stop: Tentar de novo for who may answer, pressing it starts the turn over; nobody else gets a button", () => {
  const card = source("NoAiCard.tsx");
  const retry = card.slice(card.indexOf('fix === "retry" ? ('), card.indexOf(") : fix ? ("));
  expect(retry).toContain("mayAnswer ? (");
  expect(retry).toContain('label={t("common.retry")}');
  expect(retry).toContain("onPress={() => void answerNow()}");
  expect(retry).toContain(") : null");
  // No "connect a plan" line under it: the plan is there, the turn only has to run again.
  expect(card).toContain('below={action || fix === "retry" ? null : locked}');
});

test("Sua IA is the one choice, or the call to connect a plan; Lodi's settings open with it", () => {
  const screen = readFileSync(join(import.meta.dir, "../../src/features/right-hand/SettingsScreen.tsx"), "utf8");
  const profile = readFileSync(join(import.meta.dir, "../../src/features/agents/AgentProfileScreen.tsx"), "utf8");
  // The four states come from the client's rule, as on the web (ADR 0137 §11).
  expect(screen).toContain('const status = mineStatus(view, meId ?? "", platform, agent.brain?.maker);');
  expect(screen).toContain('status.kind === "nobody"');
  // Otherwise the one choice every picker shares (Conta, Modelo, Esforço): "A do workspace" first, the plans that may
  // think for me, and Conectar uma IA last.
  expect(screen).toContain('target={{ kind: "lodi", agentId: agent.id, scope: "mine" }}');
  expect(screen).toContain('label: t("agentPage.work.brain.connectPlan"),');
  expect(screen).toContain("onPick: connect,");
  // Nobody answers me: the call to connect my plan, and why it is mine alone behind the ⓘ, not a paragraph under it.
  expect(screen).toContain('status={t("rightHand.settings.mineNobody")}');
  expect(screen).toContain('text: t("rightHand.settings.mineHelp", agentGrammar(agent.name)),');
  expect(screen).not.toContain("rightHandFallback");
  expect(screen).toContain("openConnectAi({ agentId: agent.id })");
  // On the right hand's profile, and first in its settings, under "Só para você".
  expect(profile).toContain("<RightHandMine agent={agent} />");
  // The screen's groups by their names, each the standard section header over its lists (never a title drawn by hand).
  const mine = screen.indexOf('<SectionHeader title={t("rightHand.settings.groupMine")} />');
  const workspace = screen.indexOf(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the screen's source
    'title={`${t("rightHand.settings.groupWorkspace")} · ${t("rightHand.settings.groupAdmins")}`}',
  );
  expect(screen).not.toContain("function GroupTitle(");
  expect(mine).toBeGreaterThan(-1);
  expect(screen.indexOf("<RightHandMine agent={agent} />")).toBeGreaterThan(mine);
  expect(screen.indexOf("<RightHandApprovalsGroup />")).toBeGreaterThan(mine);
  expect(screen.indexOf("<RightHandApprovalsGroup />")).toBeLessThan(workspace);
  // The workspace's group is only for who manages it (the server's `canManage`), and the settings open for everyone
  // from the profile.
  expect(screen.slice(mine, workspace)).toContain("{managesAgent(agent) ? (");
  // The bar's word on iOS ("Configurar", a word that opens), its edit icon button on Android.
  expect(profile).toContain('? { label: t("rightHand.profile.configure"), onPress: openRightHandSettings }');
  expect(profile).toContain('? { actions: [{ icon: "pen" as const, sf: "pencil" as const, ...edit }] }');
  expect(profile).toContain(": { action: { ...edit, opens: true } }");
  expect(profile).not.toContain(
    '? can(org, "manage_agents")\n              ? { action: { label: t("rightHand.profile.configure")',
  );
});

test("Lodi's instructions are any agent's: a row on its profile for who may change them, the same field on Editar", () => {
  const agents = (path: string) => readFileSync(join(import.meta.dir, "../../src/features/agents", path), "utf8");
  const profile = agents("AgentProfileScreen.tsx");
  const how = profile.indexOf('<GroupedHeader>{t("rightHand.profile.how")}</GroupedHeader>');
  const row = profile.indexOf('label={t("agentPage.overview.does", agentGrammar(name))}');
  expect(row).toBeGreaterThan(how);
  expect(profile.slice(how, row)).toContain("{decides || editsAgent(agent) ? (");
  const edit = agents("AgentEditScreen.tsx");
  const lodi = edit.slice(edit.indexOf("{rightHand ? ("), edit.indexOf('t("rightHand.settings.lock"'));
  expect(lodi).toContain("{instructions}");
});
