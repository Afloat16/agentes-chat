import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

/**
 * The agents, team, cargos, AI, right hand and usage screens against the phone's checklist: no keyboard that opens by
 * itself, fields the keyboard never hides or traps, real navigation, one bar per screen. Read as text: the tests can't
 * render React Native.
 */
const src = (path: string) => readFileSync(new URL(`../../src/features/${path}`, import.meta.url), "utf8");

describe("forms are pushed screens, not sheets", () => {
  test("Adjust on the team card is a settings page: rows that walk with Next, Save in the bar, a guard on leaving", () => {
    const card = src("right-hand/TeamCard.tsx");
    expect(card).not.toContain("AdjustSheet");
    expect(card).toContain("openTeamAdjust({ channelId: m.channelId, messageId: m.id, agent })");
    const screen = src("right-hand/TeamAdjustScreen.tsx");
    expect(screen).not.toContain("<Sheet");
    expect(screen).toContain('action={{ label: t("common.save"), onPress: save, disabled: !ready }}');
    expect(screen).toMatch(/<SettingsPage[\s\S]*?\btoolbar\b[\s\S]*?>/);
    expect(screen).toContain("{...NEXT_FIELD}");
    expect(screen).toContain("const leave = useUnsavedGuard(changed && !adjust.isPending);");
    expect(screen).not.toContain("autoFocus");
  });
});

describe("the standard pieces", () => {
  test("a setor renamed and not saved asks before it is left; deleting it leaves without asking", () => {
    const sector = src("team/SectorScreen.tsx");
    expect(sector).toContain("const leave = useUnsavedGuard(");
    expect(sector).toMatch(/remove\.ask\(group, \(\) => \{\s+leave\(\);\s+goBack\(\);/);
  });
});
