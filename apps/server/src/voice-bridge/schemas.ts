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
const RECORDING_FAILURES = ["no_start", "recorder", "upload", "disk"] as const;
const RECORDING_STOPS = ["ended", "max_length", "recorder"] as const;

const Recording = z
  .object({
    id: Id,
    type: z.literal("recording"),
    callId: z.uuid(),
    recordingId: z.uuid(),
    state: z.enum(["recording", "stopped", "uploaded", "failed"]),
    at: Iso.nullish().openapi({ description: "`recording`: when filming began; `stopped`: when it ended." }),
    size: z.number().int().min(1).max(5_000_000_000).optional(),
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    durationMs: z.number().int().min(0).max(2_147_483_647).optional(),
    width: z.number().int().min(1).max(8192).optional(),
    height: z.number().int().min(1).max(8192).optional(),
    contentType: z.literal("video/mp4").optional(),
    reason: z.enum([...RECORDING_FAILURES, "ended", "max_length"]).optional(),
  })
  .refine((e) => e.state !== "recording" || typeof e.at === "string", { message: "`recording` needs `at`" })
  .refine(
    (e) =>
      e.state !== "uploaded" ||
      (e.size !== undefined &&
        e.sha256 !== undefined &&
        e.durationMs !== undefined &&
        e.width !== undefined &&
        e.height !== undefined),
    { message: "`uploaded` needs size, sha256, durationMs, width and height" },
  )
  .refine((e) => e.state !== "failed" || RECORDING_FAILURES.some((r) => r === e.reason), {
    message: "`failed` needs `reason`: no_start, recorder, upload or disk",
  })
  .refine((e) => e.state !== "stopped" || RECORDING_STOPS.some((r) => r === e.reason), {
    message: "`stopped` needs `reason`: ended, max_length or recorder",
  })
  .openapi({
    description:
      "A recording the service films: `recording` once filming began, `stopped` when filming ended by itself (the " +
      "view saw the call end, the length limit, or the recorder broke; the file still uploads), `uploaded` once the " +
      "video is in the bucket (`POST /recordings/{id}/upload`), `failed` with why. A state never goes back.",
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
  .union([
    z.discriminatedUnion("type", [
      Participant,
      AgentState,
      Activity,
      Utterances,
      TranscriptClosed,
      RoomFinished,
      Speech,
    ]),
    Recording,
  ])
  .openapi("VoiceEvent");

export const VoiceRecordingUpload = z
  .object({ size: z.number().int().min(1).max(5_000_000_000), contentType: z.literal("video/mp4") })
  .openapi("VoiceRecordingUpload");

export const VoiceRecordingUploadUrl = z
  .object({
    url: z.string().max(8000),
    method: z.literal("PUT"),
    headers: z.record(z.string(), z.string()).openapi({ description: "Send these headers as they are." }),
    expiresAt: Iso,
  })
  .openapi("VoiceRecordingUploadUrl");

export const VoiceEvents = z.object({ events: z.array(VoiceEventSchema).max(200) }).openapi("VoiceEvents");

export const VoiceOk = z.object({ ok: z.literal(true) }).openapi("VoiceOk");

export const VoiceContext = z
  .object({
    call: z.object({
      orgId: z.uuid(),
      channelId: z.uuid(),
      kind: z.enum(["dm", "channel"]),
      title: z.string().max(200),
      recording: z.boolean().openapi({ description: "The call is being filmed now; everyone in it was told." }),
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
