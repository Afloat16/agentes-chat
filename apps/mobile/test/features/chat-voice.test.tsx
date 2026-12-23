import { expect, test } from "bun:test";
import { playSound } from "@agenteschat/client/lib/sounds";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import {
  holdMic,
  letGo,
  lockTake,
  message,
  moveTo,
  openChat,
  pass,
  record,
  touchMic,
  voiceUploads,
  withVoice,
} from "../chat";
import { audio, given, styleOf } from "../native";
import { controls, leave, press, pressable, seedState, words } from "../render";

const { noteLaunched } = await import("../../src/lib/after-launch");
const { useSounds } = await import("../../src/lib/sounds");

function Sounds() {
  useSounds();
  return null;
}

/** Whose the phone's sound is: the app's own beeps lie over the person's music and hush in silent mode, a voice has it alone. */
const APPS = { allowsRecording: false, playsInSilentMode: false, interruptionMode: "mixWithOthers" };
const VOICE = { playsInSilentMode: true, interruptionMode: "doNotMix" };
const PLAYS = expect.objectContaining({ ...VOICE, allowsRecording: false });
const RECORDS = expect.objectContaining({ ...VOICE, allowsRecording: true });
const BEEPS = expect.objectContaining(APPS);
const VOICE_NOTE = message({ body: "", meta: { voice: { clipId: "clip-1", durationMs: 3000 } } });
/** What happened since the last look. */
const since = () => audio.log.splice(0);

test("the app's first sound waits for the session that spares the person's music, taken once", async () => {
  await openChat({ over: <Sounds /> });
  since();
  playSound("mention");
  playSound("send");
  await pass();
  const [session, ...sounds] = since();
  expect(session).toEqual(BEEPS);
  expect(sounds).toHaveLength(2);
  await act(async () => noteLaunched());
  await pass(100);
  expect(since()).toEqual([]);
});

test("a voice message takes the sound, keeps it for the next one, and gives it back once none plays", async () => {
  const state = seedState();
  state.messages = [VOICE_NOTE];
  await openChat({ state });
  since();
  await press("Play");
  await pass();
  expect(since()).toEqual([PLAYS, "plays audio"]);
  await press("Stop");
  await press("Play");
  await pass(700);
  expect(since()).toEqual([PLAYS, "plays audio"]);
  await press("Stop");
  await pass();
  expect(since()).toEqual([]);
  await pass(700);
  expect(since()).toEqual([BEEPS]);
});

test("the microphone gets ready as the finger lands, never before, and is given back if it lifts at once", async () => {
  await withVoice();
  expect(since()).toEqual([]);
  const finger = await touchMic();
  expect(since()).toEqual([RECORDS, "recorder made", "ready"]);
  await finger.lift();
  expect(since()).toEqual([BEEPS]);
});

test("a hold records with nothing to wait for, and the sound goes back to the app before the message's own", async () => {
  await withVoice({ over: <Sounds /> });
  const sent = voiceUploads();
  since();
  const { asks } = audio;
  await record();
  expect(since()).toEqual([RECORDS, "recorder made", "ready", expect.stringMatching(/record/), "records"]);
  expect(audio.asks).toBe(asks);
  await letGo();
  expect(since()).toEqual([BEEPS, expect.stringMatching(/send/)]);
  expect(sent).toHaveLength(1);
  // A touch after it is a new one.
  await (await touchMic()).lift();
  expect(since().at(-1)).toEqual(BEEPS);
});

test("a hold stops the voice message playing", async () => {
  const state = seedState();
  state.messages = [VOICE_NOTE];
  await withVoice({ state });
  await press("Play");
  await pass();
  expect(controls()).toContain("Stop");
  await record();
  expect(controls()).not.toContain("Stop");
  await letGo();
});

test("a recorder that won't start says so, and the sound goes back to the app", async () => {
  await withVoice();
  audio.broken = true;
  await record();
  expect(words()).toContain("Couldn't open the microphone. Try again.");
  expect(audio.log.at(-1)).toEqual(BEEPS);
});

/** A take left recording, then paused at `ms`. */
async function pauseAt(ms: number) {
  await withVoice();
  audio.ms = ms;
  await record();
  await lockTake();
  await press("Pause");
  await pass();
}

test("a paused recording goes on, and what is heard and sent is the whole of it", async () => {
  await pauseAt(3000);
  const sent = voiceUploads();
  // Listened to first: going on stops it.
  await press("Listen to your recording");
  await pass();
  since();
  await press("Keep recording");
  await pass(200);
  expect(since()).toEqual([RECORDS, "ready", "records"]);
  expect(controls()).not.toContain("Stop");
  await press("Pause");
  await pass();
  expect(words()).toContain("0:06");
  since();
  await press("Listen to your recording");
  await pass();
  expect(since()).toEqual([PLAYS, expect.stringMatching(/^plays voice-/)]);
  await press("Keep recording");
  await pass(200);
  await press("Send");
  await pass(200);
  expect(sent.map((take) => take.durationMs)).toEqual(["9000"]);
});

test("a paused recording whose microphone won't open says so and stays; deleted as it starts, nothing records", async () => {
  await pauseAt(3000);
  audio.broken = true;
  await press("Keep recording");
  await pass(200);
  expect(words()).toContain("Couldn't open the microphone. Try again.");
  expect(controls()).toContain("Listen to your recording");
  audio.broken = false;
  await act(async () => {
    pressable("Keep recording")?.click();
    pressable("Delete recording")?.click();
  });
  await pass(400);
  expect(audio.on).toBe(false);
  expect(controls()).toContain("Hold to record");
  expect(controls()).not.toContain("Delete recording");
});

/** What opens the microphone: what comes before, the press itself (the recorder is still to start), and what the bar holds without it. */
const OPENS: [string, () => Promise<unknown>, () => void, string][] = [
  ["a hold", () => withVoice().then(touchMic), holdMic, "Hold to record"],
  [
    "going on with a paused recording",
    () => pauseAt(3000),
    () => act(() => pressable("Keep recording")?.click()),
    "Listen to your recording",
  ],
];
test.each(OPENS)(
  "%s, and the conversation left before the microphone opens: it never does",
  async (_, before, open) => {
    await before();
    since();
    open();
    leave();
    await pass(400);
    const after = since();
    expect(after).not.toContain("records");
    // Nor a recorder made for nobody, and the app's sounds have the session back.
    expect(after).not.toContain("recorder made");
    expect(after.at(-1)).toEqual(BEEPS);
  },
);
test.each(OPENS)(
  "%s, and the app put away before the microphone opens: it never does",
  async (_, before, open, back) => {
    await before();
    since();
    open();
    await moveTo({ app: "background" });
    await pass(400);
    expect(since()).not.toContain("records");
    await moveTo({ app: "active" });
    expect(controls()).toContain(back);
  },
);

test("on a 320-point screen a paused recording's bar holds its longest time, each control its finger's room", async () => {
  await pauseAt(299_000);
  await press("Listen to your recording");
  await pass();
  const place = (name: string) => pressable(name)?.parentElement as Element;
  const bar = place("Delete recording").parentElement as Element;
  expect(bar.textContent).toBe("0:00 / 4:59");
  const parts = [...bar.children].filter((part) => !part.textContent);
  const fixed = parts.reduce((sum, part) => sum + ((styleOf(part).width as number | undefined) ?? 0), 0);
  // Out of the wave: the composer's sides, the bar's own, and the time's 11 letters, under 9 wide at the text's largest.
  expect(320 - 2 * 16 - 2 * 8 - fixed - 11 * 9).toBeGreaterThanOrEqual(24);
  for (const name of ["Stop", "Keep recording", "Delete recording"]) {
    const { hitSlop } = given.get(place(name)) as { hitSlop: Record<string, number> };
    const { width, height } = styleOf(place(name)) as Record<string, number>;
    expect(width + hitSlop.left + hitSlop.right).toBeGreaterThanOrEqual(44);
    expect(height + hitSlop.top + hitSlop.bottom).toBeGreaterThanOrEqual(44);
  }
  // Recorded as long as one goes: nothing left to go on with.
  audio.ms = 300_000;
  await press("Keep recording");
  await pass(200);
  await pass(200);
  expect(controls()).toContain("Listen to your recording");
  expect(controls()).not.toContain("Keep recording");
});
