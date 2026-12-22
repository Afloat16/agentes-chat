import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");

describe("the long work's line in a message", () => {
  test("the work bubble: what it asks, else its live step, else its last update; the highest priority action opens; Stop confirms", () => {
    const line = src("features/chat/WorkLine.tsx");
    expect(line).not.toContain("BarAction");
    expect(line).toContain("const go = actions.filter((a) => !a.danger).sort((a, b) => a.rank - b.rank)[0];");
    // What it asks, else what it does now (its live step), else its last update.
    expect(line).toContain("const now = line.steps?.now ?? line.steps?.recent.at(-1) ?? view.update;");
    expect(line).toContain("const shown = { ...view, update: now };");
    expect(line).toContain("workBubbleText(t, work, shown, {");
    // Stopping ends work that can't be taken back: the system's alert asks first.
    expect(line).toContain("Alert.alert(");
    expect(line).toContain('t("mobile.taskManager.stopTitle", { title: work.title }),');
    // No brand blue on an action.
    expect(line).not.toContain("c.agent }]}");
    // On a task's screen it stays the screen's card.
    expect(line).toContain('<View style={[styles.card, surface]} accessibilityRole="summary">');
  });
});
