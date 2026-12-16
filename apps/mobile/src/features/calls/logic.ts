import { capTiles, raisedHands } from "@agenteschat/client/lib/call-grid";
import { activityOf, handOf, isAtWork, quietOf } from "@agenteschat/client/lib/call-room";
import { type RosterMark, type RosterVoiceMark, rosterMarks } from "@agenteschat/client/lib/call-roster";
import type { RippleMode } from "@agenteschat/ui/sky/ripples";
import { videoClock } from "../files/logic";
import type {
  CallParticipant,
  CallRecapCard,
  CallView,
  Caption,
  FaceEvent,
  RecapOwner,
  TranscriptItem,
  VoiceOption,
} from "./types";

/**
 * The phone's call decisions as values (ADR 0297): who is on screen and how, when a lone person is asked "Still here?",
 * when a call rings here, what a recap card holds. The screens only draw what these answer.
 */

/** A lone person silent this long sees "Still here?" with a soft sound. */
export const IDLE_PROMPT_MS = 4 * 60_000;
/** And leaves the call at this. The server ends it soon after on its own. */
export const IDLE_LEAVE_MS = 5 * 60_000;
/** The server hears this device's activity at most this often. */
export const ACTIVITY_EVERY_MS = 30_000;
/** Caption lines kept: the call's recent lines, scrolled back in their box; older ones are in the recap. */
export const CAPTION_LINES = 50;

export const personIdentity = (userId: string) => `u:${userId}`;
export const agentIdentity = (agentId: string) => `a:${agentId}`;

/** A room identity (`u:<userId>`, `a:<agentId>`) as who it is; null for anything else. */
export function identityOf(identity: string): { kind: "person" | "agent"; id: string } | null {
  const m = /^([ua]):(.+)$/.exec(identity);
  if (!m?.[2]) return null;
  return { kind: m[1] === "u" ? "person" : "agent", id: m[2] };
}

export type IdlePhase = "awake" | "prompt" | "leave";

/** How this phone's call ended. `moved`: the person joined from another device, which took the seat. */
export type CallEnd = "left" | "idle" | "ended" | "failed" | "moved" | "removed";

/** Whether ending tells the server: not when it ended the call, nor when the person's other device has the seat now. */
export const endTellsServer = (end: CallEnd) => end !== "ended" && end !== "moved" && end !== "removed";

/**
 * Where a quiet call stands for this device. Only a lone person (any number of agents) is asked: two or more people stay
 * connected in silence.
 */
export function idlePhase(people: number, lastActiveAt: number, now: number): IdlePhase {
  if (people !== 1) return "awake";
  const quiet = now - lastActiveAt;
  if (quiet >= IDLE_LEAVE_MS) return "leave";
  return quiet >= IDLE_PROMPT_MS ? "prompt" : "awake";
}

/** Whether this device's speech or tap is worth telling the server now (at most once per 30 s). */
export const activityDue = (lastPostedAt: number | null, now: number) =>
  lastPostedAt === null || now - lastPostedAt >= ACTIVITY_EVERY_MS;

/** Someone in the call's room, as the media server sees them now. */
export interface RoomMember {
  identity: string;
  speaking: boolean;
  mic: boolean;
  camera: boolean;
  /** An agent's slow state (`state`, `voice`), set by the voice service. */
  attributes: Readonly<Record<string, string>>;
}

export type TileChip = "thinking" | "working" | "joining" | "ringing" | "sharing";

export interface Tile {
  identity: string;
  kind: "person" | "agent";
  id: string;
  me: boolean;
  /** What the tile says under the name: an agent's state, someone still ringing or joining. */
  chip: TileChip | null;
  speaking: boolean;
  /** A person with their microphone off. */
  muted: boolean;
  camera: boolean;
  /** An agent whose voice time for the month is used up: it still listens and answers in the chat. */
  capped: boolean;
  /** A raised hand: when it went up (ms), null while down. */
  hand: number | null;
  /** An agent someone stopped from speaking: it still listens and answers in the chat. */
  quiet: boolean;
  /** An agent thinking or on a longer job from the call: its face wears its aura. */
  atWork: boolean;
  /** An agent showing its computer's screen in the call (a tap opens it). */
  screen: boolean;
}

/** What an agent's tile sky draws (`RippleSky`): rings while it speaks, motes while it thinks, the field alone joining. */
export function rippleModeOf(tile: Tile): RippleMode {
  if (tile.speaking) return "speaking";
  if (tile.chip === "thinking" || tile.chip === "working") return "thinking";
  return tile.chip === "joining" ? "quiet" : "listening";
}

/** Speaking shows as the ring and listening is the rest state: only what the face can't say gets a chip. */
function agentChip(p: CallParticipant | undefined, member: RoomMember | undefined): TileChip | null {
  if (!member || p?.state === "joining") return "joining";
  const state = activityOf(member.attributes.state);
  if (member.speaking || state === "speaking") return null;
  if (state === "thinking" || state === "working") return state;
  if (member.attributes.screen === "on") return "sharing";
  return null;
}

/**
 * The call's tiles: the server's roster (who rings, who joins, an agent's voice) met with the room's (who is connected,
 * speaking, on camera). Everyone in the room shows, and so do agents still joining and people still ringing; who left,
 * declined or missed it does not. In the server's order, so tiles keep their places as states change.
 */
export function tilesOf(call: CallView | undefined, room: readonly RoomMember[], meId: string): Tile[] {
  const byIdentity = new Map(room.map((m) => [m.identity, m]));
  const seen = new Set<string>();
  const tiles: Tile[] = [];
  const add = (kind: "person" | "agent", id: string, p: CallParticipant | undefined) => {
    const identity = kind === "agent" ? agentIdentity(id) : personIdentity(id);
    if (seen.has(identity)) return;
    const member = byIdentity.get(identity);
    const me = kind === "person" && id === meId;
    if (kind === "person" && !member && !me && p?.state !== "ringing") return;
    seen.add(identity);
    const voice = member?.attributes.voice ?? p?.voice ?? null;
    tiles.push({
      identity,
      kind,
      id,
      me,
      chip: kind === "agent" ? agentChip(p, member) : p?.state === "ringing" && !member && !me ? "ringing" : null,
      speaking: Boolean(member?.speaking),
      muted: kind === "person" && Boolean(member) && !member?.mic,
      camera: kind === "person" && Boolean(member?.camera),
      capped: kind === "agent" && voice === "capped",
      hand: handOf(member?.attributes.hand),
      quiet: kind === "agent" && quietOf(member?.attributes.quiet),
      atWork: kind === "agent" && Boolean(member) && isAtWork(activityOf(member?.attributes.state)),
      screen: kind === "agent" && member?.attributes.screen === "on",
    });
  };
  for (const p of call?.participants ?? []) {
    const shown = p.state === "in" || p.state === "joining" || (p.kind === "person" && p.state === "ringing");
    if (shown) add(p.kind, p.id, p);
  }
  for (const m of room) {
    const who = identityOf(m.identity);
    if (who) add(who.kind, who.id, undefined);
  }
  return tiles;
}

/**
 * Whether a client's `calls` are the phone's own shape (the picture worlds' fakes): the shared client's name some
 * routes differently (`inviteAgent`, `voicePreviewUrl`) and have no `setAgentVoice`, so they never stand in.
 */
export const phoneCallsShape = (calls: unknown): boolean =>
  typeof (calls as { addAgent?: unknown } | null | undefined)?.addAgent === "function";

export type TileAction = "hand" | "quiet" | "mute" | "silence" | "profile" | "remove";

/**
 * What a tile's long press offers, as the web's ⋯ (in its order): my own hand on mine; an agent I may talk to stopped
 * from speaking (or let speak), muted for me, its profile and out of the call; a person muted for me, and for owners
 * and admins their microphone off for everyone (while it is on) and out of the call (the phone has no person's
 * profile to open).
 */
export function tileActions(
  tile: Pick<Tile, "kind" | "me" | "muted">,
  may: { talk: boolean; manage: boolean },
): TileAction[] {
  if (tile.me) return ["hand"];
  if (tile.kind === "agent") return may.talk ? ["quiet", "silence", "profile", "remove"] : ["silence", "profile"];
  if (!may.manage) return ["silence"];
  return tile.muted ? ["silence", "remove"] : ["mute", "silence", "remove"];
}

/** People connected to the room (agents never count toward "alone"). */
export const peopleIn = (room: readonly RoomMember[]) => room.filter((m) => m.identity.startsWith("u:")).length;

/** A phone's stage shows this many tiles at most: past it, the last place is a "+N" tile that opens who is in it. */
export const STAGE_CAP = 6;

/** The tiles a phone's stage shows: every one up to the cap; past it raised hands first, then whoever speaks. */
export function stageTiles(tiles: readonly Tile[]): { shown: Tile[]; more: Tile[] } {
  if (tiles.length <= STAGE_CAP) return { shown: [...tiles], more: [] };
  const rest = tiles.filter((x) => x.hand === null);
  return capTiles(
    [...raisedHands(tiles), ...rest.filter((x) => x.speaking), ...rest.filter((x) => !x.speaking)],
    STAGE_CAP,
  );
}

/** This call rings on this device: it is live and the server still has this person ringing. */
export function ringsHere(call: CallView | undefined, meId: string): boolean {
  if (call?.state !== "live") return false;
  return call.participants.some((p) => p.kind === "person" && p.id === meId && p.state === "ringing");
}

/** In the call, or handed a join and on the way in (a caller is joining until their media arrives). */
export const inCall = (p: Pick<CallParticipant, "state">) => p.state === "in" || p.state === "joining";

/** Who calls: the first one in the call who isn't this person (a person or an agent). */
export function callerOf(call: CallView | undefined, meId: string): CallParticipant | null {
  return call?.participants.find((p) => inCall(p) && !(p.kind === "person" && p.id === meId)) ?? null;
}

/** A mark on a face in the call strip: what that device told the server, so people not in the call see it too. */
export type StripMark = RosterMark | RosterVoiceMark;

/** Who is in a live call, each with their marks: the phone's twin of the web sidebar's roster under a voice channel. */
export const stripFaces = (call: CallView) =>
  call.participants.filter(inCall).map((p) => {
    const { marks, voice } = rosterMarks(p);
    return { kind: p.kind, id: p.id, marks: voice ? [...marks, voice] : marks };
  });

/** The live call in a conversation, if any. */
export const liveCallIn = (calls: readonly CallView[] | undefined, channelId: string) =>
  calls?.find((c) => c.channelId === channelId && c.state === "live") ?? null;

/**
 * A ring or its end on the person's own events (`call.ringing`, `call.ring_ended`): the call and where it is. Read from
 * untrusted data, so anything else is null.
 */
export function ringEventOf(
  event: unknown,
): { type: "ringing" | "ended"; callId: string; channelId: string | null } | null {
  if (!event || typeof event !== "object") return null;
  const e = event as Record<string, unknown>;
  const type = e.type === "call.ringing" ? "ringing" : e.type === "call.ring_ended" ? "ended" : null;
  if (!type) return null;
  const call = e.call && typeof e.call === "object" ? (e.call as Record<string, unknown>) : null;
  const callId = typeof e.callId === "string" ? e.callId : typeof call?.id === "string" ? call.id : null;
  if (!callId) return null;
  const channelId =
    typeof e.channelId === "string" ? e.channelId : typeof call?.channelId === "string" ? call.channelId : null;
  return { type, callId, channelId };
}

/** The first day of the next month (UTC), when a workspace's voice time comes back. */
export function voiceBackOn(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/**
 * The voices as the picker names them: their word, and a number when two share one ("Warm", "Warm 2"), in the
 * service's order.
 */
export function voiceLabels(voices: readonly VoiceOption[]): { id: string; word: string; nth: number | null }[] {
  const counts = new Map<string, number>();
  return voices.map((v) => {
    const n = (counts.get(v.word) ?? 0) + 1;
    counts.set(v.word, n);
    return { id: v.id, word: v.word, nth: n > 1 ? n : null };
  });
}

export const VOICE_WORDS = [
  "clear",
  "warm",
  "bright",
  "soft",
  "steady",
  "calm",
  "crisp",
  "deep",
  "light",
  "lively",
  "gentle",
  "bold",
] as const;
export type VoiceWord = (typeof VOICE_WORDS)[number];
export const isVoiceWord = (word: string): word is VoiceWord => (VOICE_WORDS as readonly string[]).includes(word);

/** The preview's language: the person's, among the three the voices speak, else English. */
export function previewLang(locale: string): "en" | "pt" | "es" {
  const base = locale.toLowerCase().slice(0, 2);
  return base === "pt" || base === "es" ? base : "en";
}

/** Where an agent looks on this phone: at the viewer ("you"), at someone else's tile ("aside"), or nowhere special. */
export function gazeOf(to: string | null, viewer: string, self: string): "you" | "aside" | undefined {
  if (!to || to === self) return undefined;
  return to === viewer ? "you" : "aside";
}

/** A face event read from a data packet's bytes as text; null for anything else. */
export function faceEventOf(text: string): FaceEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const e = v as Record<string, unknown>;
  if (e.k === "gaze" && (e.to === null || typeof e.to === "string")) return { k: "gaze", to: e.to };
  if (e.k === "nod" && typeof e.amp === "number") return { k: "nod", amp: e.amp };
  if (e.k === "speak" && (e.p === "pre" || e.p === "start" || e.p === "end")) return { k: "speak", p: e.p };
  if (e.k === "expr" && e.e === "happy" && typeof e.ms === "number") return { k: "expr", e: "happy", ms: e.ms };
  return null;
}

/** A caption read from a data packet's bytes as text; null for anything else. */
export function captionOf(text: string): Caption | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  if (typeof c.id !== "string" || typeof c.speaker !== "string" || typeof c.text !== "string") return null;
  return {
    id: c.id,
    speaker: c.speaker,
    text: c.text.slice(0, 500),
    final: c.final === true,
    lang: typeof c.lang === "string" ? c.lang : null,
  };
}

export interface CaptionLine extends Caption {
  at: number;
}

/** The captions after `caption` arrives: a line replaced by its own id, the newest `CAPTION_LINES` kept. */
export function captionsAfter(lines: readonly CaptionLine[], caption: Caption, now: number): CaptionLine[] {
  const next = lines.filter((l) => l.id !== caption.id);
  if (caption.text.trim()) next.push({ ...caption, at: now });
  return next.slice(-CAPTION_LINES);
}

/** A call's running time as a clock: "4:07", "1:02:09". */
export const callClock = (ms: number) => videoClock(ms / 1000);

/** A dropped call's look on its tiles: the loader while it reconnects, a mark once it gave up, nothing otherwise. */
export const callDropOf = (status: string): "trying" | "lost" | undefined =>
  status === "reconnecting" ? "trying" : status === "lost" ? "lost" : undefined;

/**
 * What the line over the tabs and the stage's title say instead of the clock: a dropped call never reads as one going
 * on as usual. The words' key, or null for the clock.
 */
export const callDropWords = (status: string): "call.drop.title" | "call.drop.lost" | null =>
  status === "reconnecting" ? "call.drop.title" : status === "lost" ? "call.drop.lost" : null;

/** Minutes a call lasted, at least one. */
export const callMinutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));

const str = (v: unknown, max = 4000): string | null => (typeof v === "string" ? v.slice(0, max) : null);
const owner = (v: unknown): RecapOwner | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  return (o.kind === "person" || o.kind === "agent") && typeof o.id === "string" ? { kind: o.kind, id: o.id } : null;
};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** `meta.callRecap` of a message, checked; null when it has none or it isn't one. */
export function callRecapOf(meta: unknown): CallRecapCard | null {
  if (!meta || typeof meta !== "object") return null;
  const r = (meta as Record<string, unknown>).callRecap;
  if (!r || typeof r !== "object") return null;
  const c = r as Record<string, unknown>;
  const callId = str(c.callId, 100);
  if (c.v !== 1 || !callId) return null;
  return {
    v: 1,
    callId,
    title: str(c.title, 200) ?? "",
    startedAt: str(c.startedAt, 40) ?? "",
    endedAt: str(c.endedAt, 40) ?? "",
    durationMs: typeof c.durationMs === "number" ? c.durationMs : 0,
    participants: list(c.participants).flatMap((p) => {
      const o = owner(p);
      const name = p && typeof p === "object" ? str((p as Record<string, unknown>).name, 200) : null;
      return o ? [{ ...o, name: name ?? "" }] : [];
    }),
    actionItems: list(c.actionItems).flatMap((a) => {
      if (!a || typeof a !== "object") return [];
      const o = a as Record<string, unknown>;
      const id = str(o.id, 100);
      const text = str(o.text);
      if (!id || !text) return [];
      return [
        {
          id,
          text,
          owner: owner(o.owner),
          due: str(o.due, 40),
          taskNumber: typeof o.taskNumber === "number" ? o.taskNumber : null,
        },
      ];
    }),
    decisions: list(c.decisions).flatMap((d) => (typeof d === "string" && d ? [d] : [])),
    sections: list(c.sections).flatMap((s) => {
      if (!s || typeof s !== "object") return [];
      const o = s as Record<string, unknown>;
      const text = str(o.text);
      return text ? [{ title: str(o.title, 200) ?? "", text, atMs: typeof o.atMs === "number" ? o.atMs : null }] : [];
    }),
    words: typeof c.words === "number" ? c.words : 0,
    state: c.state === "writing" || c.state === "tasks_made" || c.state === "failed" ? c.state : "posted",
  };
}

/** "Make tasks" shows while the recap's items have none yet, and only when it has items. */
export const mayMakeTasks = (card: CallRecapCard) => card.state === "posted" && card.actionItems.length > 0;

/** The transcript's lines merged by speaker: one speaker's consecutive pieces read as one paragraph. */
export function transcriptParagraphs(items: readonly TranscriptItem[]): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  for (const it of [...items].sort((a, b) => a.startMs - b.startMs)) {
    const last = out.at(-1);
    if (last && last.speaker === it.speaker && it.startMs - last.endMs < 4000)
      out[out.length - 1] = { ...last, endMs: it.endMs, text: `${last.text} ${it.text}` };
    else out.push({ ...it });
  }
  return out;
}

/** A conversation offers a call: calls are on for the workspace, and it is a DM or a voice channel (never a thread). */
export const offersCall = (o: { available: boolean; thread: boolean; dm: boolean; voice: boolean }) =>
  o.available && !o.thread && (o.dm || o.voice);

/** A ringing call's notification answered from its Answer button: the call's screen answers it as it opens. */
export function answerHref(href: string | null, kind: string | undefined, action: string): string | null {
  return href && kind === "call_incoming" && action === "answer" ? `${href}?answer=1` : href;
}
