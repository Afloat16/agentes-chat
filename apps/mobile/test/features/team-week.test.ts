import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  opensPlace,
  type TeamWeekRow,
  teamWeekCardOf,
  teamWeekRowText,
  teamWeekSectionKey,
} from "@agenteschat/client/lib/team-week";
import { resources } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";

/**
 * Lodi's weekly card on the phone (ADR 0137 §9), as on the web: the same card (rows that open a place, then the
 * suggestions marked under each agent's face and one button for them), and its schedule in Settings.
 */

const src = (f: string) => readFileSync(new URL(`../../src/features/${f}`, import.meta.url), "utf8");

const tOf = (lng: string) => {
  const instance = i18next.createInstance();
  void instance.init({ lng, fallbackLng: "en", resources, initAsync: false });
  return instance.t.bind(instance) as unknown as TFunction;
};

test("the card's one button applies the marked rows and says what they do; it goes once none is marked", () => {
  const card = src("right-hand/TeamWeekCard.tsx");
  expect(card).toContain("const marked = open.filter((r) => !opensPlace(r.row) && isMarked(r.row)).map((r) => r.row);");
  expect(card).toContain("{!dismissed && marked.length > 0 ? (");
  expect(card).toContain("label={teamWeekApplyLabel(t, marked)}");
  expect(card).toContain("for (const row of marked) await apply(row);");
  // Not now stays while anything is open.
  expect(card).toContain("{!dismissed && open.length > 0 ? (");
});

test("the other switches show only for a feature the server lists, the workspace's only to who configures it", () => {
  const screen = src("right-hand/SettingsScreen.tsx");
  expect(screen).toContain("const shows = (s: LodiSwitch) => prefs.switches.includes(s);");
  expect(screen).toContain(".filter((r) => shows(r.id))");
  expect(screen).toContain('can(org, "configure") && settings');
  // A workspace switch says who it is for under its name, and saves through the workspace's settings.
  expect(screen).toContain('status={t("rightHand.settings.groupWorkspace")}');
  expect(screen).toContain(".mutateAsync({ [id]: next })");
  // A switch flips on the tap; only the row whose save is on its way waits for it, every other one stays live.
  expect(screen).not.toMatch(/disabled=\{(set|setSettings)\.isPending\}/);
  expect(screen).toContain("if (savingPrefs && Object.keys(patch).some((k) => k in savingPrefs)) return;");
  expect(screen).toContain("if (flips.has(id)) return;");
  expect(screen).toContain("const on = flips.get(r.id) ??");
});

test("the right hand's own switches show on the tap, and a refused one goes back", () => {
  const queries = readFileSync(new URL("../../../../packages/client/src/api/queries.ts", import.meta.url), "utf8");
  const hook = queries.slice(
    queries.indexOf("export const useSetTeamWeekPrefs"),
    queries.indexOf("export const useActOnTeamWeek"),
  );
  // Written to the cache before the server answers, one save at a time, and put back if it is refused.
  expect(hook).toContain("qc.setQueryData<LodiPrefs>(keys.teamWeek(orgId), { ...before, ...patch });");
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the hook's source
  expect(hook).toContain("scope: { id: `team-week-prefs:${orgId}` },");
  expect(hook).toContain("if (context?.before) qc.setQueryData(keys.teamWeek(orgId), context.before);");
  // An earlier answer never undoes a later choice still on its way.
  expect(hook).toContain("if (qc.isMutating({ mutationKey }) <= 1) qc.setQueryData(keys.teamWeek(orgId), prefs);");
});

test("the day's card: what waits opens Atividade, what is stuck its conversation or task, and neither is applied", () => {
  const card = src("right-hand/TeamWeekCard.tsx");
  expect(card).toContain("const place = teamWeekRowPlace(row);");
  expect(card).toContain('? "/activity"');
  expect(card).toContain("? `/issues/");
  expect(card).toContain(": chatHref(place.channelId)) as never,");
  // Still open only while the inbox says so, and the head counts suggestions alone.
  expect(card).toContain("waiting: waiting.data?.items.map((i) => i.id),");
  expect(card).toContain('t("teamWeek.suggestions", { count: suggested.length })');
  const meta = {
    actionCard: {
      kind: "team_week",
      forUserId: "u1",
      period: "day",
      from: "2026-11-05",
      to: "2026-11-06",
      timezone: "UTC",
      stats: { done: 0, stuck: 1, waiting: 1, spentNanoUsd: 0, budgetNanoUsd: 0 },
      rows: [],
      moreRows: [
        { id: "s", kind: "stuck", agentId: "a", channelId: "c", dm: true, code: "computer", count: 2, held: false },
        { id: "waiting", kind: "waiting", count: 3, ids: ["n"], agentId: null, since: "2026-11-05T12:00:00Z" },
      ],
    },
  };
  const parsed = teamWeekCardOf(meta);
  expect(parsed?.rows.map((r) => r.kind)).toEqual(["waiting", "stuck"]);
  if (!parsed) throw new Error("Expected a daily summary");
  expect(teamWeekSectionKey(parsed)).toBe("teamWeek.needsYou");
  expect(teamWeekSectionKey({ ...parsed, rows: parsed.rows.slice(0, 1) })).toBeNull();
  const names = {
    agent: () => "Ada",
    handle: () => null,
    channel: () => "geral",
    usd: () => "",
    join: (l: string[]) => l.join(", "),
    since: () => "qui., 09:00",
  };
  expect(teamWeekRowText(tOf("pt-BR"), "pt-BR", parsed?.rows[1] as never, names)).toEqual({
    title: "Ada parou com erro 2 vezes",
    line: "O computador não respondeu.",
    action: "Abrir conversa",
  });
});

test("suggestions: Lodi's own fixes are its review's, and the ones that can be put away alone have Dismiss", () => {
  const card = src("right-hand/TeamWeekCard.tsx");
  // A fix is a proposal its review applies or leaves out (ADR 0219): never marked, applied or accepted from the card.
  expect(card).toContain('const isFix = (row: TeamWeekRow): row is FixRowData => "proposalId" in row;');
  expect(card).toContain(
    'const open = rows.filter((r) => r.state === "open" && !isFix(r.row) && r.row.kind !== "kpi");',
  );
  expect(card).not.toContain('decision: "accept"');
  // "Reviewing…" until the review ends, then how it ended, its why and Undo while the reader may put it back.
  const fix = card.slice(card.indexOf("function FixRow("), card.indexOf("function Tick("));
  expect(fix).toContain("const outcome = proposal ? proposalOutcome(t, proposal, meId) : null;");
  expect(fix).toContain("(outcome?.words ?? line)");
  expect(fix).toContain('{proposal?.undoable && !back && state !== "skipped" ? (');
  expect(fix).toContain("<UndoProposal id={proposal.id} row />");
  expect(card).toContain("skipsAlone(row)");
  expect(card).toContain("act: { rowId: row.id, skip: true }");
  expect(card).toContain('label={t("teamWeek.skip")}');
  expect(card).toContain('t(state === "gone" ? "teamWeek.gone" : "teamWeek.skipped")');
  // Nothing takes a second tap while one is on its way, and the marks hold still while the button applies them.
  expect(card).toContain("disabled={busy || skipping}");
  expect(card).toContain("disabled={applying}");
  // One put back from its receipt (an older card's Undo) reads undone, with nothing left to undo.
  expect(fix).toContain("const back = Boolean(receipt?.undoneAt);");
  expect(fix).toContain('? t("rightHand.card.undone")');
});

test("a number the reader named: its value and how it moved, in their language, opening where it comes from", () => {
  const row = {
    id: "kpi:k",
    kind: "kpi",
    kpiId: "k",
    name: "Sales",
    value: 3600,
    prefix: "$",
    before: 4000,
    change: -10,
    higherIsBetter: true,
    place: { to: "board", dashboardId: "d" },
  } as TeamWeekRow;
  const names = {
    agent: () => "",
    handle: () => null,
    channel: () => "",
    usd: () => "",
    join: (l: string[]) => l.join(", "),
    since: () => "",
  };
  expect(teamWeekRowText(tOf("en"), "en", row, names)).toEqual({
    title: "Sales: $3,600",
    line: "Down 10% on last week",
    action: "Open where it comes from",
  });
  expect(teamWeekRowText(tOf("pt-BR"), "pt-BR", { ...row, before: null, change: null }, names).line).toBe(
    "Ainda nada da semana passada para comparar",
  );
  expect(opensPlace(row)).toBe(true);
  const card = src("right-hand/TeamWeekCard.tsx");
  expect(card).toContain('place.to === "board"');
  expect(card).toContain("lessLabel={t(teamWeekLessOf(row).key)}");
});
