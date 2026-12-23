import type { VoiceAgentNow, VoiceService } from "@agenteschat/adapters";
import { activityOf } from "../agent-status";
import type { ToolContext, ToolDefinition, ToolOutput } from "../tools/types";
import { outsideMeetingOf } from "./calls";
import { callOfRun } from "./tools";

/** The voice service hears of an agent's work at most this often: what changed meanwhile goes together. */
export const CALL_NOW_EVERY_MS = 2000;

type Voice = Pick<VoiceService, "agentNow">;
type RunContext = Pick<ToolContext, "db" | "orgId" | "agentId" | "runId" | "triggerMessageId">;

/** By run, what the call heard of its work and what it hears next; `timer` while it just heard. */
const runs = new Map<string, { sent: VoiceAgentNow; next: VoiceAgentNow; timer?: ReturnType<typeof setTimeout> }>();
const RUNS_MAX = 2000;

/** Tells the voice service what changed in the work of a run that was asked for in a live call. */
async function tell(voice: Voice, ctx: RunContext, now: VoiceAgentNow) {
  if (!ctx.runId) return;
  const callId = await callOfRun(ctx.db, ctx);
  // What it says of its work there, people from outside would hear.
  if (!callId || (await outsideMeetingOf(ctx.db, { id: callId, orgId: ctx.orgId }))) return;
  if (runs.size >= RUNS_MAX) runs.clear();
  const run = runs.get(ctx.runId) ?? { sent: {}, next: {} };
  runs.set(ctx.runId, run);
  Object.assign(run.next, now);
  if (run.timer) return;
  const send = () => {
    run.timer = undefined;
    const { sent, next } = run;
    const changed: VoiceAgentNow = {
      ...(next.step === sent.step ? {} : { step: next.step }),
      ...(JSON.stringify(next.page) === JSON.stringify(sent.page) ? {} : { page: next.page }),
    };
    if (Object.keys(changed).length === 0) return;
    Object.assign(sent, changed);
    run.timer = setTimeout(send, CALL_NOW_EVERY_MS);
    void voice.agentNow(ctx.orgId, callId, ctx.agentId, changed).catch(() => {});
  };
  send();
}

/** A tool starts: the step, in the words of the agent's line. One that says nothing there leaves the last. */
export async function callStep(voice: Voice, ctx: RunContext, tool: ToolDefinition) {
  const step = activityOf(tool)?.text.slice(0, 100);
  if (step) await tell(voice, ctx, { step });
}

/** A browser tool ended: the page its browser is on now (null, none). */
export async function callPage(voice: Voice, ctx: RunContext, output: ToolOutput) {
  const tab = output.browser?.tab;
  if (tab !== undefined) await tell(voice, ctx, { page: tab });
}

/** The run ended or waits on a person: nothing more of it is said. */
export function forgetCallRun(runId: string) {
  clearTimeout(runs.get(runId)?.timer);
  runs.delete(runId);
}
