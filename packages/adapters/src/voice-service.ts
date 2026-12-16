/**
 * The voice service for calls (ADR 0298): a separate server that hosts the calls' media, gives agents a voice and
 * hears what is said. Core talks to it over HTTP with `VOICE_SERVICE_URL` + `VOICE_SERVICE_TOKEN`, and holds none of
 * its media secrets: it asks for a room per call and a join token per person.
 */

import { withoutTrailingSlashes } from "./product-analytics";

export type VoiceServiceConfig = { calls: "off" | "on"; orgs: "all" | string[] };

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

/**
 * What an app needs to join a call, by the media the voice service hosts it on. `room`: a media room it connects to
 * with `url` and `token`. `sfu`: a forwarding media server reached with standard WebRTC, offers and answers going
 * through `POST /calls/{callId}/media`. `expiresAt` is ISO time.
 */
export type CallJoin =
  | { kind: "room"; url: string; token: string; expiresAt: string }
  | { kind: "sfu"; iceServers: IceServer[]; expiresAt: string };

export type TrackName = "mic" | "camera" | "screen";
/** A camera's simulcast layer: full, half and quarter size. */
export type Layer = "f" | "h" | "q";
export type Sdp = { type: "offer" | "answer"; sdp: string };

/** A published track as every device in the call sees it; `gen` changes each time it is published again. */
export type CallTrack = { identity: string; name: TrackName; gen: number; muted: boolean; layers: Layer[] };
/** Who has media open in the call and what they publish; a device keeps the list with the highest `version`. */
export type CallMediaList = { version: number; members: string[]; tracks: CallTrack[] };

/** One step of a device's media session (`sfu` joins). Each device runs them one at a time. */
export type MediaRequest =
  | {
      op: "open";
      /** The session this device is rebuilding: if another device of the person took the seat, `media_replaced`. */
      sessionId?: string;
      offer?: Sdp;
      tracks?: { mid: string; name: TrackName; layers?: Layer[] }[];
    }
  | { op: "publish"; sessionId: string; offer: Sdp; tracks: { mid: string; name: TrackName; layers?: Layer[] }[] }
  | { op: "unpublish"; sessionId: string; offer: Sdp; mids: string[] }
  | { op: "subscribe"; sessionId: string; tracks: { identity: string; name: TrackName; layer?: Layer }[] }
  | { op: "answer"; sessionId: string; answer: Sdp }
  | { op: "unsubscribe"; sessionId: string; mids: string[] }
  | { op: "layer"; sessionId: string; mid: string; layer: Layer }
  | { op: "state"; sessionId: string; mic: boolean; camera: boolean; screen: boolean }
  | { op: "close"; sessionId?: string };

export type MediaResponse =
  | ({ op: "open"; sessionId: string; answer: Sdp | null } & CallMediaList)
  | { op: "publish"; answer: Sdp }
  | { op: "unpublish"; answer: Sdp }
  | {
      op: "subscribe";
      offer: Sdp | null;
      tracks: { identity: string; name: TrackName; mid: string | null; error?: string }[];
    }
  | ({ op: "state" } & CallMediaList)
  | { op: "answer" }
  | { op: "unsubscribe" }
  | { op: "layer" }
  | { op: "close" };

export type MediaInput = {
  identity: string;
  name: string;
  publish: { audio: boolean; video: boolean; screen: boolean };
  request: MediaRequest;
};

/** Steps whose lost answer can't be asked again: the media server may have taken the first one. */
const NO_RETRY: ReadonlySet<MediaRequest["op"]> = new Set(["open", "publish", "unpublish", "subscribe", "answer"]);

export type CallLook = "calm" | "natural" | "expressive";

export type VoiceAgentJoin = {
  agentId: string;
  name: string;
  role: string;
  /** Null: the service picks one, not in `takenVoiceIds`, and answers it. */
  voiceId: string | null;
  /** Who picked `voiceId`: an `auto` one may be picked again once to match `voiceHint`, a `chosen` one never. */
  voiceSource: "auto" | "chosen";
  /** How the name reads, as the apps' grammar reads it ("she" for Ada): the service picks a voice that matches. */
  voiceHint: "feminine" | "masculine";
  takenVoiceIds: string[];
  look: CallLook;
  locale: string;
};

/** `joining`: no slot free yet, the agent joins on its own when one frees. `capped`: no voice left this month. */
export type VoiceAgentAnswer = { state: "joined" | "joining"; voice: "on" | "capped"; voiceId: string };

/** `also`: other voice ids that sound as this one does for the workspace, listed under it. */
export type VoiceWord = { id: string; word: string; also?: string[] };

export class VoiceServiceError extends Error {
  constructor(
    message: string,
    /** The service's HTTP status; 0 when it couldn't be reached. */
    readonly status: number,
    /** The service's own word for a refusal (`{"error": code}`), when it gave one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = "VoiceServiceError";
  }
}

export interface VoiceService {
  health(): Promise<{ ok: boolean; version: string }>;
  config(): Promise<VoiceServiceConfig>;
  /** Opens the call's room; calling it again for the same call is a no-op. */
  createCall(input: { callId: string; orgId: string; kind: "dm" | "channel"; title: string }): Promise<void>;
  token(
    orgId: string,
    callId: string,
    input: {
      identity: string;
      name: string;
      kind: "person";
      publish: { audio: boolean; video: boolean; screen: boolean };
    },
  ): Promise<CallJoin>;
  /** A step of a person's media session in an `sfu` call, already checked by core (they are in the call). */
  media(orgId: string, callId: string, input: MediaInput): Promise<MediaResponse>;
  addAgent(orgId: string, callId: string, input: VoiceAgentJoin): Promise<VoiceAgentAnswer>;
  removeAgent(orgId: string, callId: string, agentId: string): Promise<void>;
  /** Speaks a finished run's reply in the call when the room goes quiet. */
  say(orgId: string, callId: string, agentId: string, text: string): Promise<void>;
  /**
   * Whether the service still holds the call's room (`GET /v1/calls/{callId}`). Anything but a clear 404 counts as
   * yes: a call is never ended on a doubt.
   */
  hasCall(orgId: string, callId: string): Promise<boolean>;
  /** Ends the call for everyone. `gone`: the service had no such room. */
  endCall(orgId: string, callId: string): Promise<"ended" | "gone">;
  /** The voices a workspace's agents can have: the service may give each workspace its own engine and list. */
  voices(orgId: string): Promise<VoiceWord[]>;
  /** A short sample of a voice as that workspace's agents would sound (`audio/mpeg`); null when there is no such voice. */
  preview(orgId: string, voiceId: string, lang: string): Promise<{ body: ArrayBuffer; contentType: string } | null>;
}

const TIMEOUT_MS = 5000;

export function createVoiceService(options: {
  url?: string;
  token?: string;
  fetch?: typeof fetch;
}): VoiceService | null {
  if (!options.url || !options.token) return null;
  const base = withoutTrailingSlashes(options.url);
  const token = options.token;
  const http = options.fetch ?? fetch;

  async function send(method: string, path: string, init: { orgId?: string; body?: unknown; retry?: boolean } = {}) {
    const retry = init.retry ?? true;
    const headers: Record<string, string> = { authorization: `Bearer ${token}` };
    if (init.orgId) headers["x-agentes-org"] = init.orgId;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await http(`${base}${path}`, {
          method,
          headers,
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        if (attempt === 0 && retry) {
          await jitter();
          continue;
        }
        throw new VoiceServiceError(`voice service unreachable: ${(err as Error).message}`, 0);
      }
      if (res.status >= 500 && attempt === 0 && retry) {
        await jitter();
        continue;
      }
      return res;
    }
  }

  async function json<T>(
    method: string,
    path: string,
    init: { orgId?: string; body?: unknown; retry?: boolean } = {},
  ): Promise<T> {
    const res = await send(method, path, init);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      const code = typeof body?.error === "string" ? body.error : undefined;
      throw new VoiceServiceError(`voice service ${method} ${path}: ${res.status}`, res.status, code);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  const call = (callId: string) => `/v1/calls/${encodeURIComponent(callId)}`;

  return {
    health: () => json("GET", "/v1/health"),
    config: () => json("GET", "/v1/config"),
    async createCall(input) {
      await json("POST", "/v1/calls", { orgId: input.orgId, body: input });
    },
    async token(orgId, callId, input) {
      return asJoin(await json<Record<string, unknown>>("POST", `${call(callId)}/tokens`, { orgId, body: input }));
    },
    media: (orgId, callId, input) =>
      json("POST", `${call(callId)}/media`, { orgId, body: input, retry: !NO_RETRY.has(input.request.op) }),
    addAgent: (orgId, callId, input) => json("POST", `${call(callId)}/agents`, { orgId, body: input }),
    async removeAgent(orgId, callId, agentId) {
      const res = await send("DELETE", `${call(callId)}/agents/${encodeURIComponent(agentId)}`, { orgId });
      if (!res.ok && res.status !== 404)
        throw new VoiceServiceError(`voice service remove agent: ${res.status}`, res.status);
    },
    async say(orgId, callId, agentId, text) {
      await json("POST", `${call(callId)}/agents/${encodeURIComponent(agentId)}/say`, { orgId, body: { text } });
    },
    async hasCall(orgId, callId) {
      return (await send("GET", call(callId), { orgId })).status !== 404;
    },
    async endCall(orgId, callId) {
      const res = await send("DELETE", call(callId), { orgId });
      if (res.status === 404) return "gone";
      if (!res.ok) throw new VoiceServiceError(`voice service end call: ${res.status}`, res.status);
      return "ended";
    },
    voices: (orgId) => json("GET", "/v1/voices", { orgId }),
    async preview(orgId, voiceId, lang) {
      const res = await send(
        "GET",
        `/v1/voices/${encodeURIComponent(voiceId)}/preview?lang=${encodeURIComponent(lang)}`,
        { orgId },
      );
      if (res.status === 404) return null;
      if (!res.ok) throw new VoiceServiceError(`voice service preview: ${res.status}`, res.status);
      return { body: await res.arrayBuffer(), contentType: res.headers.get("content-type") ?? "audio/mpeg" };
    },
  };
}

/** The service's join as core hands it on: anything but an `sfu` join is a media room's (older services send no `kind`). */
function asJoin(raw: Record<string, unknown>): CallJoin {
  const expiresAt = String(raw.expiresAt ?? "");
  if (raw.kind === "sfu") return { kind: "sfu", iceServers: (raw.iceServers ?? []) as IceServer[], expiresAt };
  return { kind: "room", url: String(raw.url ?? ""), token: String(raw.token ?? ""), expiresAt };
}

function jitter() {
  return new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 300));
}

export type FakeVoiceService = VoiceService & {
  /** Change what `config()` answers. */
  setConfig(config: VoiceServiceConfig): void;
  /** The answer `addAgent` gives from now on (the voice id stays the one asked for, or the first free word). */
  setAgentAnswer(answer: Partial<Omit<VoiceAgentAnswer, "voiceId">>): void;
  rooms: Set<string>;
  agentsIn: Map<string, Set<string>>;
  said: { callId: string; agentId: string; text: string }[];
  tokens: { callId: string; identity: string }[];
  /** What `token` answers: a media room's join (the default) or an `sfu` one. */
  joinKind: CallJoin["kind"];
  /** Every media step asked for, in order. */
  mediaSteps: { callId: string; identity: string; op: MediaRequest["op"] }[];
  /** Each call's media list as the fake keeps it. */
  mediaLists: Map<string, CallMediaList>;
};

type FakeMediaRoom = {
  list: CallMediaList;
  sessions: Map<string, string>;
  mids: Map<string, TrackName>;
  /** Sessions another device of the same person took over. */
  replaced: Set<string>;
};

const FAKE_ANSWER: Sdp = { type: "answer", sdp: "v=0 fake answer" };
const FAKE_OFFER: Sdp = { type: "offer", sdp: "v=0 fake offer" };

/** The fake's media server: sessions per identity, the track list, canned SDP; an unknown session is a 404. */
function fakeMedia(room: FakeMediaRoom, input: MediaInput): MediaResponse {
  const { identity, request: req } = input;
  const { list } = room;
  const snapshot = () => ({
    version: list.version,
    members: [...list.members],
    tracks: list.tracks.map((t) => ({ ...t })),
  });
  const changed = () => {
    list.version++;
    list.members = [...new Set(room.sessions.values())];
  };
  const publish = (tracks: { mid: string; name: TrackName; layers?: Layer[] }[]) => {
    for (const t of tracks) {
      room.mids.set(t.mid, t.name);
      list.tracks = list.tracks.filter((x) => !(x.identity === identity && x.name === t.name));
      list.tracks.push({ identity, name: t.name, gen: list.version + 1, muted: false, layers: t.layers ?? [] });
    }
  };
  const drop = (sessionIds: string[]) => {
    for (const sid of sessionIds) room.sessions.delete(sid);
    if (![...room.sessions.values()].includes(identity))
      list.tracks = list.tracks.filter((t) => t.identity !== identity);
  };
  const mine = [...room.sessions].filter(([, who]) => who === identity).map(([sid]) => sid);
  const replaced = () => new VoiceServiceError("taken over by another device", 409, "media_replaced");
  if (req.op === "open") {
    if (req.sessionId && room.replaced.has(req.sessionId)) throw replaced();
    for (const sid of mine) if (sid !== req.sessionId) room.replaced.add(sid);
    drop(mine);
    const sessionId = `fake-session-${crypto.randomUUID()}`;
    room.sessions.set(sessionId, identity);
    publish(req.tracks ?? []);
    changed();
    return { op: "open", sessionId, answer: req.offer ? FAKE_ANSWER : null, ...snapshot() };
  }
  if (req.op === "close") {
    drop(req.sessionId ? mine.filter((sid) => sid === req.sessionId) : mine);
    changed();
    return { op: "close" };
  }
  if (!mine.includes(req.sessionId)) {
    if (room.replaced.has(req.sessionId)) throw replaced();
    throw new VoiceServiceError("no such media session", 404, "media_gone");
  }
  switch (req.op) {
    case "publish":
      publish(req.tracks);
      changed();
      return { op: "publish", answer: FAKE_ANSWER };
    case "unpublish": {
      const names = req.mids.flatMap((mid) => room.mids.get(mid) ?? []);
      list.tracks = list.tracks.filter((t) => !(t.identity === identity && names.includes(t.name)));
      changed();
      return { op: "unpublish", answer: FAKE_ANSWER };
    }
    case "subscribe": {
      const tracks = req.tracks.map((want, i) =>
        list.tracks.some((t) => t.identity === want.identity && t.name === want.name)
          ? { identity: want.identity, name: want.name, mid: String(100 + i) }
          : { identity: want.identity, name: want.name, mid: null, error: "not_found" },
      );
      return { op: "subscribe", offer: tracks.some((t) => t.mid) ? FAKE_OFFER : null, tracks };
    }
    case "state": {
      const on = { mic: req.mic, camera: req.camera, screen: req.screen };
      for (const t of list.tracks) if (t.identity === identity) t.muted = !on[t.name];
      changed();
      return { op: "state", ...snapshot() };
    }
    case "answer":
      return { op: "answer" };
    case "unsubscribe":
      return { op: "unsubscribe" };
    case "layer":
      return { op: "layer" };
  }
}

/** In memory, for tests and the picture builds: calls on for every workspace unless told otherwise. */
export function createFakeVoiceService(initial?: Partial<VoiceServiceConfig>): FakeVoiceService {
  let config: VoiceServiceConfig = { calls: "on", orgs: "all", ...initial };
  let answer: Omit<VoiceAgentAnswer, "voiceId"> = { state: "joined", voice: "on" };
  const words: VoiceWord[] = [
    { id: "v1", word: "clear" },
    { id: "v2", word: "warm" },
    { id: "v3", word: "bright" },
  ];
  const rooms = new Map<string, FakeMediaRoom>();
  const fake: FakeVoiceService = {
    rooms: new Set(),
    agentsIn: new Map(),
    said: [],
    tokens: [],
    joinKind: "room",
    mediaSteps: [],
    mediaLists: new Map(),
    setConfig: (next) => {
      config = next;
    },
    setAgentAnswer: (next) => {
      answer = { ...answer, ...next };
    },
    health: async () => ({ ok: true, version: "fake" }),
    config: async () => config,
    async createCall({ callId }) {
      fake.rooms.add(callId);
      if (!fake.agentsIn.has(callId)) fake.agentsIn.set(callId, new Set());
    },
    async token(_orgId, callId, input) {
      if (!fake.rooms.has(callId)) throw new VoiceServiceError("no such call", 404);
      fake.tokens.push({ callId, identity: input.identity });
      const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
      if (fake.joinKind === "sfu") {
        return { kind: "sfu", iceServers: [{ urls: "stun:stun.example.com:3478" }], expiresAt };
      }
      return {
        kind: "room",
        url: "wss://media.example.com",
        token: `fake-token-${callId}-${input.identity}`,
        expiresAt,
      };
    },
    async media(_orgId, callId, input) {
      if (!fake.rooms.has(callId)) throw new VoiceServiceError("no such call", 404);
      fake.mediaSteps.push({ callId, identity: input.identity, op: input.request.op });
      let room = rooms.get(callId);
      if (!room) {
        room = {
          list: { version: 0, members: [], tracks: [] },
          sessions: new Map(),
          mids: new Map(),
          replaced: new Set(),
        };
        rooms.set(callId, room);
        fake.mediaLists.set(callId, room.list);
      }
      return fakeMedia(room, input);
    },
    async addAgent(_orgId, callId, input) {
      if (!fake.rooms.has(callId)) throw new VoiceServiceError("no such call", 404);
      fake.agentsIn.get(callId)?.add(input.agentId);
      const voiceId = input.voiceId ?? words.find((w) => !input.takenVoiceIds.includes(w.id))?.id ?? "v1";
      return { ...answer, voiceId };
    },
    async removeAgent(_orgId, callId, agentId) {
      fake.agentsIn.get(callId)?.delete(agentId);
    },
    async say(_orgId, callId, agentId, text) {
      fake.said.push({ callId, agentId, text });
    },
    hasCall: async (_orgId, callId) => fake.rooms.has(callId),
    async endCall(_orgId, callId) {
      const had = fake.rooms.delete(callId);
      fake.agentsIn.delete(callId);
      rooms.delete(callId);
      fake.mediaLists.delete(callId);
      return had ? "ended" : "gone";
    },
    voices: async () => words,
    preview: async (_orgId, voiceId) =>
      words.some((w) => w.id === voiceId)
        ? { body: new Uint8Array([0xff, 0xfb]).buffer, contentType: "audio/mpeg" }
        : null,
  };
  return fake;
}
