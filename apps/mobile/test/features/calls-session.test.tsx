import { afterEach, expect, mock, test } from "bun:test";
import type { CallsApi } from "../../src/features/calls/routes";
import type { MediaRequest } from "../../src/features/calls/types";
import { controls, press, show } from "../render";

/** The server as the screen asks it. */
let screenCalls: Partial<CallsApi> = {};
let connects: () => Promise<unknown> = async () => ({ disconnect: async () => undefined });
let signal: AbortSignal | undefined;
let media: (req: MediaRequest) => Promise<unknown> = async () => undefined;
const order: string[] = [];
mock.module("../../src/features/calls/room-sfu", () => ({
  connectSfuRoom: (o: { signal: AbortSignal; media: typeof media }) => {
    order.push("connect");
    signal = o.signal;
    media = o.media;
    return connects();
  },
}));
mock.module("../../src/features/calls/call-service", () => ({
  startCallService: () => void order.push("service"),
  stopCallService: () => undefined,
}));
mock.module("expo-audio", () => ({
  setAudioModeAsync: async () => undefined,
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  createAudioPlayer: () => ({ volume: 1, play: () => undefined, seekTo: async () => undefined }),
}));
mock.module("expo-network", () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
mock.module("../../src/features/calls/api", () => ({ callsApiOf: () => screenCalls }));
const { callLeft, callNow, forgetCall, joinCall, leaveCall } = await import("../../src/features/calls/session");
const { CallScreen } = await import("../../src/features/calls/CallScreen");

/** The server, where I am in the call from another device (`in`) or only on my way (`joining`). */
function server(state: "in" | "joining") {
  const asked: string[] = [];
  let answered: () => void = () => undefined;
  const calls = {
    media: async (_: string, __: string, req: MediaRequest) => ({ op: req.op }),
    get: async () => ({ participants: [{ kind: "person", id: "me", state }] }),
    activity: async () => undefined,
    leave: () => {
      asked.push("leave");
      return new Promise<void>((r) => {
        answered = r;
      });
    },
  } as unknown as CallsApi;
  return { asked, calls, answer: () => answered() };
}
const join = (calls: CallsApi, kind?: string) =>
  joinCall({
    calls,
    ...(kind ? { kind } : {}),
    orgId: "org",
    callId: "call",
    channelId: "channel",
    meId: "me",
    join: { kind: "sfu", iceServers: [], expiresAt: "2030-01-01T00:00:00Z" },
  });

afterEach(async () => {
  void leaveCall();
  forgetCall();
});

test("leaving while it connects stops the join, and leaves my other device in the call", async () => {
  connects = () => new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("left"))));
  const s = server("in");
  const joining = join(s.calls);
  await Bun.sleep(5);
  await show(<CallScreen callId="call" />);
  expect(controls()).toEqual(expect.arrayContaining(["Mute (off)", "Camera (off)", "Speaker (off)", "Leave"]));
  await press("Leave");
  await joining;
  expect(signal?.aborted).toBe(true);
  expect(callNow()?.end).toBe("left");
  expect(s.asked).toEqual([]);
});

test("a join that fails says so with Try again, which waits for the leave before asking for a seat", async () => {
  connects = async () => {
    throw new Error("The call's media didn't connect in time");
  };
  const s = server("joining");
  const joining = join(s.calls);
  await Bun.sleep(20);
  expect(callNow()?.end).toBe("failed");
  expect(s.asked).toEqual(["leave"]);
  let gone = false;
  void callLeft().then(() => {
    gone = true;
  });
  await Bun.sleep(5);
  expect(gone).toBe(false);
  s.answer();
  await joining;
  await callLeft();
  await show(<CallScreen callId="call" />);
  expect(controls()).toEqual(["Try again", "Close"]);
});

test("left once this phone has the seat, though its media never came: the server is told at once", async () => {
  connects = async () => {
    await media({ op: "open" });
    return new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("left"))));
  };
  const s = server("in");
  const joining = join(s.calls);
  await Bun.sleep(5);
  void leaveCall("left");
  await joining;
  await Bun.sleep(5);
  expect(s.asked).toEqual(["leave"]);
  s.answer();
});

test("Android's call service starts before the media connects, while the app is still in view", async () => {
  order.length = 0;
  connects = async () => ({ disconnect: async () => undefined });
  const s = server("joining");
  await join(s.calls);
  expect(order).toEqual(["service", "connect"]);
  void leaveCall("left");
  await Bun.sleep(5);
  s.answer();
});

test("Try again on a call I started starts it again: leaving it alone ended it", async () => {
  connects = async () => {
    throw new Error("The call's media didn't connect in time");
  };
  const s = server("joining");
  const joining = join(s.calls, "dm");
  await Bun.sleep(20);
  s.answer();
  await joining;
  const asked: string[] = [];
  screenCalls = {
    get: async () => new Promise<never>(() => undefined),
    start: async (_, channelId) => {
      asked.push(`start ${channelId}`);
      throw new Error("no server");
    },
    token: async () => {
      asked.push("token");
      throw new Error("ended");
    },
  };
  await show(<CallScreen callId="call" />);
  await press("Try again");
  expect(asked).toEqual(["start channel"]);
});
