import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");
const take = () => src("features/voice/useVoiceTake.ts");
const bar = () => src("features/voice/useVoiceComposer.tsx");

describe("the audio session goes back to the app's sounds after a voice", () => {
  test("the app's sounds: mixed with the music and silent in silent mode; a voice takes it, then gives it back", () => {
    const mode = src("lib/audio-mode.ts");
    expect(mode).toMatch(/allowsRecording: false,\s*playsInSilentMode: false,\s*interruptionMode: "mixWithOthers",/);
    expect(mode).toMatch(
      /return setAudioModeAsync\(\{\s*allowsRecording: recording,\s*playsInSilentMode: true,\s*interruptionMode: "doNotMix",/,
    );
    // A stopped voice gives it back a moment later, unless the next one (a row, the take) takes it first.
    expect(mode).toContain("export const VOICE_RELEASE_MS = 600;");
    expect(mode).toMatch(/export function voiceAudio\(recording: boolean\): Promise<void> \{\s*cancelRelease\(\);/);
    // The app's sounds take it once the app is in view (out of the launch's way), or before a sound that comes first.
    const sounds = src("lib/sounds.ts");
    expect(sounds).toContain("session ??= appAudio();");
    expect(sounds).toContain("afterLaunch(() => void audioSession())");
    expect(sounds).toMatch(/if \(!session\) \{\s*void audioSession\(\)\.then\(\(\) => playNow\(name\)\);/);
  });

  test("playback and the take use it: none leaves the session in silent-mode playback any more", () => {
    const playback = src("features/voice/playback.ts");
    expect(playback).toContain("await voiceAudio(false);");
    expect(playback).toMatch(/now = null;\s*held = null;\s*starting = null;[\s\S]{0,200}releaseVoiceAudio\(\);/);
    const t = take();
    expect(t).not.toContain("setAudioModeAsync");
    expect(t).toMatch(/setPhase\("idle"\);\s*return appAudio\(\);/);
  });
});

describe("a take starts with its haptic and keeps the first words", () => {
  test("the recorder gets ready while the finger is down, and gives the session back if the hold never came", () => {
    const b = bar();
    expect(b).toMatch(
      /onBegin: \(\) => \{\s*"worklet";\s*activated\.value = false;[\s\S]{0,60}scheduleOnRN\(take\.warm\);/,
    );
    expect(b).toMatch(/onFinalize: \(\) => \{\s*"worklet";\s*if \(!activated\.value\) scheduleOnRN\(take\.cool\);/);
    const t = take();
    expect(t).toContain("warming.current = voiceAudio(true)");
    // The native recorder itself is made there, on that first touch, never as the conversation opens.
    expect(t).toContain(".then(prepare)");
    expect(t).toContain("const recorder = recorderNow();");
    expect(t).not.toContain("useAudioRecorder(");
    // Known allowed, nothing is awaited before the haptic, the start sound and the field.
    expect(t).toMatch(
      /if \(granted\.current !== true\) \{[\s\S]*?\}\s*\}\s*stopPlayback\(\);\s*haptics\.medium\(\);\s*playSound\("record"\);\s*setPhase\("hold"\);/,
    );
  });
});
