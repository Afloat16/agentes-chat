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

describe("saving forms", () => {
  test("a setup step's and Edit's Save spin in the bar while they save, the page locked under them", () => {
    const steps = src("agents/setup/SetupStepScreen.tsx");
    expect(steps.match(/busy=\{busy\}/g)).toHaveLength(4);
    expect(steps).toContain("busy={save.isPending}");
    expect(steps).not.toMatch(/disabled=\{busy\}|disabled: busy/);
    // Edit is a settings page: its Save spins in the bar, and leaving with changes asks through the shared guard.
    const edit = src("agents/AgentEditScreen.tsx");
    expect(edit).toContain("busy={update.isPending}");
    expect(edit).toContain("const leave = useUnsavedGuard(Boolean(changes));");
    expect(edit).not.toContain("usePreventRemove");
    const sector = src("team/SectorScreen.tsx");
    expect(sector).toContain("busy={action.isPending}");
    expect(sector).toContain('<LoadFailed onRetry={() => void groups.refetch()} size="page" />');
    expect(sector).not.toContain("<EmptyState");
  });
});
