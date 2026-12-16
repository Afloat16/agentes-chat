import { describe, expect, test } from "bun:test";
import {
  type CallMediaList,
  type CallTrack,
  type MediaRequest,
  type MediaResponse,
  openSfu,
  type SfuPeer,
  type SfuTransceiver,
} from "../src/calls";

type Track = { kind: string; enabled: boolean; id: string };

/** A peer connection that keeps transceivers and descriptions, and makes up receive tracks from the server's offers. */
class FakePeer implements SfuPeer<Track> {
  localDescription: { type: string; sdp: string } | null = null;
  iceGatheringState = "complete";
  connectionState = "new";
  closed = false;
  transceivers: (SfuTransceiver<Track> & { mid: string | null; stopped: boolean; sent: Track | null })[] = [];
  private nextMid = 0;
  private listeners = new Map<string, Set<() => void>>();
  addTransceiver(track: Track) {
    const t = { mid: null, stopped: false, sent: track, receiver: { track: { kind: "", enabled: true, id: "" } } };
    const tr = { ...t, stop: () => void (tr.stopped = true) };
    this.transceivers.push(tr);
    return tr;
  }
  getTransceivers() {
    return this.transceivers;
  }
  async createOffer() {
    return { type: "offer", sdp: "client-offer" };
  }
  async createAnswer() {
    return { type: "answer", sdp: "client-answer" };
  }
  async setLocalDescription(d: { type: string; sdp?: string }) {
    for (const t of this.transceivers) t.mid ??= String(this.nextMid++);
    this.localDescription = { type: d.type, sdp: d.sdp ?? "" };
  }
  async setRemoteDescription(d: { type: string; sdp: string }) {
    if (d.type !== "offer") return;
    // The fake server's offers list the receiving mids: "sfu-offer:5,6".
    for (const mid of d.sdp.split(":")[1]?.split(",") ?? []) {
      const track = { kind: "remote", enabled: true, id: `track-${mid}` };
      const tr = { mid, stopped: false, sent: null, receiver: { track }, stop: () => void (tr.stopped = true) };
      this.transceivers.push(tr);
    }
  }
  addEventListener(type: string, cb: () => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(cb);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, cb: () => void) {
    this.listeners.get(type)?.delete(cb);
  }
  setConnection(state: string) {
    this.connectionState = state;
    for (const cb of this.listeners.get("connectionstatechange") ?? []) cb();
  }
  close() {
    this.closed = true;
  }
}

class ApiLikeError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** The signaling side: one call's media list, canned SDP, and a refusal of overlapping requests like the real one. */
function fakeServer(initial: CallTrack[] = []) {
  const s = {
    requests: [] as MediaRequest[],
    tracks: [...initial],
    version: 1,
    sessions: 0,
    inFlight: 0,
    overlapped: false,
    nextMid: 100,
    failNext: null as null | { op: string; code: string },
    list(): CallMediaList {
      return {
        version: s.version,
        members: [...new Set(s.tracks.map((t) => t.identity))],
        tracks: s.tracks.map((t) => ({ ...t })),
      };
    },
    async media(req: MediaRequest): Promise<MediaResponse> {
      s.requests.push(req);
      if (s.inFlight > 0) s.overlapped = true;
      s.inFlight++;
      await new Promise((r) => setTimeout(r, 1));
      s.inFlight--;
      if (s.failNext && s.failNext.op === req.op) {
        const code = s.failNext.code;
        s.failNext = null;
        throw new ApiLikeError(code);
      }
      switch (req.op) {
        case "open":
          s.sessions++;
          return {
            op: "open",
            sessionId: `s${s.sessions}`,
            answer: req.offer ? { type: "answer", sdp: "sfu-answer" } : null,
            ...s.list(),
          };
        case "publish":
        case "unpublish":
          return { op: req.op, answer: { type: "answer", sdp: "sfu-answer" } };
        case "subscribe": {
          const tracks = req.tracks.map((t) => ({ ...t, mid: String(s.nextMid++) }));
          return { op: "subscribe", offer: { type: "offer", sdp: `sfu-offer:${tracks.map((t) => t.mid).join(",")}` }, tracks };
        }
        case "state":
          return { op: "state", ...s.list() };
        default:
          return { op: req.op };
      }
    },
    ops: () => s.requests.map((r) => r.op),
  };
  return s;
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const mic = (): Track => ({ kind: "audio", enabled: true, id: "my-mic" });
const ME = "u:me";

async function setup(initial: CallTrack[] = [], first: { mic: Track | null } = { mic: mic() }) {
  const server = fakeServer(initial);
  const peers: FakePeer[] = [];
  const got: [string, string, string | null][] = [];
  const statuses: string[] = [];
  const session = await openSfu<Track>(
    {
      media: server.media,
      createPeer: () => {
        const p = new FakePeer();
        peers.push(p);
        return p;
      },
      iceServers: [{ urls: "stun:stun.example.com" }],
      identity: ME,
      gatherMs: 5,
    },
    first,
  );
  session.onTrack((identity, name, track) => got.push([identity, name, track?.id ?? null]));
  session.onStatus((s) => statuses.push(s));
  await settle();
  return { server, peers, got, statuses, session };
}

const track = (identity: string, name: CallTrack["name"], gen = 1, layers: CallTrack["layers"] = []): CallTrack => ({
  identity,
  name,
  gen,
  muted: false,
  layers,
});

describe("one device's media through the forwarding unit", () => {
  test("opens with my mic in the offer and hears everyone else's mic, never mine", async () => {
    const { server, peers, session } = await setup([track(ME, "mic"), track("u:bo", "mic"), track("a:ada", "mic")]);
    const open = server.requests[0];
    expect(open).toEqual({
      op: "open",
      offer: { type: "offer", sdp: "client-offer" },
      tracks: [{ mid: "0", name: "mic" }],
    });
    expect(session.sessionId).toBe("s1");
    expect(server.ops()).toEqual(["open", "subscribe", "answer"]);
    expect(server.requests[1]).toEqual({
      op: "subscribe",
      sessionId: "s1",
      tracks: [
        { identity: "u:bo", name: "mic" },
        { identity: "a:ada", name: "mic" },
      ],
    });
    expect(peers[0]?.transceivers.map((t) => t.mid)).toEqual(["0", "100", "101"]);
    await session.close();
  });

  test("hands each subscribed track to the screen, and a gone one as null", async () => {
    const { server, got, session } = await setup([track("u:bo", "mic")]);
    expect(got).toEqual([["u:bo", "mic", "track-100"]]);
    server.tracks = [];
    server.version++;
    session.apply(server.list());
    await settle();
    expect(server.requests.at(-1)).toEqual({ op: "unsubscribe", sessionId: "s1", mids: ["100"] });
    expect(got.at(-1)).toEqual(["u:bo", "mic", null]);
    await session.close();
  });

  test("a camera plays only when asked, at the layer asked, and stops when let go", async () => {
    const { server, got, session } = await setup([track("u:bo", "camera", 1, ["f", "h", "q"])]);
    expect(server.ops()).toEqual(["open"]);
    session.want("u:bo", "camera", "h");
    await settle();
    expect(server.requests.at(-2)).toEqual({
      op: "subscribe",
      sessionId: "s1",
      tracks: [{ identity: "u:bo", name: "camera", layer: "h" }],
    });
    expect(got).toEqual([["u:bo", "camera", "track-100"]]);
    session.want("u:bo", "camera", "f");
    await settle();
    expect(server.requests.at(-1)).toEqual({ op: "layer", sessionId: "s1", mid: "100", layer: "f" });
    session.want("u:bo", "camera", null);
    await settle();
    expect(server.requests.at(-1)).toEqual({ op: "unsubscribe", sessionId: "s1", mids: ["100"] });
    expect(got.at(-1)).toEqual(["u:bo", "camera", null]);
    await session.close();
  });

  test("a track published again (new gen) is subscribed again; an older list changes nothing", async () => {
    const { server, session } = await setup([track("u:bo", "mic")]);
    const before = server.requests.length;
    session.apply({ version: 0, members: [], tracks: [] });
    await settle();
    expect(server.requests.length).toBe(before);
    server.tracks = [track("u:bo", "mic", 2)];
    server.version++;
    session.apply(server.list());
    await settle();
    expect(server.ops().slice(before)).toEqual(["unsubscribe", "subscribe", "answer"]);
    await session.close();
  });

  test("never sends two requests at once, however fast things change", async () => {
    const { server, session } = await setup([track("u:bo", "camera", 1, ["h"]), track("u:cy", "camera", 1, ["h"])]);
    session.want("u:bo", "camera", "h");
    session.want("u:cy", "camera", "h");
    session.setState({ mic: true, camera: false, screen: false });
    void session.publish("camera", { kind: "video", enabled: true, id: "cam" }, [
      { rid: "h", scaleResolutionDownBy: 2 },
      { rid: "f", scaleResolutionDownBy: 1 },
    ]);
    session.want("u:bo", "camera", null);
    await settle();
    await settle();
    expect(server.overlapped).toBe(false);
    expect(server.requests.find((r) => r.op === "publish")).toEqual({
      op: "publish",
      sessionId: "s1",
      offer: { type: "offer", sdp: "client-offer" },
      tracks: [{ mid: "1", name: "camera", layers: ["h", "f"] }],
    });
    await session.close();
  });

  test("unpublishing stops the transceiver and sends its mid with a new offer", async () => {
    const { server, peers, session } = await setup();
    await session.publish("screen", { kind: "video", enabled: true, id: "screen" });
    await session.unpublish("screen");
    expect(server.requests.at(-1)).toEqual({
      op: "unpublish",
      sessionId: "s1",
      offer: { type: "offer", sdp: "client-offer" },
      mids: ["1"],
    });
    expect(peers[0]?.transceivers[1]?.stopped).toBe(true);
    await session.close();
  });

  test("a connection that fails is built again: new session, my mic again, everyone's again", async () => {
    const { server, peers, got, statuses, session } = await setup([track("u:bo", "mic")]);
    peers[0]?.setConnection("failed");
    await settle();
    expect(peers[0]?.closed).toBe(true);
    expect(statuses).toEqual(["reconnecting", "connected"]);
    expect(session.sessionId).toBe("s2");
    const reopen = server.requests.filter((r) => r.op === "open")[1];
    expect(reopen).toMatchObject({ op: "open", tracks: [{ name: "mic" }] });
    expect(got.map((g) => g[2])).toEqual(["track-100", null, "track-101"]);
    await session.close();
  });

  test("a dropped connection that comes back on its own only says reconnecting meanwhile", async () => {
    const { peers, statuses, session } = await setup();
    peers[0]?.setConnection("disconnected");
    peers[0]?.setConnection("connected");
    await settle();
    expect(statuses).toEqual(["reconnecting", "connected"]);
    expect(session.sessionId).toBe("s1");
    await session.close();
  });

  test("a session the server lost is built again", async () => {
    const { server, session, statuses } = await setup([track("u:bo", "camera", 1, ["h"])]);
    server.failNext = { op: "subscribe", code: "call.media_gone" };
    session.want("u:bo", "camera", "h");
    await settle();
    await settle();
    expect(statuses).toEqual(["reconnecting", "connected"]);
    expect(session.sessionId).toBe("s2");
    expect(server.ops().slice(-3)).toEqual(["open", "subscribe", "answer"]);
    await session.close();
  });

  test("an ended call ends the session", async () => {
    const { server, peers, statuses, session } = await setup();
    server.failNext = { op: "state", code: "call.ended" };
    session.setState({ mic: false, camera: false, screen: false });
    await settle();
    expect(statuses).toEqual(["ended"]);
    expect(peers[0]?.closed).toBe(true);
  });

  test("joins with no mic (it was blocked) and publishes it later", async () => {
    const { server, session } = await setup([], { mic: null });
    expect(server.requests[0]).toEqual({ op: "open" });
    await session.publish("mic", mic());
    expect(server.requests.at(-1)).toMatchObject({ op: "publish", tracks: [{ mid: "0", name: "mic" }] });
    await session.close();
    expect(server.requests.at(-1)).toEqual({ op: "close", sessionId: "s1" });
  });
});
