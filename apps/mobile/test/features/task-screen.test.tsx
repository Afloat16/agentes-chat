import { expect, test } from "bun:test";
import type { ManagedTask, RunStep } from "@agenteschat/client";
import { fakeMachinesOf } from "../../../web/test/fake-api";
import { ADA_ID, ATLAS_ID, asked, controls, ENG_ID, press, pressable, seedState, show, type, words } from "../render";
import { approval, managedTask } from "./fixtures";

const { AgentTasksScreen } = await import("../../src/features/task-manager/AgentTasksScreen");
const { TaskScreen } = await import("../../src/features/task-manager/TaskScreen");

const at = new Date().toISOString();
const open = async (over: Partial<ManagedTask> = {}, steps: RunStep[] = []) => {
  const state = seedState();
  const task = managedTask({ agentId: ADA_ID, channelId: ENG_ID, ...over });
  state.taskManager = { tasks: [task], ended: [], activity: {} };
  state.taskSteps = { r1: { run: { createdAt: at, finishedAt: null }, steps } };
  state.approvals = [approval({ id: "merge", runId: "r1", agentId: ADA_ID })];
  await show(<TaskScreen runId="r1" />, {
    state,
    server: (api) => void fakeMachinesOf.get(api)?.pair({ id: "m1", name: "Studio" }),
  });
  return state;
};

test("a task that waits on your approval is approved or declined on its screen, which says what comes next", async () => {
  const state = await open({ status: "waiting_approval" });
  expect(words()).toContain("Check the invoices");
  expect(words()).toContain("Ada goes on as soon as you approve.");
  await press("Approve");
  expect(asked(state, "approvals.approve").map((args) => args[1])).toEqual(["merge"]);
  const declined = await open({ status: "waiting_approval" });
  await press("Decline");
  await type(/Decline/, "Not today");
  await press("Decline");
  expect(asked(declined, "approvals.refuse").map((args) => args.slice(1))).toEqual([["merge", "Not today"]]);
});

test("only who may stop a task gets Stop; for one another agent asked, it says that agent is told", async () => {
  await open();
  expect(pressable("Stop task")).not.toBeNull();
  expect(words()).not.toContain("If you stop it");
  await open({ delegation: { agentId: ATLAS_ID, origin: { kind: "agent" } } });
  expect(words()).toContain("If you stop it, Atlas is told you did");
  await open({ canStop: false, delegation: { agentId: ATLAS_ID, origin: { kind: "agent" } } });
  expect(controls()).not.toContain("Stop task");
});

test("what it does now shows until its first step, then its last steps, and all of them on a tap", async () => {
  const now = { tool: "web_search", detail: null, connector: null, service: null, serviceIcon: null, at };
  await open({ now });
  expect(words()).toContain("Searching the web");
  const tools = ["list_prs", "web_search", "create_issue", "list_issues", "update_issue"];
  const steps = tools.map((name, i): RunStep => {
    return { seq: i, kind: "tool_call", data: { toolUseId: name, name, input: {} }, createdAt: at };
  });
  const shown = () => ["Using a tool", "Searching the web", "Updating a task"].map((step) => words().includes(step));
  await open({ now: { ...now, tool: "browser_open" }, steps: 5 }, steps);
  expect(words()).not.toContain("Now");
  expect(shown()).toEqual([false, true, true]);
  await press("See all 5 steps");
  expect(shown()).toEqual([true, true, true]);
  // The last one is still going: "now", not the hour it began.
  expect(words()).toContain("Updating a task…now");
});

test("one that waits for room on its computer opens that computer's line", async () => {
  const line = { machineId: "m1", position: 1, of: 2, people: true, estimatedStartAt: null };
  await open({ status: "queued", held: "computer_busy", line });
  await press("See the line");
  expect(words()).toContain("Studio");
});

test("in an agent's list, a task that waits says for how long in days, never as a clock of hours", async () => {
  const state = seedState();
  const since = new Date(Date.now() - 82 * 3_600_000).toISOString();
  const waits = { status: "waiting_input" as const, startedAt: since, createdAt: since };
  const task = managedTask({ agentId: ADA_ID, channelId: ENG_ID, ...waits });
  state.taskManager = { tasks: [task], ended: [], activity: {} };
  await show(<AgentTasksScreen agentId={ADA_ID} from={null} />, { state });
  expect(controls().find((name) => name.startsWith("Check the invoices"))).toMatch(/3 days/);
});
