import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  audienceReady,
  closeTaskPick,
  firstAgentAdded,
  openTaskPick,
  sameActor,
  taskPickNow,
  toggleActor,
} from "../../src/features/issues/pick";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src/features", path), "utf8");

describe("a task's fields picked on their own screen", () => {
  test("the pick holds what is picked and how it goes back, until its screen closes", () => {
    const picked: (string | null)[] = [];
    openTaskPick({ what: "project", value: null, apply: (id) => picked.push(id) });
    const now = taskPickNow();
    expect(now?.what).toBe("project");
    if (now?.what === "project") now.apply("p1");
    expect(picked).toEqual(["p1"]);
    // Closing the one a screen showed ends it; a pick started meanwhile for the next screen stays.
    const next = { what: "projectFilter" as const, value: "", apply: () => {} };
    openTaskPick(next);
    closeTaskPick(now);
    expect(taskPickNow()).toBe(next);
    closeTaskPick(next);
    expect(taskPickNow()).toBeNull();
  });

  test("the same assignee, nobody included; a list of people that names nobody can't be saved", () => {
    expect(sameActor(null, null)).toBe(true);
    expect(sameActor({ type: "agent", id: "a" }, { type: "agent", id: "a" })).toBe(true);
    expect(sameActor({ type: "agent", id: "a" }, { type: "person", id: "a" })).toBe(false);
    expect(sameActor({ type: "agent", id: "a" }, null)).toBe(false);
    expect(audienceReady({ mode: "everyone" })).toBe(true);
    expect(audienceReady({ mode: "people", userIds: ["me"] })).toBe(true);
    expect(audienceReady({ mode: "people", userIds: [] })).toBe(false);
  });

  test("who does it is several (ADR 0188): a tap adds one last or takes one off; the first agent a task gets starts", () => {
    const ana = { type: "agent" as const, id: "a1" };
    const bia = { type: "agent" as const, id: "a2" };
    const me = { type: "person" as const, id: "me" };
    expect(toggleActor([], ana)).toEqual([ana]);
    expect(toggleActor([me], ana)).toEqual([me, ana]);
    expect(toggleActor([me, ana], me)).toEqual([ana]);
    // An agent and a person with the same id are two.
    expect(toggleActor([ana], { type: "person", id: "a1" })).toEqual([ana, { type: "person", id: "a1" }]);
    // The first agent put on it is asked; with an agent on it already, another one only gets the task.
    expect(firstAgentAdded([me], [me, ana])).toEqual(ana);
    expect(firstAgentAdded([], [ana])).toEqual(ana);
    expect(firstAgentAdded([ana], [ana, bia])).toBeNull();
    expect(firstAgentAdded([], [me])).toBeNull();
    expect(firstAgentAdded([me, ana], [me])).toBeNull();
  });
});

describe("the other screens of tasks, requests and missions", () => {
  test("an agent's whole waiting line is dropped after the system's alert, never a confirmation opened in the sheet", () => {
    const sheet = src("queue/UsageQueueSheet.tsx");
    const stopAll = sheet.slice(sheet.indexOf("function StopAll("), sheet.indexOf("const N_WIDTH"));
    expect(stopAll).toContain("confirmAction({");
    expect(stopAll).toContain('action: t("usageQueue.yesDontRun"),');
    expect(stopAll).not.toContain("useState");
  });
});
