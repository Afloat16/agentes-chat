import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { workPlaceOf } from "../../src/features/chat/logic";

/** A file of the app, as text: where a reply's parts go lives in components the tests can't render. */
const source = (path: string) => readFileSync(join(import.meta.dir, "../../src/features/chat", path), "utf8");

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

describe("the secret card on the phone", () => {
  const card = source("SecretCard.tsx");

  test("people read its label: its internal name only binds the box", () => {
    expect(card.match(/\br\.name\b/g)).toHaveLength(1);
    expect(card).toContain("secretAad({ requestId: r.id, orgId, name: r.name, target: r.target })");
    expect(card).toContain("title: label");
    expect(card).toContain("accessibilityLabel={label}");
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
