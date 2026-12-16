import { z } from "@hono/zod-openapi";

const Id = z.string().min(1).max(64);
const Iso = z.string().max(40);
const Identity = z
  .string()
  .regex(/^[ua]:[A-Za-z0-9_-]{1,64}$/)
  .openapi({ description: "`u:<userId>` for a person, `a:<agentId>` for an agent." });

const Participant = z.object({
  id: Id,
  type: z.literal("participant"),
  callId: z.uuid(),
  identity: Identity,
  joined: z.boolean(),
  at: Iso,
});
const AgentState = z.object({
  id: Id,
  type: z.literal("agent_state"),
  callId: z.uuid(),
  agentId: z.uuid(),
  state: z.enum(["joining", "joined", "left"]),
  voice: z.enum(["on", "capped"]),
});
const Activity = z.object({ id: Id, type: z.literal("activity"), callId: z.uuid(), at: Iso });
const Utterances = z.object({
  id: Id,
  type: z.literal("utterances"),
  callId: z.uuid(),
  items: z
    .array(
      z.object({
        speaker: Identity,
        startMs: z.number().int().min(0).max(2_147_483_647),
        endMs: z.number().int().min(0).max(2_147_483_647),
        text: z.string().max(4000),
        lang: z.string().max(16).nullable(),
      }),
    )
    .max(200),
});
const TranscriptClosed = z.object({ id: Id, type: z.literal("transcript_closed"), callId: z.uuid() });
const RoomFinished = z.object({ id: Id, type: z.literal("room_finished"), callId: z.uuid() });
const Layer = z.enum(["f", "h", "q"]);
const Media = z.object({
  id: Id,
  type: z.literal("media"),
  callId: z.uuid(),
  list: z.object({
    version: z.number().int().min(0),
    members: z.array(Identity).max(100),
    tracks: z
      .array(
        z.object({
          identity: Identity,
          name: z.enum(["mic", "camera", "screen"]),
          gen: z.number().int().min(0),
          muted: z.boolean(),
          layers: z.array(Layer).max(3),
        }),
      )
      .max(300),
  }),
});

const Speech = z
  .object({
    id: z.uuid().openapi({ description: "The usage row's own id: the same event twice writes one row." }),
    type: z.literal("speech"),
    callId: z.uuid(),
    agentId: z.uuid(),
    provider: z.string().regex(/^[a-z0-9-]{1,40}$/),
    model: z.string().regex(/^[A-Za-z0-9._:-]{1,80}$/),
    characters: z.number().int().min(0).max(10_000_000),
    costNanoUsd: z.number().int().min(0).max(1_000_000_000_000),
  })
  .openapi({
    description:
      "What an agent's speech cost on a hosted voice: characters spoken at the service's price, recorded as a voice usage row.",
  });

export const VoiceEventSchema = z
  .discriminatedUnion("type", [
    Participant,
    AgentState,
    Activity,
    Utterances,
    TranscriptClosed,
    RoomFinished,
    Media,
    Speech,
  ])
  .openapi("VoiceEvent");

const AgentIdentity = z.string().regex(/^a:[A-Za-z0-9_-]{1,64}$/);
const Face = z.discriminatedUnion("k", [
  z.object({ k: z.literal("gaze"), to: z.string().max(70).nullable() }),
  z.object({ k: z.literal("nod"), amp: z.number().min(-1).max(1) }),
  z.object({ k: z.literal("speak"), p: z.enum(["pre", "start", "end"]) }),
  z.object({ k: z.literal("expr"), e: z.literal("happy"), ms: z.number().min(0).max(60_000) }),
]);
const Caption = z.object({
  id: z.string().min(1).max(128),
  speaker: Identity,
  text: z.string().max(2000),
  final: z.boolean(),
  lang: z.string().max(16).nullable(),
});
const RoomEvent = z.discriminatedUnion("kind", [
  z.object({ from: AgentIdentity, kind: z.literal("face"), face: Face }),
  z.object({ from: AgentIdentity, kind: z.literal("caption"), caption: Caption }),
  z.object({
    from: AgentIdentity,
    kind: z.literal("activity"),
    activity: z.enum(["listening", "addressed", "thinking", "speaking"]),
  }),
]);

export const VoiceRoom = z.object({ callId: z.uuid(), events: z.array(RoomEvent).min(1).max(50) }).openapi("VoiceRoom");

export const VoiceEvents = z.object({ events: z.array(VoiceEventSchema).max(200) }).openapi("VoiceEvents");

export const VoiceOk = z.object({ ok: z.literal(true) }).openapi("VoiceOk");

export const VoiceContext = z
  .object({
    call: z.object({
      orgId: z.uuid(),
      channelId: z.uuid(),
      kind: z.enum(["dm", "channel"]),
      title: z.string().max(200),
    }),
    agent: z.object({ name: z.string().max(200), role: z.string().max(500), persona: z.string().max(20_000) }),
    org: z.object({ name: z.string().max(200), context: z.string().max(20_000) }),
    roster: z
      .array(z.object({ identity: Identity, name: z.string().max(200), kind: z.enum(["person", "agent"]) }))
      .max(200),
    recentChat: z.array(z.object({ identity: Identity, text: z.string().max(4000), at: Iso })).max(20),
  })
  .openapi("VoiceContext");

export const VoiceReply = z
  .object({
    callId: z.uuid(),
    agentId: z.uuid(),
    system: z.string().max(40_000),
    messages: z
      .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(8000) }))
      .min(1)
      .max(40),
    notes: z.string().max(8000).optional(),
    maxTokens: z.number().int().min(1).max(300),
  })
  .openapi("VoiceReply");

export const VoiceHandoff = z
  .object({
    callId: z.uuid(),
    agentId: z.uuid(),
    speaker: z.string().regex(/^u:[A-Za-z0-9_-]{1,64}$/),
    text: z.string().min(1).max(4000),
  })
  .openapi("VoiceHandoff");

export const VoiceChat = z
  .object({ callId: z.uuid(), agentId: z.uuid(), text: z.string().min(1).max(4000) })
  .openapi("VoiceChat");

export const VoicePosted = z.object({ messageId: z.uuid() }).openapi("VoicePosted");
