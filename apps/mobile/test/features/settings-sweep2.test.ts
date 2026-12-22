import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ownOptionsOf } from "../main-stack";

/** The second sweep of the settings, Você, people, devices and connectors screens: keyboard, scroll, bars, navigation. */
const src = (path: string) => readFileSync(join(import.meta.dir, "..", "..", "src", path), "utf8");

describe("requests to join", () => {
  const route = (path: string) => readFileSync(join(import.meta.dir, "..", "..", "app", "(app)", path), "utf8");

  test("a pushed screen with the system's bar, so each card's choices push over it", () => {
    // Out of the sheets: a choice pushed from a sheet would land under it, or close it with the card's draft.
    expect(route("_layout.tsx")).not.toContain('name="join-requests"');
    expect(route("(main,sheet)/join-requests.tsx")).toContain("<JoinRequestsScreen focus={request} />");
    expect(ownOptionsOf("join-requests")).toBeNull();
    const screen = src("features/members/JoinRequestsScreen.tsx");
    expect(screen).toContain("<SettingsPage");
    expect(screen).not.toContain("SheetScreen");
    expect(screen).toContain("onRefresh={() => Promise.allSettled([list.refetch(), roles.refetch()])}");
    // An empty list needs no Close of its own: the system's back is there.
    expect(screen).not.toContain("onClose");
  });
});

describe("a connection's screen", () => {
  test("renaming is a pushed screen with Save in the bar, and its field waits for a tap", () => {
    const screen = src("features/connectors/ConnectionScreen.tsx");
    expect(screen).toContain('router.push(connectorsHref("/rename", { id }) as never)');
    expect(screen).not.toContain("RenameSheet");
    const rename = screen.slice(screen.indexOf("export function RenameConnectionScreen"));
    expect(rename).toContain('action={{ label: t("common.save"), disabled: !ready, onPress: save }}');
    expect(rename).toContain("useUnsavedGuard(");
    expect(rename).not.toContain("autoFocus");
    const route = readFileSync(
      join(import.meta.dir, "..", "..", "app", "(app)", "(main,sheet)", "connectors", "rename.tsx"),
      "utf8",
    );
    expect(route).toContain('<RenameConnectionScreen id={id ?? ""} />');
  });
});

describe("forms", () => {
  test("writing a skill walks its fields with the keyboard's bar; editing one too", () => {
    const skills = src("features/settings/SkillsScreen.tsx");
    expect(skills).toContain('toolbar={tab === "write"}');
    expect(skills).toMatch(/minHeight=\{50\}\s+\{\.\.\.NEXT_FIELD\}\s+accessibilityLabel=\{t\("skills\.name"\)\}/);
    const page = skills.slice(skills.indexOf("export function SkillScreen"));
    expect(page).toMatch(/locked=\{saveText\.isPending\}\s+toolbar=\{mode === "edit"\}/);
    // Unsaved text keeps Pedir ao Lodi away: its "Editar antes" would replace what was typed.
    expect(page).toMatch(/manages && mode === "read" && !dirty \? \(\s+<AskLodi/);
  });

  test("a save refused as changed meanwhile moves the typed text or Lodi's change onto the new version", () => {
    const skills = src("features/settings/SkillsScreen.tsx");
    const page = skills.slice(skills.indexOf("export function SkillScreen"));
    expect(page).toContain("if (fresh && skillChangedMeanwhile(e)) moved?.(skillTextOn(fresh));");
    expect(page).toContain("setDraft((d) => d && { ...d, version: fresh.version });");
    expect(page).toContain("<TextDiff before={meanwhile.before} after={meanwhile.after} />");
    // Refused twice: Mudanças stays against the text editing began on, not the one read after the first refusal.
    expect(page).not.toContain("setBase(fresh)");
    // Lodi's proposal stays until saved, then moves onto the new version; "Editar antes" leaves its words behind.
    expect(page).toContain("(version) => setProposal((p) => p && { ...p, version })");
    expect(page).toContain("setDraft(from ? skillTextOn(from) : (draft ?? skillTextOn(s)));");
  });
});
