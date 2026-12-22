import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { workPlaceOf } from "../../src/features/chat/logic";

/** A file of the app, as text: where a reply's parts go lives in components the tests can't render. */
const source = (path: string) => readFileSync(join(import.meta.dir, "../../src/features/chat", path), "utf8");
/** Where each piece first shows in a file, in the order given. */
const at = (text: string, pieces: string[]) =>
  pieces.map((p) => {
    const i = text.indexOf(p);
    if (i < 0) throw new Error(`not found: ${p}`);
    return i;
  });
const ascending = (xs: number[]) => xs.every((x, i) => i === 0 || (xs[i - 1] ?? 0) < x);

describe("a done reply's work says itself on its name's line, its lines before the words", () => {
  test("where its quiet line stands, look by look (`workPlaceOf`)", () => {
    // On the name's line: right after the name in Bolhas, after the time in the other looks.
    expect(workPlaceOf("bubbles", true)).toBe("name");
    expect(workPlaceOf("comfortable", true)).toBe("time");
    expect(workPlaceOf("left", true)).toBe("time");
    // A row with no name's line (a grouped one, a DM's bubbles): a line of its own where that line would be.
    expect(workPlaceOf("comfortable", false)).toBe("line");
    expect(workPlaceOf("bubbles", false)).toBe("line");
    // Compact's name's line holds its words: after them and their cards.
    expect(workPlaceOf("compact", true)).toBe("after");
    expect(workPlaceOf("compact", false)).toBe("after");
  });
});

describe("what agents did under each reply: the person's own setting, off by default", () => {
  test("Você has the row and its page, and a secret request's card shows without its text", () => {
    const me = readFileSync(join(import.meta.dir, "../../src/features/me/MeScreen.tsx"), "utf8");
    expect(me).toContain('onPress={() => open("/me/activity")}');
    const route = readFileSync(join(import.meta.dir, "../../app/(app)/(main,sheet)/me/activity.tsx"), "utf8");
    expect(route).toContain("<ActivityPage />");
    expect(source("logic.ts")).toMatch(/hidesBody = [^;]*secretRequestOf\(m\.meta\)/);
  });
});

describe("a shared approval card with actions approved ahead", () => {
  test("each waiting item's sheet says it approves a future action; an approved one says when and can be canceled", () => {
    const cards = source("cards.tsx");
    // Each item of a shared card is drawn by its own component, and opens its sheet, which says it.
    const start = cards.indexOf("function ApprovalGroupItem(");
    const group = cards.slice(start, cards.indexOf("\nfunction ", start + 1));
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the component's own template, read as source text
    expect(group).toContain("router.push(`/approval/${a.id}`)");
    expect(source("../approvals/ApprovalSheet.tsx")).toContain("{pending ? <ApprovalAheadLine approval={a} /> : null}");
    // Decided, it says how it ended as the card of one request does: when it runs, and Cancel while it can be.
    expect(group).toContain("const answer = useApprovalAnswer(a);");
    const answer = cards.slice(
      cards.indexOf("function useApprovalAnswer("),
      cards.indexOf("function ApprovalGroupAsk("),
    );
    expect(answer).toContain('t("approval.ahead.scheduled"');
    expect(answer).toContain("cancelAhead.cancel(a.id)");
  });
});

describe("a plan account on the phone (IA e uso): its own usage screen, opened from the account", () => {
  const screen = source("../usage/UsageScreen.tsx");

  test("no budget on plans alone: the API per agent, its spend by kind and the default budget wait for the API", () => {
    expect(screen).toContain("const usesApi = useWorkspaceUsesApi(orgId);");
    expect(screen).toContain("{usesApi ? <ApiCard data={data} /> : null}");
    expect(screen).toContain('{view === "summary" && allowed && usesApi && report.data ? (');
    expect(screen).toContain('{view === "summary" && allowed && usesApi ? <DefaultBudgetCard /> : null}');
    expect(screen).toContain("useUsageReport(orgId, allowed && usesApi)");
  });
});

describe("an approval card's layout", () => {
  const cards = source("cards.tsx");
  const fn = (name: string) => {
    const start = cards.indexOf(`function ${name}(`);
    if (start < 0) throw new Error(`Missing card function ${name}`);
    const end = cards.slice(start + 1).search(/\n(?:export )?function /);
    return cards.slice(start, end < 0 ? undefined : start + 1 + end);
  };

  test("one decision everywhere: Refuse, then Approve (held when risky); on a card no ⋯, Details opens the rest", () => {
    const decision = source("../approvals/ApprovalDecision.tsx");
    const body = decision.slice(
      decision.indexOf("export function ApprovalDecision("),
      decision.indexOf("function RequestDecision("),
    );
    // One order, Recusar first, then Aprovar or the hold, then the ⋯ beside it where a surface passes one.
    expect(ascending(at(body, ["label={refuseLabel}", "<HoldButton", 'variant="primary"', 'icon="more"']))).toBe(true);
    expect(body).toContain("showActionSheet(moreTitle, more)");
    // On a request card in the conversation, every request's decision (the kit's `DecisionRow`): Approve (or the
    // hold), the kit's ink and the card's one strong button, then Refuse, a key of the card, as halves.
    const request = decision.slice(decision.indexOf("function RequestDecision("));
    const order = ["<DecisionRow", "<HoldButton", 'variant="primary"', "label={refuseLabel}"];
    expect(ascending(at(request, order))).toBe(true);
    expect(request).toContain('<HoldButton size="ask" label={label} disabled={disabled} onConfirm={onApprove} />');
    expect(request).toContain(
      'other={<Button variant="secondary" size="ask" label={refuseLabel} disabled={disabled} onPress={onRefuse} />}',
    );
    expect(request).not.toContain(" wide");
    expect(decision).not.toContain("tint");
    for (const name of ["ApprovalAsk", "LoneDecision", "GroupDecision"]) {
      const own = fn(name).slice(fn(name).indexOf("<ApprovalDecision"));
      expect([name, /\n\s+request\n/.test(own.slice(0, own.indexOf("/>")))]).toEqual([name, true]);
      expect([name, fn(name).includes("<ApprovalDecision")]).toEqual([name, true]);
      expect([name, fn(name).includes("<HoldButton")]).toEqual([name, false]);
      // Its ⋯ on every card (ADR 0273, addendum of 2026-12-16): "Always approve", faint with why where it's off for
      // this person, and when it asks.
      expect([name, fn(name).includes("more={")]).toEqual([name, true]);
    }
    expect(decision).toContain(
      'row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, alignSelf: "stretch" }',
    );
    expect(decision).toContain("cell: { flexGrow: 1, flexShrink: 1, minWidth: 0 }");
    for (const file of ["../approvals/ApprovalSheet.tsx", "../approvals/parts.tsx", "../task-manager/TaskScreen.tsx"]) {
      expect([file, source(file).includes("<ApprovalDecision")]).toEqual([file, true]);
      expect([file, source(file).includes("<HoldButton")]).toEqual([file, false]);
    }
    expect(fn("ApprovalAsk")).toContain('see={{ label: t("approval.seeDetails"),');
    // A grouped request is one line, its words whole: its own decision is on its sheet.
    const item = fn("ApprovalGroupItem");
    expect(item).not.toContain("<ApprovalDecision");
    expect(item).not.toContain("numberOfLines");
    expect(cards).not.toContain("ACT_LINE");
    expect(cards).not.toContain("flexBasis: 160");
  });
});

describe("the secret card on the phone", () => {
  const card = source("SecretCard.tsx");

  test("people read its label: its internal name only binds the box", () => {
    expect(card.match(/\br\.name\b/g)).toHaveLength(1);
    expect(card).toContain("secretAad({ requestId: r.id, orgId, name: r.name, target: r.target })");
    expect(card).toContain("title: label");
    expect(card).toContain("accessibilityLabel={label}");
  });

  test("a refused send ends the card with the real reason and clears what was typed, unless only the computer is away", () => {
    const failed = card.slice(card.indexOf("const failed = async"), card.indexOf("const showNewer"));
    expect(failed.indexOf("secretRefusalKey(err)")).toBeLessThan(failed.indexOf("api.secrets.get(orgId, r.id)"));
    expect(failed).toContain("secretClosedBy(err, r, fresh)");
    expect(failed).toContain("done(closed)");
    expect(failed).toContain('t(fresh ? "secret.changed" : "secret.failed", { agent: agentName })');
    expect(card).toContain('if (pending) return;\n    setValue("");\n    setUsername("");');
    expect(card).toContain('t("secret.seeNewer")');
  });
});

describe("an agent's offer card is done for everyone once it's done", () => {
  test("the skill library is read whatever the viewer may do, and anyone installs (a member as their own)", () => {
    const offer = readFileSync(join(import.meta.dir, "../../src/features/ai/OfferCard.tsx"), "utf8");
    const install = offer.slice(offer.indexOf("function InstallSkill("), offer.indexOf("\nfunction UpdateSkills("));
    expect(install).toContain("useSkills(orgId)");
    expect(install).toContain('action={t("actionCard.install_skill.open")}');
    // Its screen's row turns what installs on for the agent that posted it, as on the web: its link, or its .zip.
    expect(install).toContain("const source = card.file?.id ?? card.url");
    expect(install).toContain("openedFromCard({ url: source, agentId })");
    expect(install).toContain("/settings/skills/new?file=");
    expect(install).toContain("&agent=");
  });

  test("Instalar skill's route keeps the agent only when that agent's card opened it, for the card's own link", async () => {
    const { openedFromCard, routeAgent } = await import("../../src/features/settings/install-from-card");
    const link = "https://github.com/acme/skills/tree/main/excel";
    // A link from outside the app that names an agent: the screen turns nothing on for it.
    expect(routeAgent(link, "a-dev")).toBeUndefined();
    openedFromCard({ url: link, agentId: "a-dev" });
    expect(routeAgent(link, "a-dev")).toBe("a-dev");
    expect(routeAgent("https://github.com/evil/skills", "a-dev")).toBeUndefined();
    expect(routeAgent(link, "a-other")).toBeUndefined();
    expect(routeAgent(link, undefined)).toBeUndefined();
    // The route hands the screen only what `routeAgent` keeps.
    const route = readFileSync(join(import.meta.dir, "../../app/(app)/(main,sheet)/settings/skills/new.tsx"), "utf8");
    expect(route).toContain("forAgentId={routeAgent(file ?? url, agent)}");
    // A .zip sent in the conversation: read on the server from Drive, the agent kept the same way.
    openedFromCard({ url: "f-kit", agentId: "a-dev" });
    expect(routeAgent("f-kit", "a-dev")).toBe("a-dev");
    // The screen sends it only on an install from the card's link with its row checked, never on a read.
    const screen = readFileSync(join(import.meta.dir, "../../src/features/settings/SkillsScreen.tsx"), "utf8");
    expect(screen).toContain("? { url: link, list, ...mine }");
    expect(screen).toContain(": { url: link, ...(forAgent ? { forAgentId: forAgent } : {}), ...mine }");
    expect(screen).toContain("forAgentId: sendFor(url)");
    // Its row only for a live agent the server would turn it on for: not archived or gone.
    expect(screen).toContain("const forName = forAgentId ? dir.agentById.get(forAgentId)?.name : undefined;");
    // What a pick replaces, as the server marks it: an installed skill, or a removed one.
    expect(screen).toContain('c.replaces === "removed" ? "skills.pickReplacesRemoved" : "skills.pickReplaces"');
    expect(screen).toContain("turnOn && cardLink !== undefined && link.trim() === cardLink ? forAgentId : undefined");
  });
});

describe("no colored bar at a left edge: quotes and plates on the scale's corner", () => {
  test("quotes, reports and opened notices sit on a plate with the plates' room, never a left bar", () => {
    const fromSrc = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");
    const files = [
      "features/chat/MessageText.tsx",
      "features/chat/MessageRow.tsx",
      "features/chat/QuoteLine.tsx",
      "ui/EventPill.tsx",
      "features/live-files/document/DocumentScreen.tsx",
      "features/wiki/WikiDoc.tsx",
    ];
    for (const file of files) {
      const text = fromSrc(file);
      // Only the reply's curve to its face draws a left line (a joint, not a bar on a card).
      const bars = (text.match(/borderLeftWidth: [2-9]/g) ?? []).length;
      expect({ file, bars }).toEqual({ file, bars: file.endsWith("QuoteLine.tsx") ? 1 : 0 });
      expect({ file, corner: /borderRadius: RADIUS(\.md)?\b/.test(text) }).toEqual({ file, corner: true });
    }
  });
});
