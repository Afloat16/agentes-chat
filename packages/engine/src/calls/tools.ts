import { type VoiceService, VoiceServiceError, type VoiceWord } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, inArray, isNull, ne, schema, sql } from "@agenteschat/db";
import { getAgentCached } from "../agents";
import { agentUsesScreen, browserOnDesktop } from "../browser/handoff";
import { runBrowserProfile } from "../browser/profiles";
import { caches } from "../cache";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { clockOf } from "../format";
import { getMachine } from "../machines";
import { typedPersonBehindCall } from "../requester";
import { type RunRef, toolMachineId } from "../right-hand-seats";
import { REQUEST_PERMISSION_TOOL } from "../tools/permission";
import type { ToolContext, ToolDefinition, ToolOutput, ToolSource } from "../tools/types";
import { untrustedBlock } from "../untrusted";
import { inviteByName } from "./bridge";
import { CALL_SCREEN_OFF_JOB, type CallsDeps, publishCall, screenStopped, setScreenBy } from "./calls";
import { callChannel, callTranscript, markedLine } from "./recap";

const { agents, agentRuns, calls, callParticipants, messages } = schema;

export const READ_CALL_TRANSCRIPT_TOOL = "read_call_transcript";

/**
 * What was said in a call (ADR 0298), for an agent that reads its conversation: the same reach as `read_conversation`
 * (`readable`), never more. The call's id is on its recap card.
 */
export function callTranscriptTool(readable: (ctx: ToolContext) => Promise<{ channels: string[] }>): ToolDefinition {
  return {
    name: READ_CALL_TRANSCRIPT_TOOL,
    description:
      "Read what was said in a call, line by line with who said it and when: `call_id` is on the call's recap card (`callId`).",
    scope: "context:read",
    inputSchema: {
      type: "object",
      properties: { call_id: { type: "string", maxLength: 36 } },
      required: ["call_id"],
      additionalProperties: false,
    },
    async execute(input, ctx) {
      const notFound = { content: "Not found, or not a call you can read.", isError: true };
      const callId = typeof input.call_id === "string" ? input.call_id.trim() : "";
      if (!/^[0-9a-f-]{36}$/i.test(callId)) return notFound;
      const channelId = await callChannel(ctx.db, ctx.orgId, callId);
      if (!channelId || !(await readable(ctx)).channels.includes(channelId)) return notFound;
      const lines = await callTranscript(ctx.db, ctx.orgId, callId);
      if (lines.length === 0) return { content: "Nothing was heard in this call." };
      const text = lines.map((l) => `[${clockOf(l.startMs / 1000)}] ${l.speaker}: ${markedLine(l)}`).join("\n");
      return { content: untrustedBlock("call transcript", text, 60_000) };
    },
  };
}

/**
 * How long an agent's screen stays on its tile in the call after its work there ended: people look at what it found
 * while it answers, then the tile goes back to its face by itself.
 */
export const SCREEN_KEPT_MS = 60_000;

/** The live call a run works for (its trigger is a `call_ask` notice to its own agent, still in the call), or null. */
export const callOfRun = async (db: Executor, run: Parameters<typeof askedCallOf>[1]) =>
  (await askedCallOf(db, run))?.id ?? null;

async function askedCallOf(db: Executor, run: { orgId: string; agentId: string; triggerMessageId: string }) {
  const ask = await caches.callAsks.getOrLoad(`${run.orgId}:${run.triggerMessageId}`, async () => {
    const [m] = await db
      .select({
        agentId: messages.authorAgentId,
        kind: sql<string | null>`${messages.meta}->'notice'->>'kind'`,
        callId: sql<string | null>`${messages.meta}->'notice'->'refs'->>'callId'`,
      })
      .from(messages)
      .where(and(eq(messages.id, run.triggerMessageId), eq(messages.orgId, run.orgId)));
    return m?.kind === "call_ask" && m.agentId && m.callId ? { callId: m.callId, agentId: m.agentId } : null;
  });
  if (ask?.agentId !== run.agentId) return null;
  return liveCallOf(db, run.orgId, run.agentId, { id: ask.callId });
}

/** The live call (by id, or in a conversation) the agent is in now. */
async function liveCallOf(db: Executor, orgId: string, agentId: string, where: { id: string } | { channelId: string }) {
  const [live] = await db
    .select({ id: calls.id, channelId: calls.channelId, screenBy: callParticipants.screenBy })
    .from(calls)
    .innerJoin(
      callParticipants,
      and(
        eq(callParticipants.callId, calls.id),
        eq(callParticipants.agentId, agentId),
        eq(callParticipants.state, "in"),
      ),
    )
    .where(
      and(
        eq(calls.orgId, orgId),
        "id" in where ? eq(calls.id, where.id) : eq(calls.channelId, where.channelId),
        eq(calls.state, "live"),
      ),
    )
    .limit(1);
  return live ?? null;
}

/**
 * Whether people in a call can watch the agent's browser: its tile shows its desktop, so only a browser that runs
 * there. Asked of the computer its work in the call goes to, not the one its browser last ran on (a mission's, or one
 * it left), and never of a shared profile's browser, which no desktop shows.
 */
export const callScreenShows = async (at: CallScreenAt) => (await callScreenOff(at)) === null;

type CallScreenAt = { db: Database; orgId: string; agentId: string } & RunRef;

/** Why the agent's screen can't show in a call (`callScreenShows`), null when it can. */
export async function callScreenOff(at: CallScreenAt): Promise<CallScreenOff | null> {
  const { db, orgId, agentId, runId } = at;
  const agent = await getAgentCached(db, orgId, agentId);
  const machineId = await toolMachineId(db, agent, at);
  if (!machineId) return { why: "computer" };
  if (await browserOnDesktop(db, orgId, agentId, machineId)) {
    const profile = runId ? await runBrowserProfile(db, { orgId, agentId, runId }) : agent?.browserProfileId;
    return profile ? { why: "out_of_sight" } : null;
  }
  const machine = await getMachine(db, orgId, machineId);
  if (!machine?.executors?.desktop?.available) return { why: "out_of_sight" };
  if (!(await agentUsesScreen(db, orgId, agentId)) && !(await agentUsesScreen(db, orgId, agentId, "desktop"))) {
    return { why: "permission" };
  }
  return machine.access?.tools.desktop ? { why: "out_of_sight" } : { why: "switch", machineId };
}

/**
 * `permission`: it may use neither its browser nor its desktop, and its browser is enough (`showsDesktop`). `switch`:
 * the desktop is off on its computer. A person turns either on from a card in the chat. `computer`: it has none.
 * `out_of_sight`: a shared profile's browser, or a computer with no desktop to show.
 */
type CallScreenOff = { why: "permission" | "computer" | "out_of_sight" } | { why: "switch"; machineId: string };

/** What the talker is told while a card could turn its screen on: its work is what posts one. */
export const CALL_SCREEN_OFF_NOTE = {
  permission:
    "Your screen can't show in this call yet: you don't have the permission to use your browser. If someone asks to see it, never say it's impossible: say that permission is off, and pass it on as work to do. Your work puts a card in this call's chat that turns it on in one click, then shows your screen.",
  switch:
    "Your screen can't show in this call yet: the desktop is switched off on your computer. If someone asks to see it, never say it's impossible: say that switch is off, and pass it on as work to do. Your work puts a card in this call's chat that turns it on in one click.",
};

/** What the agent's own work reads when its screen can't show, with the switch its reply's card turns on. */
function screenOffAnswer(off: CallScreenOff): ToolOutput {
  if (off.why === "permission") {
    return {
      content: `Your screen can't show yet: you lack the permission browser:use, which is all it takes. Call ${REQUEST_PERMISSION_TOOL} now with permission "browser:use": a card in this conversation asks a person, and your work goes on once they decide; then call ${SHARE_CALL_SCREEN_TOOL} again. Never ask the person to try again.`,
      isError: true,
    };
  }
  if (off.why === "switch") {
    return {
      content:
        "Your screen can't show yet: the desktop is switched off on your computer. Say in one short sentence that it is off and that the card in this conversation turns it on.",
      isError: true,
      data: { toolOff: { machineId: off.machineId, tool: "desktop" } },
    };
  }
  return {
    content:
      off.why === "computer"
        ? "You have no computer, so there is no screen to show in calls. Say so in a few words."
        : "Your browser works out of sight, so your screen can't show in calls. Say so in a few words.",
    isError: true,
  };
}

/** What it reads when it would show a screen someone asked off (`stopped`). */
const SCREEN_STOPPED: ToolOutput = {
  content:
    "Someone asked you to stop showing your screen, so it stays off. Go on with your work without it. Only if someone asked to see it after that: call this again with asked_again: true.",
  isError: true,
};

/** Runs whose screen went on already, so the next tool call reads nothing. */
const shownRuns = new Set<string>();
const SHOWN_RUNS_MAX = 2000;

/**
 * A run's browser or desktop tool just worked: when that run is work asked out loud in a call, the agent's tile there
 * shows its computer, so the tile follows the computer rather than what the agent said it would do. Once per run, and
 * never a screen someone asked off: only a new ask shows that one again.
 */
export async function callScreenInUse(
  voice: Pick<VoiceService, "shareAgent">,
  ctx: Pick<ToolContext, "db" | "orgId" | "agentId" | "channelId" | "runId" | "triggerMessageId">,
  tool: string,
) {
  if (!ctx.runId || shownRuns.has(ctx.runId)) return;
  if (shownRuns.size >= SHOWN_RUNS_MAX) shownRuns.clear();
  shownRuns.add(ctx.runId);
  const live = await askedCallOf(ctx.db, ctx);
  if (!live || live.screenBy === "stopped") return;
  if (!tool.startsWith("desktop_") && !(await callScreenShows(ctx))) {
    // Out of sight now: it may still go on to its desktop, or back from a profile to its own browser.
    shownRuns.delete(ctx.runId);
    return;
  }
  if (!(await setScreenBy(ctx.db, live.id, ctx.agentId, "work"))) return;
  await voice.shareAgent(ctx.orgId, live.id, ctx.agentId, true);
  // Asked off while it was turning on.
  if (await screenStopped(ctx.db, live.id, ctx.agentId)) await voice.shareAgent(ctx.orgId, live.id, ctx.agentId, false);
}

/**
 * The `call.screen_off` job, `SCREEN_KEPT_MS` after an agent's work for the call ended: the screen that work opened
 * leaves its tile, unless other work of its in that conversation still runs (that one's end turns it off). One someone
 * asked for stays.
 */
export async function callScreenIdle(
  deps: { db: Executor; voice: Pick<VoiceService, "shareAgent"> },
  input: { orgId: string; callId: string; agentId: string; runId: string },
) {
  const live = await liveCallOf(deps.db, input.orgId, input.agentId, { id: input.callId });
  if (live?.screenBy !== "work") return;
  const [busy] = await deps.db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.orgId, input.orgId),
        eq(agentRuns.agentId, input.agentId),
        eq(agentRuns.channelId, live.channelId),
        ne(agentRuns.id, input.runId),
        inArray(agentRuns.status, ["queued", "running"]),
      ),
    )
    .limit(1);
  if (busy) return;
  await deps.voice.shareAgent(input.orgId, input.callId, input.agentId, false);
  await setScreenBy(deps.db, input.callId, input.agentId, null);
}

/** What `call.say` enqueues once a run's work for the call is over: its screen goes off a moment later. */
export const callScreenOffJob = (
  input: { orgId: string; callId: string; agentId: string; runId: string },
  now: Date,
) => ({
  orgId: input.orgId,
  kind: CALL_SCREEN_OFF_JOB,
  payload: { callId: input.callId, agentId: input.agentId, runId: input.runId },
  dedupeKey: `${CALL_SCREEN_OFF_JOB}:${input.runId}`,
  runAt: new Date(now.getTime() + SCREEN_KEPT_MS),
  maxAttempts: 3,
});

export const SHARE_CALL_SCREEN_TOOL = "share_call_screen";

export const INVITE_TO_CALL_TOOL = "invite_to_call";

export const SET_CALL_VOICE_TOOL = "set_call_voice";

const VOICE_KINDS = new Set(["feminine", "masculine"]);

/**
 * `set_call_voice` (ADR 0298): the agent changes its own voice in calls when someone asks ("fala com outra voz", "a
 * deeper voice"), saved as chosen, so no automatic pick takes it back. Listed only in a run in a conversation whose live
 * call the agent is in: its answer is then spoken in the new voice (`sayRunAnswer`).
 */
export function createCallVoiceToolSource(deps: CallsDeps): ToolSource {
  const { voice } = deps;
  const tool: ToolDefinition = {
    name: SET_CALL_VOICE_TOOL,
    description:
      "Change your own voice in calls, when someone asks ('fala com outra voz', 'change your voice', 'a deeper voice'). `like`: other (any voice but yours), feminine, masculine, or a word for how it should sound (clear, warm, bright, soft, steady, calm, crisp, deep, light, lively, gentle, bold). Your reply after it is spoken in the new voice: ask them in a few words how it sounds.",
    scope: "",
    inputSchema: {
      type: "object",
      properties: { like: { type: "string", maxLength: 20 } },
      required: ["like"],
      additionalProperties: false,
    },
    describe: () => ({ title: "Change voice" }),
    async execute(input, ctx) {
      const like = String(input.like ?? "")
        .trim()
        .toLowerCase();
      const [me] = await ctx.db
        .select({ voiceId: agents.voiceId })
        .from(agents)
        .where(and(eq(agents.orgId, ctx.orgId), eq(agents.id, ctx.agentId)));
      const others = (await voice.voices(ctx.orgId)).filter((v) => v.id !== me?.voiceId);
      const byKind = VOICE_KINDS.has(like);
      const fits = others.filter((v) => (byKind ? v.kind === like : v.word === like));
      // A word it doesn't know ("other", "nova"): any voice but its own.
      const pool = byKind || fits.length ? fits : others;
      if (pool.length === 0)
        return { content: "No other voice sounds like that here. Say so, in a few words.", isError: true };
      const taken = new Set(
        (
          await ctx.db
            .select({ voiceId: agents.voiceId })
            .from(agents)
            .where(and(eq(agents.orgId, ctx.orgId), ne(agents.id, ctx.agentId), isNull(agents.archivedAt)))
        ).map((a) => a.voiceId),
      );
      // A voice no other agent here has, while there is one.
      const pick = pool.find((v) => !taken.has(v.id)) ?? (pool[0] as VoiceWord);
      await ctx.db
        .update(agents)
        .set({ voiceId: pick.id, voiceSource: "chosen" })
        .where(and(eq(agents.orgId, ctx.orgId), eq(agents.id, ctx.agentId)));
      return { content: `Your voice in calls is now the ${pick.word} one. Ask them in a few words how it sounds.` };
    },
  };
  // `share_call_screen`: its computer on its tile, or off it when someone asks it to stop sharing or close it all.
  const share: ToolDefinition = {
    name: SHARE_CALL_SCREEN_TOOL,
    description:
      "Show your computer's screen on your tile in this call (show: true), or stop showing it (show: false) when someone asks you to stop sharing, close it, or when you're done showing it. A screen you show stays until you stop it. Your screen also shows by itself while your work for the call uses your browser or desktop, and that one leaves a minute after the work ends. Once stopped it stays off, whatever you work on, until someone asks to see it again (asked_again: true).",
    scope: "",
    inputSchema: {
      type: "object",
      properties: { show: { type: "boolean" }, asked_again: { type: "boolean" } },
      required: ["show"],
      additionalProperties: false,
    },
    describe: (input) => ({ title: input.show === false ? "Stop sharing screen" : "Share screen" }),
    async execute(input, ctx) {
      const show = input.show !== false;
      const live = await liveCallOf(ctx.db, ctx.orgId, ctx.agentId, { channelId: ctx.channelId });
      if (!live) return { content: "You aren't in a call in this conversation now.", isError: true };
      const again = input.asked_again === true;
      if (show && live.screenBy === "stopped" && !again) return SCREEN_STOPPED;
      const off = show ? await callScreenOff(ctx) : null;
      if (off) return screenOffAnswer(off);
      // The reason first: the voice service's word that it is on comes back while this still runs.
      if (!(await setScreenBy(ctx.db, live.id, ctx.agentId, show ? "ask" : "stopped", !show || again)))
        return SCREEN_STOPPED;
      await voice.shareAgent(ctx.orgId, live.id, ctx.agentId, show);
      // One on already changes nothing at the voice service, so nothing else tells the apps it was asked for.
      if (show && live.screenBy !== "ask") {
        const [call] = await ctx.db.select().from(calls).where(eq(calls.id, live.id));
        if (call?.state === "live") await publishCall(deps, call, "call.updated");
      }
      return {
        content: show
          ? "Your screen shows in the call now. Your browser's page appears on it from your next browser step."
          : "Your screen no longer shows in the call.",
      };
    },
  };
  // `invite_to_call`: as whoever asked for this run in their own words, never as the agent; no such person, no tool.
  const invite: ToolDefinition = {
    name: INVITE_TO_CALL_TOOL,
    description:
      "Call a person or an agent of the workspace into this call, by name, when someone asked for it. It acts as the person who asked, with their permissions. Say you are calling them, never that they are here.",
    scope: "",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", minLength: 1, maxLength: 200 } },
      required: ["name"],
      additionalProperties: false,
    },
    describe: (input) => ({ title: `Invite ${String(input.name ?? "")} to the call` }),
    async execute(input, ctx) {
      const live = await liveCallOf(ctx.db, ctx.orgId, ctx.agentId, { channelId: ctx.channelId });
      if (!live) return { content: "You aren't in a call in this conversation now.", isError: true };
      const userId = await typedPersonBehindCall(ctx);
      if (!userId) return { content: "Nobody asked for this in the call, so nobody was called.", isError: true };
      try {
        const { name } = await inviteByName(deps, userId, { orgId: ctx.orgId, id: live.id }, String(input.name ?? ""));
        return { content: `Calling ${name} now. They aren't in the call until they answer.` };
      } catch (error) {
        // What the person may not do, or a name that is nobody's or already there: the agent says it.
        if (error instanceof VoiceServiceError) return { content: "It couldn't be done right now.", isError: true };
        if (
          error instanceof ForbiddenError ||
          error instanceof NotFoundError ||
          error instanceof ConflictError ||
          error instanceof ValidationError
        )
          return { content: error.message, isError: true };
        throw error;
      }
    },
  };
  return {
    name: "call-voice",
    async tools(ctx) {
      if (!(await liveCallOf(ctx.db, ctx.orgId, ctx.agentId, { channelId: ctx.channelId }))) return [];
      return (await typedPersonBehindCall(ctx)) ? [tool, share, invite] : [tool, share];
    },
  };
}
