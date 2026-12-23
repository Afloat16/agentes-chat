import { describe, expect, mock, test } from "bun:test";
import { LINK_EVERY_MS } from "@agenteschat/client/lib/call-audio";
import type { RoomMember } from "../../src/features/calls/logic";
import type { SfuSession } from "../../src/features/calls/sfu";
import type { CallJoin, CallMediaList, MediaRequest } from "../../src/features/calls/types";

const audio: string[] = [];
/** How long the phone takes to start its audio session. */
let audioTakes = 0;
mock.module("../../src/features/calls/audio-route", () => ({
  startCallAudioSession: async () => {
    if (audioTakes) await Bun.sleep(audioTakes);
    audio.push("start");
  },
  stopCallAudioSession: async () => void audio.push("stop"),
  routeToSpeaker: async (on: boolean) => void audio.push(on ? "speaker" : "earpiece"),
}));

class FakeTrack {
  enabled = true;
  stopped = false;
  facing: unknown;
  constructor(
    readonly id: string,
    video?: unknown,
  ) {
    this.facing = (video as { facingMode?: unknown } | undefined)?.facingMode;
  }
  stop() {
    this.stopped = true;
  }
  async applyConstraints(c: { facingMode?: unknown }) {
    this.facing = c.facingMode;
  }
}
let stats: Record<string, unknown>[] = [];
/** Every camera track published, in order. */
const cameras: FakeTrack[] = [];
const peers: { iceServers: unknown }[] = [];
/** How far a new peer connection gets, and who hears it change. */
let reaches = "connected";
let onReach: (() => void)[] = [];
let streamCount = 0;
mock.module("@livekit/react-native-webrtc", () => ({
  registerGlobals: () => undefined,
  RTCPeerConnection: class {
    constructor(readonly config: { iceServers: unknown }) {
      peers.push(config);
    }
    get connectionState() {
      return reaches;
    }
    addEventListener = (_: string, heard: () => void) => {
      onReach.push(heard);
      queueMicrotask(heard);
    };
    getStats = async () => ({ forEach: (cb: (s: Record<string, unknown>) => void) => stats.forEach(cb) });
  },
  MediaStream: class {
    readonly n = ++streamCount;
    released = false;
    toURL() {
      return `stream-${this.n}`;
    }
    release() {
      this.released = true;
    }
  },
  mediaDevices: {
    getUserMedia: async (c: { audio?: boolean; video?: unknown }) => ({
      getAudioTracks: () => (c.audio ? [new FakeTrack("my-mic")] : []),
      getVideoTracks: () => (c.video ? [new FakeTrack("my-camera", c.video)] : []),
    }),
  },
}));

const { connectSfuRoom } = await import("../../src/features/calls/room-sfu");

type Listener = (e: unknown) => void;
/** One of the person's events: what a call reads of it. */
type Said = { type: string } & Record<string, unknown>;

function fakeEngine() {
  const calls: unknown[][] = [];
  const cbs = { track: [] as ((...a: never[]) => void)[], list: [] as Listener[], status: [] as Listener[] };
  let first: unknown;
  let micPending = false;
  const session: SfuSession = {
    sessionId: "s1",
    list: { version: 0, members: [], tracks: [] },
    get micPending() {
      return micPending;
    },
    publish: async (...a) => {
      calls.push(["publish", a[0], a[2]]);
      if (a[0] === "camera") cameras.push(a[1] as unknown as FakeTrack);
    },
    unpublish: async (name) => void calls.push(["unpublish", name]),
    setState: (s) => void calls.push(["state", s]),
    want: (...a) => void calls.push(["want", ...a]),
    resubscribe: (...a) => void calls.push(["resubscribe", ...a]),
    replace: async (...a) => void calls.push(["replace", a[0]]),
    apply: (l) => {
      for (const cb of cbs.list) cb(l);
    },
    onTrack: (cb) => {
      cbs.track.push(cb as never);
      return () => undefined;
    },
    onList: (cb) => {
      cbs.list.push(cb as Listener);
      return () => undefined;
    },
    onStatus: (cb) => {
      cbs.status.push(cb as Listener);
      return () => undefined;
    },
    close: async () => void calls.push(["close"]),
  };
  return {
    calls,
    first: () => first,
    pending: (p: boolean) => {
      micPending = p;
    },
    track: (identity: string, name: string, track: unknown) => {
      for (const cb of cbs.track) (cb as (a: string, b: string, c: unknown) => void)(identity, name, track);
    },
    status: (s: string) => {
      for (const cb of cbs.status) cb(s);
    },
    open: async (
      deps: { createPeer(i: unknown): unknown; iceServers: unknown; media(r: MediaRequest): Promise<unknown> },
      f: unknown,
    ) => {
      first = f;
      deps.createPeer(deps.iceServers);
      engineMedia = deps.media;
      engineDeps = deps as unknown as Record<string, unknown>;
      return session;
    },
  };
}
let engineMedia: (r: MediaRequest) => Promise<unknown> = async () => undefined;
let engineDeps: Record<string, unknown> = {};

function fakeRealtime() {
  const user: ((e: Said) => void)[] = [];
  const channel = new Map<string, Listener[]>();
  return {
    user: (e: Said) => {
      for (const l of user) l(e);
    },
    channel: (id: string, e: unknown) => {
      for (const l of channel.get(id) ?? []) l(e);
    },
    realtime: {
      onUserEvent: (l: (typeof user)[number]) => {
        user.push(l);
        return () => void user.splice(user.indexOf(l), 1);
      },
      subscribe: (id: string, l: Listener) => {
        channel.set(id, [...(channel.get(id) ?? []), l]);
        return () =>
          channel.set(
            id,
            (channel.get(id) ?? []).filter((x) => x !== l),
          );
      },
    },
  };
}

function handlers() {
  const out = {
    members: [] as RoomMember[],
    data: [] as string[][],
    status: [] as string[],
    spoke: 0,
    micOff: 0,
    link: [] as { poor: boolean; cameraStuck: boolean }[],
  };
  return {
    out,
    h: {
      onMembers: (m: RoomMember[]) => {
        out.members = m;
      },
      onLocalSpeech: () => {
        out.spoke += 1;
      },
      onData: (topic: string, from: string, text: string) => void out.data.push([topic, from, text]),
      onStatus: (s: string) => void out.status.push(s),
      onMicOff: () => {
        out.micOff += 1;
      },
      onLink: (l: { poor: boolean; cameraStuck: boolean }) => void out.link.push(l),
    },
  };
}

const join = { kind: "sfu" as const, iceServers: [{ urls: "stun:example.com" }], expiresAt: "2026-12-16T00:00:00Z" };

async function connect(
  o: {
    mic?: boolean;
    media?: (r: MediaRequest) => Promise<never>;
    refresh?: () => Promise<CallJoin>;
    signal?: AbortSignal;
    limitMs?: number;
    engine?: ReturnType<typeof fakeEngine>;
  } = {},
) {
  const engine = o.engine ?? fakeEngine();
  const rt = fakeRealtime();
  const { out, h } = handlers();
  const room = await connectSfuRoom(
    {
      join,
      callId: "call-1",
      channelId: "ch-1",
      me: "u:me",
      mic: o.mic ?? true,
      media: o.media ?? (async () => ({ op: "close" })),
      realtime: rt.realtime,
      ...(o.refresh ? { refresh: o.refresh } : {}),
      ...(o.signal ? { signal: o.signal } : {}),
      ...(o.limitMs ? { limitMs: o.limitMs } : {}),
      open: engine.open as never,
    },
    h,
  );
  return { engine, rt, out, room };
}

const list: CallMediaList = {
  version: 1,
  members: ["u:me", "u:ana", "a:ada"],
  tracks: [
    { identity: "u:ana", name: "mic", gen: 1, muted: false, layers: [] },
    { identity: "u:ana", name: "camera", gen: 1, muted: false, layers: ["h", "q"] },
    { identity: "a:ada", name: "mic", gen: 1, muted: false, layers: [] },
  ],
};

describe("the phone's call over our own media signaling", () => {
  test("joins with the join's ICE servers and the microphone, connected, its state sent", async () => {
    audio.length = 0;
    const { engine, out } = await connect();
    expect(audio).toEqual(["start"]);
    expect(peers.at(-1)).toEqual({ iceServers: join.iceServers });
    expect((engine.first() as { mic: FakeTrack }).mic.id).toBe("my-mic");
    expect(out.status).toEqual(["connected"]);
    expect(engine.calls).toContainEqual([
      "state",
      { mic: true, camera: false, screen: false, hand: null, weak: false },
    ]);
    expect(out.members.map((m) => m.identity)).toEqual(["u:me"]);
  });

  test("connected is said once the media connects, not when the server answers", async () => {
    reaches = "connecting";
    onReach = [];
    let joined = false;
    const joining = connect().then((c) => {
      joined = true;
      return c;
    });
    await Bun.sleep(20);
    expect(joined).toBe(false);
    reaches = "connected";
    for (const heard of onReach) heard();
    expect((await joining).out.status).toEqual(["connected"]);
  });

  test("a join whose media never connects fails at its limit: the seat, the microphone and the session given back", async () => {
    audio.length = 0;
    reaches = "connecting";
    const engine = fakeEngine();
    await expect(connect({ engine, limitMs: 20 })).rejects.toThrow("in time");
    reaches = "connected";
    expect(engine.calls.at(-1)).toEqual(["close"]);
    expect((engine.first() as { mic: FakeTrack }).mic.stopped).toBe(true);
    expect(audio).toEqual(["start", "stop"]);
  });

  test("left while the server still hasn't answered: the microphone closes at once, a late seat is given back", async () => {
    const engine = fakeEngine();
    const open = engine.open;
    let answer: () => void = () => undefined;
    engine.open = async (deps, f) => {
      const session = await open(deps, f);
      await new Promise<void>((r) => {
        answer = r;
      });
      return session;
    };
    const left = new AbortController();
    const joining = connect({ engine, signal: left.signal });
    await Bun.sleep(5);
    left.abort();
    await expect(joining).rejects.toThrow("Left");
    expect((engine.first() as { mic: FakeTrack }).mic.stopped).toBe(true);
    expect(engine.calls).toEqual([]);
    answer();
    await Bun.sleep(5);
    expect(engine.calls).toEqual([["close"]]);
  });

  test("left while the audio session is still starting: it stops after, never left on", async () => {
    audio.length = 0;
    audioTakes = 10;
    const left = new AbortController();
    const engine = fakeEngine();
    const joining = connect({ engine, signal: left.signal });
    left.abort();
    await expect(joining).rejects.toThrow("Left");
    audioTakes = 0;
    expect(audio).toEqual(["start", "stop"]);
    await Bun.sleep(5);
    expect(engine.first()).toBeUndefined();
  });

  test("listen-only without the microphone", async () => {
    const { engine, room } = await connect({ mic: false });
    expect((engine.first() as { mic: unknown }).mic).toBeNull();
    await room.setMic(true);
    expect(engine.calls.filter((c) => c[0] === "state")).toHaveLength(1);
  });

  test("the call's media list and room events arrive on the person's events, for this call only", async () => {
    const { rt, out } = await connect();
    rt.user({ type: "call.media", callId: "call-1", list });
    rt.user({ type: "call.media", callId: "call-2", list: { ...list, members: ["u:x"] } });
    expect(out.members.map((m) => m.identity)).toEqual(["u:me", "u:ana", "a:ada"]);
    rt.user({
      type: "call.room",
      callId: "call-1",
      events: [
        { from: "a:ada", kind: "activity", activity: "thinking" },
        { from: "a:ada", kind: "face", face: { k: "gaze", to: "u:me" } },
        { from: "a:ada", kind: "caption", caption: { id: "1", speaker: "a:ada", text: "Hi", final: true, lang: null } },
      ],
    });
    expect(out.members.find((m) => m.identity === "a:ada")?.attributes).toEqual({ state: "thinking" });
    expect(out.data.map((d) => d[0])).toEqual(["face", "captions"]);
  });

  test("muting keeps the track sending silence and tells the others", async () => {
    const { engine, out, room } = await connect();
    const mic = (engine.first() as { mic: FakeTrack }).mic;
    await room.setMic(false);
    expect(mic.enabled).toBe(false);
    expect(mic.stopped).toBe(false);
    expect(engine.calls.at(-1)).toEqual([
      "state",
      { mic: false, camera: false, screen: false, hand: null, weak: false },
    ]);
    expect(out.members[0]?.mic).toBe(false);
  });

  test("an owner or admin muting me for everyone turns my microphone off on this phone, once", async () => {
    const { engine, rt, out } = await connect();
    const mine = (muted: boolean, version: number): CallMediaList => ({
      ...list,
      version,
      tracks: [...list.tracks, { identity: "u:me", name: "mic", gen: 1, muted, layers: [] }],
    });
    rt.user({ type: "call.media", callId: "call-1", list: mine(false, 2) });
    expect(out.micOff).toBe(0);
    rt.user({ type: "call.media", callId: "call-1", list: mine(true, 3) });
    expect(out.micOff).toBe(1);
    expect((engine.first() as { mic: FakeTrack }).mic.enabled).toBe(false);
    expect(engine.calls.at(-1)).toEqual([
      "state",
      { mic: false, camera: false, screen: false, hand: null, weak: false },
    ]);
    expect(out.members.find((m) => m.identity === "u:me")?.mic).toBe(false);
    rt.user({ type: "call.media", callId: "call-1", list: mine(true, 4) });
    expect(out.micOff).toBe(1);
  });

  test("a list muting me while a state of mine is on its way is my own mute's answer, not an owner's mute", async () => {
    const { engine, rt, out } = await connect();
    const mine = (muted: boolean, version: number): CallMediaList => ({
      ...list,
      version,
      tracks: [...list.tracks, { identity: "u:me", name: "mic", gen: 1, muted, layers: [] }],
    });
    rt.user({ type: "call.media", callId: "call-1", list: mine(false, 2) });
    engine.pending(true);
    rt.user({ type: "call.media", callId: "call-1", list: mine(true, 3) });
    expect(out.micOff).toBe(0);
    expect((engine.first() as { mic: FakeTrack }).mic.enabled).toBe(true);
  });

  test("my raised hand goes out with my state and shows on my tile; lowered the same way", async () => {
    const { engine, out, room } = await connect();
    await room.setHand(true);
    const up = engine.calls.at(-1) as [string, { hand: number | null }];
    expect(up[0]).toBe("state");
    expect(typeof up[1].hand).toBe("number");
    expect(out.members[0]?.marks.hand).toBe(up[1].hand);
    await room.setHand(false);
    expect(engine.calls.at(-1)).toEqual([
      "state",
      { mic: true, camera: false, screen: false, hand: null, weak: false },
    ]);
    expect(out.members[0]?.marks.hand).toBeNull();
  });

  test("turning an agent's camera off or on is a media step of its own", async () => {
    const asked: MediaRequest[] = [];
    const { room } = await connect({
      media: (async (r: MediaRequest) => {
        asked.push(r);
        return { op: r.op };
      }) as never,
    });
    await room.setAgentCamera("ada-id", false);
    expect(asked.at(-1)).toEqual({ op: "agent_camera", sessionId: "s1", agentId: "ada-id", on: false });
  });

  test("everyone's marks come with the call's media list", async () => {
    const { rt, out } = await connect();
    rt.user({
      type: "call.media",
      callId: "call-1",
      list: { ...list, marks: { "u:ana": { hand: 1_765_000_000_000 }, "a:ada": { quiet: true, screen: true } } },
    });
    const by = Object.fromEntries(out.members.map((m) => [m.identity, m.marks]));
    expect(by["u:ana"]).toMatchObject({ hand: 1_765_000_000_000 });
    expect(by["a:ada"]).toMatchObject({ quiet: true, screen: true, hand: null });
  });

  test("the camera publishes in two layers, and off it is unpublished and stopped", async () => {
    const { engine, room } = await connect();
    await room.setCamera(true);
    expect(engine.calls).toContainEqual([
      "publish",
      "camera",
      [
        { rid: "h", scaleResolutionDownBy: 2 },
        { rid: "q", scaleResolutionDownBy: 4 },
      ],
    ]);
    expect(engine.calls.at(-1)).toEqual(["state", { mic: true, camera: true, screen: false, hand: null, weak: false }]);
    expect(room.videoOf("u:me")).toEqual({ streamURL: expect.stringMatching(/^stream-/) });
    await room.setCamera(false);
    expect(engine.calls).toContainEqual(["unpublish", "camera"]);
    expect(room.videoOf("u:me")).toBeNull();
  });

  test("the camera switches to the back one at once, and turns on with it next time", async () => {
    const { room } = await connect();
    await room.setCamera(true);
    const first = cameras.at(-1);
    expect(first?.facing).toBe("user");
    await room.setFacing("environment");
    expect(first?.facing).toBe("environment");
    await room.setCamera(false);
    await room.setCamera(true);
    expect(cameras.at(-1)).not.toBe(first);
    expect(cameras.at(-1)?.facing).toBe("environment");
  });

  test("a tile subscribes to a camera at its size and lets it go; the stream stays one per track", async () => {
    const { engine, room } = await connect();
    const stop = room.watch("u:ana", 150);
    expect(engine.calls.at(-1)).toEqual(["want", "u:ana", "camera", "q"]);
    stop();
    expect(engine.calls.at(-1)).toEqual(["want", "u:ana", "camera", null]);
    room.watch("u:ana", 300);
    expect(engine.calls.at(-1)).toEqual(["want", "u:ana", "camera", "h"]);
    expect(room.videoOf("u:ana")).toBeNull();
    engine.track("u:ana", "camera", new FakeTrack("ana-cam"));
    const first = room.videoOf("u:ana");
    expect(first).not.toBeNull();
    expect(room.videoOf("u:ana")).toEqual(first as never);
  });

  test("two tiles of one camera: it plays at the larger, and stops only when the last one goes", async () => {
    const { engine, room } = await connect();
    const grid = room.watch("u:ana", 150);
    const full = room.watch("u:ana", 400);
    expect(engine.calls.at(-1)).toEqual(["want", "u:ana", "camera", "h"]);
    full();
    expect(engine.calls.at(-1)).toEqual(["want", "u:ana", "camera", "q"]);
    grid();
    expect(engine.calls.at(-1)).toEqual(["want", "u:ana", "camera", null]);
  });

  test("the engine knows me, the join's expiry, and asks the call's token route for fresh ICE servers", async () => {
    const fresh = {
      kind: "sfu" as const,
      iceServers: [{ urls: "turn:fresh.example.com" }],
      expiresAt: "2026-12-16T04:00:00Z",
    };
    await connect({ refresh: async () => fresh });
    expect(engineDeps.identity).toBe("u:me");
    expect(engineDeps.expiresAt).toBe(join.expiresAt);
    const refresh = engineDeps.refresh as () => Promise<unknown>;
    expect(await refresh()).toEqual({ iceServers: fresh.iceServers, expiresAt: fresh.expiresAt });
  });

  test("my newer device took the call: this phone's call ends as moved, without a leave of its own", async () => {
    const { engine, out } = await connect();
    engine.status("moved");
    expect(out.status).toEqual(["connected", "moved"]);
  });

  test("who is speaking comes from the connection's levels", async () => {
    stats = [];
    const { engine, rt, out } = await connect();
    rt.user({ type: "call.media", callId: "call-1", list });
    engine.track("u:ana", "mic", new FakeTrack("ana-mic"));
    stats = [
      { type: "inbound-rtp", kind: "audio", trackIdentifier: "ana-mic", audioLevel: 0.3 },
      { type: "media-source", kind: "audio", audioLevel: 0.3 },
    ];
    await new Promise((r) => setTimeout(r, 300));
    expect(out.members.filter((m) => m.speaking).map((m) => m.identity)).toEqual(["u:me", "u:ana"]);
    expect(out.spoke).toBe(1);
    stats = [];
  });

  test("the call ends: on its conversation, on a refusal that says so, or from the engine", async () => {
    const a = await connect();
    a.rt.channel("ch-1", { type: "call.ended", call: { id: "call-1" } });
    expect(a.out.status).toEqual(["connected", "ended"]);
    a.rt.channel("ch-1", { type: "call.ended", call: { id: "call-1" } });
    expect(a.out.status).toEqual(["connected", "ended"]);

    const b = await connect({
      media: () => Promise.reject(Object.assign(new Error("over"), { code: "call.ended" })) as Promise<never>,
    });
    await engineMedia({ op: "state", sessionId: "s1", mic: true, camera: false, screen: false }).catch(() => undefined);
    expect(b.out.status).toEqual(["connected", "ended"]);

    const c = await connect();
    c.engine.status("reconnecting");
    c.engine.status("ended");
    expect(c.out.status).toEqual(["connected", "reconnecting", "ended"]);
  });

  test(
    "my camera that sends nothing says so; someone's camera that brings no frames is asked for again once",
    async () => {
      const { engine, rt, out, room } = await connect();
      rt.user({ type: "call.media", callId: "call-1", list });
      engine.track("u:ana", "camera", new FakeTrack("ana-cam"));
      await room.setCamera(true);
      stats = [
        { type: "media-source", id: "ms1", trackIdentifier: "my-camera" },
        { type: "outbound-rtp", kind: "video", mediaSourceId: "ms1", bytesSent: 5000 },
        { type: "inbound-rtp", kind: "video", trackIdentifier: "ana-cam", framesDecoded: 10 },
      ];
      await new Promise((r) => setTimeout(r, 2000 * 4 + 300));
      stats = [];
      expect(out.link.at(-1)).toEqual({ poor: false, cameraStuck: true });
      expect(engine.calls.filter((c) => c[0] === "resubscribe")).toEqual([["resubscribe", "u:ana", "camera"]]);
      await room.disconnect();
    },
    { timeout: 15_000 },
  );

  test("a weak connection: mine goes out beside my hand, someone's broken voice marks them here", async () => {
    // The connection is read every couple of seconds: here at once.
    const every = globalThis.setInterval;
    globalThis.setInterval = ((run: () => void, ms: number) =>
      every(run, ms === LINK_EVERY_MS ? 10 : ms)) as typeof setInterval;
    try {
      const { engine, rt, out, room } = await connect();
      rt.user({ type: "call.media", callId: "call-1", list });
      for (const [who, id] of [
        ["u:ana", "ana-mic"],
        ["a:ada", "ada-mic"],
      ] as const)
        engine.track(who, "mic", new FakeTrack(id));
      await room.setHand(true);
      const run = async (rtt: number, anaLost: number, done: () => boolean) => {
        for (let i = 0; !done() && i < 100; i++) {
          const voice = (id: string, lost: number) => {
            const was = stats.find((s) => s.id === id) as { packetsReceived: number; packetsLost: number } | undefined;
            const packetsReceived = (was?.packetsReceived ?? 0) + 100 - lost;
            const packetsLost = (was?.packetsLost ?? 0) + lost;
            return { type: "inbound-rtp", id, kind: "audio", trackIdentifier: id, packetsReceived, packetsLost };
          };
          stats = [
            voice("ana-mic", anaLost),
            voice("ada-mic", 0),
            { type: "candidate-pair", id: "cp", nominated: true, state: "succeeded", currentRoundTripTime: rtt },
          ];
          await new Promise((r) => setTimeout(r, 15));
        }
      };
      const weak = () => out.members.filter((m) => m.marks.weak).map((m) => m.identity);
      await run(0.05, 25, () => weak().length > 0);
      expect(weak()).toEqual(["u:ana"]);
      await run(0.7, 25, () => out.link.at(-1)?.poor === true);
      expect(weak()).toEqual([]);
      expect(engine.calls.at(-1)).toMatchObject(["state", { hand: expect.any(Number), weak: true }]);
      await run(0.05, 0, () => out.link.at(-1)?.poor === false);
      expect(engine.calls.at(-1)).toMatchObject(["state", { hand: expect.any(Number), weak: false }]);
      await room.disconnect();
    } finally {
      stats = [];
      globalThis.setInterval = every;
    }
  });

  test("leaving closes the session, stops the tracks and hands the audio session back", async () => {
    audio.length = 0;
    const { engine, room } = await connect();
    await room.setCamera(true);
    await room.disconnect();
    expect(engine.calls.at(-1)).toEqual(["close"]);
    expect((engine.first() as { mic: FakeTrack }).mic.stopped).toBe(true);
    expect(audio).toEqual(["start", "stop"]);
  });
});
