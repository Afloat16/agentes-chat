import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import "../app-state";
import { profileFormats } from "../../src/features/agents/logic";

/** The agents, AI, members and team screens: components the tests can't render, read as text. */
const src = (path: string) => readFileSync(new URL(`../../src/features/${path}`, import.meta.url), "utf8");

describe("Agents", () => {
  test("a private agent unlisted to me (listed: false) stays off every list, while its name and face still resolve", () => {
    const hooks = src("shared/hooks.ts");
    expect(hooks).toContain("const agents = all.filter((a) => a.listed !== false);");
    expect(hooks).toContain("const agentById = new Map(all.map((a) => [a.id, a]));");
    expect(hooks).toContain("const agents = useAllAgents(orgId);");
    // The brakes' list of agents it may call is a list too: the directory's, not its lookups.
    expect(src("agents/BrakesSection.tsx")).toContain("const others = dir.agents.filter(");
  });
});

describe("an agent's profile", () => {
  test("its money and month formatters are built once per language, not per render", () => {
    const pt = profileFormats("pt-BR");
    const en = profileFormats("en");
    expect(profileFormats("pt-BR").money).toBe(pt.money);
    expect(profileFormats("pt-BR").month).toBe(pt.month);
    expect(pt.money).not.toBe(en.money);
    expect(pt.month.format(Date.UTC(2026, 9, 1))).toBe("outubro");
    expect(en.month.format(Date.UTC(2026, 9, 1))).toBe("October");
  });
});
