import { expect, test } from "bun:test";
import { playSound } from "@agenteschat/client/lib/sounds";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { letGo, message, openChat, pass, record, touchMic, voiceUploads, withVoice } from "../chat";
import { audio } from "../native";
import { controls, press, seedState, words } from "../render";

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
