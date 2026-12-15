import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createFakeVoiceService, type FakeVoiceService } from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import {
  applyVoiceEvents,
  CALL_ASK_GUIDANCE,
  type CallsEngine,
  createCallVoiceToolSource,
  createChannel,
  endCall,
  forgetVoiceConfig,
  insertMessage,
  inviteAgent,
  runAuthorityById,
  sayRunAnswer,
  spokenPart,
  spokenRunEnded,
  startOrJoinCall,
  type ToolContext,
  voiceHandoff,
} from "../src";
import { isAgentOnlyNotice } from "../src/notices";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
let voice: FakeVoiceService;
let calls: CallsEngine;

beforeAll(async () => {
  f = await setup({ reply: { chunks: ["Sure."] } });
});
afterAll(() => f.close());

beforeEach(() => {
  forgetVoiceConfig();
  voice = createFakeVoiceService();
  calls = {
    db: f.db,
    pubsub: f.pubsub,
    voice,
    gateway: f.gateway,
    replyModel: async () => f.agent.model,
    recapModel: async () => f.agent.model,
  };
});

/** A live call with the agent in it, in a channel that answers in threads. */
async function callWithAgent(name: string) {
  const room = await createChannel(f.db, f.owner.id, f.org.id, { name, visibility: "public" }, { pubsub: f.pubsub });
  await f.db.update(schema.channels).set({ replyInThreads: true }).where(eq(schema.channels.id, room.id));
  await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: room.id, agentId: f.agent.id });
  const { call } = await startOrJoinCall(calls, f.owner.id, f.org.id, room.id);
  await inviteAgent(calls, f.owner.id, f.org.id, call.id, f.agent.id);
  await applyVoiceEvents(calls, [
    { id: `${name}-in`, type: "agent_state", callId: call.id, agentId: f.agent.id, state: "joined", voice: "on" },
  ]);
  return { room, call };
}

test("work asked out loud wakes the agent's own run for who said it, and nothing is posted as them", async () => {
  const { room, call } = await callWithAgent("asks-run");
  await applyVoiceEvents(calls, [
    {
      id: "u1",
      type: "utterances",
      callId: call.id,
      items: [
        { speaker: `u:${f.owner.id}`, startMs: 61_000, endMs: 63_000, text: "Did the deploy go out?", lang: "en" },
      ],
    },
  ]);
  const { messageId } = await voiceHandoff(calls, {
    callId: call.id,
    agentId: f.agent.id,
    speaker: `u:${f.owner.id}`,
    text: "And what is our MRR now?",
    task: "Look up the current MRR",
  });
  const [m] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, messageId));
  expect(m?.authorType).toBe("agent");
  expect(m?.authorAgentId).toBe(f.agent.id);
  expect(m?.authorUserId).toBeNull();
  expect(isAgentOnlyNotice(m?.meta as Record<string, unknown>)).toBe(true);
  const notice = (m?.meta as { notice: { kind: string; text: string; refs: Record<string, string> } } | undefined)
    ?.notice;
  if (!notice) throw new Error("no notice");
  expect(notice.kind).toBe("call_ask");
  expect(notice.refs).toMatchObject({ personId: f.owner.id, callId: call.id, words: "And what is our MRR now?" });
  expect(notice.text).toContain('asked you this out loud just now: "And what is our MRR now?"');
  expect(notice.text).toContain("What to do: Look up the current MRR");
  expect(notice.text).toContain("[1:01] ");
  expect(notice.text).toContain(": Did the deploy go out?");
  expect(notice.text).toContain(CALL_ASK_GUIDANCE);
  // Nobody's words are posted in their name.
  const people = await f.db
    .select()
    .from(schema.messages)
    .where(and(eq(schema.messages.channelId, room.id), eq(schema.messages.authorType, "person")));
  expect(people).toHaveLength(0);
  const runs = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, messageId));
  expect(runs).toHaveLength(1);
  // Its answer goes in the conversation people see, not in a thread under a line they don't.
  expect(runs[0]?.replyInThread).toBe(false);
  expect(await runAuthorityById(f.db, f.org.id, runs[0]?.id as string)).toMatchObject({
    kind: "person",
    personId: f.owner.id,
  });
  await endCall(calls, call.id, "empty");
});

test("its answer is spoken in the agent's voice now; a run that stops short only ends the work", async () => {
  const { call } = await callWithAgent("asks-say");
  const { messageId } = await voiceHandoff(calls, {
    callId: call.id,
    agentId: f.agent.id,
    speaker: `u:${f.owner.id}`,
    text: "What is our MRR?",
  });
  const [run] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, messageId));
  if (!run) throw new Error("no run");
  expect(await spokenRunEnded(f.db, run)).toBe(true);
  expect(await spokenRunEnded(f.db, run, "failed")).toBe(true);
  const jobs = await f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, "call.say"));
  expect(jobs.map((j) => j.dedupeKey)).toEqual(
    expect.arrayContaining([`call.say:${run.id}`, `call.say:${run.id}:failed`]),
  );
  // Another agent's run, or one a person's message woke, says nothing in the call.
  expect(await spokenRunEnded(f.db, { ...run, agentId: crypto.randomUUID() })).toBe(false);
  await f.db.update(schema.agents).set({ voiceId: "v2" }).where(eq(schema.agents.id, f.agent.id));
  await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: call.channelId,
    author: { type: "agent", agentId: f.agent.id, runId: run.id, hop: 1, stretchId: null },
    body: "It's about four thousand dollars a month, up 5% from last month. The details are in the chat.\n\n- **March:** 3,800\n- **April:** 4,000\n\nhttps://example.com/mrr",
  });
  await sayRunAnswer(calls, { callId: call.id, agentId: f.agent.id, runId: run.id });
  expect(voice.said.at(-1)).toEqual({
    callId: call.id,
    agentId: f.agent.id,
    text: "It's about four thousand dollars a month, up 5% from last month. The details are in the chat.",
    voiceId: "v2",
  });
  await sayRunAnswer(calls, { callId: call.id, agentId: f.agent.id, runId: run.id, status: "failed" });
  expect(voice.said.at(-1)).toMatchObject({ text: "", voiceId: "v2" });
  await endCall(calls, call.id, "empty");
});

test("what is said out loud: the lines before a list, without bare links; a list alone is said as it is", () => {
  expect(spokenPart("Done, see https://example.com/x for it.\n\nMore here.", {})).toBe("Done, see for it. More here.");
  expect(spokenPart("# Report\n\nAll good.", {})).toBe("Report All good.");
  expect(spokenPart("- one\n- two", {})).toBe("one two");
});

test("an agent in a call changes its own voice when asked, kept as chosen", async () => {
  const { room, call } = await callWithAgent("asks-voice");
  const source = createCallVoiceToolSource(voice);
  const ctx = { db: f.db, orgId: f.org.id, agentId: f.agent.id, channelId: room.id, runId: "" } as ToolContext;
  const [tool] = await source.tools(ctx);
  if (!tool) throw new Error("not listed in the call");
  await f.db.update(schema.agents).set({ voiceId: "v1", voiceSource: "auto" }).where(eq(schema.agents.id, f.agent.id));
  const voiceOf = async () =>
    (await f.db.select().from(schema.agents).where(eq(schema.agents.id, f.agent.id)))[0] as {
      voiceId: string | null;
      voiceSource: string | null;
    };
  const masculine = await tool.execute({ like: "masculine" }, ctx);
  expect(masculine.isError).toBeFalsy();
  expect(await voiceOf()).toMatchObject({ voiceId: "v2", voiceSource: "chosen" });
  // No other voice of that kind: it says so instead of picking a wrong one.
  expect((await tool.execute({ like: "masculine" }, ctx)).isError).toBe(true);
  await tool.execute({ like: "bright" }, ctx);
  expect((await voiceOf()).voiceId).toBe("v3");
  // "Another one": any voice but its own.
  await tool.execute({ like: "other" }, ctx);
  expect((await voiceOf()).voiceId).not.toBe("v3");
  await endCall(calls, call.id, "empty");
  // Not in a live call here: not listed.
  expect(await source.tools(ctx)).toHaveLength(0);
});
