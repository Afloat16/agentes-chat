import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { workAuraWidth } from "@agenteschat/ui/agent/aura";
import { keepSameRows, sameItems } from "../../src/features/chat/logic";
import { replyArmed, replyOnRelease, returnVelocity } from "../../src/features/chat/pull";
import { swipeInsets } from "../../src/ui/swipe";
import { chatScreenSource } from "./chat-screen-source";

const src = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");
/** The text from `from` up to `to` (or the end). */
const between = (text: string, from: string, to?: string) => {
  const at = text.indexOf(from);
  expect(at).toBeGreaterThanOrEqual(0);
  return text.slice(at, to ? text.indexOf(to, at + from.length) : undefined);
};

describe("swiping a message to answer it", () => {
  const swipe = src("features/chat/SwipeReply.tsx");

  test("crossing once arms once, even if the finger trembles near the threshold", () => {
    let armed = false;
    const states = [20, 51, 52, 49, 53, 40, 39, 49, 52].map((x) => {
      armed = replyArmed(x, armed);
      return armed;
    });
    expect(states).toEqual([false, false, true, true, true, true, false, false, true]);
  });

  test("only a committed release or a forward flick answers, including the final sample", () => {
    expect(replyOnRelease(45, 0, true, false)).toBe(true);
    expect(replyOnRelease(39, -400, true, false)).toBe(false);
    expect(replyOnRelease(21, 400, false, false)).toBe(true);
    expect(replyOnRelease(21, 300, false, false)).toBe(false);
    expect(replyOnRelease(21, -900, false, false)).toBe(false);
    expect(replyOnRelease(-1, 900, false, false)).toBe(false);
    expect(replyOnRelease(80, 900, true, true)).toBe(false);
    expect(replyOnRelease(21, 900, false, true)).toBe(false);
  });

  test("sideways pulls leave room for system gestures and release toward rest", () => {
    expect(swipeInsets(false)).toEqual({ left: -24 });
    expect(swipeInsets(true)).toEqual({ left: -32, right: -32 });
    expect(returnVelocity(2000)).toBe(0);
    expect(returnVelocity(-400)).toBe(-400);
    expect(returnVelocity(-5000)).toBe(-1200);
  });

  test("off or on, the same views stand around the row: a message turning sent isn't drawn again", () => {
    expect(swipe).not.toContain("if (!enabled)");
    // One config for the row's life, `enabled` in it: a render (a touch's, which mounts the mark) never rebuilds it.
    expect(swipe).toMatch(/useMemo\(\(\): PanGestureConfig => \{[\s\S]*?return \{\s*enabled,/);
    expect(swipe).toContain("}, [enabled, onReply, waitFor, reducedMotion, x, armed]);");
    expect(swipe).toContain("const pan = usePanGesture(config);");
    // The swipe starts once the row's hold failed: a finger dragged sideways from a held message never answers it.
    expect(swipe).toContain("...(waitFor ? { requireToFail: waitFor } : {}),");
    // The mark under the row mounts only on the first swipe.
    expect(swipe).toContain("{marked ? <ReplyMark x={x} armed={armed} /> : null}");
    const chat = chatScreenSource();
    // The swipe answers where I can write, never a message on its way; every row is held ("Select text" opens a sheet
    // of its own, nothing in the row takes the finger).
    expect(chat).toContain("<SwipeReply enabled={canReply && !m.local} onReply={reply} waitFor={hold.gesture}>");
    expect(chat).toContain("const hold = useMessageHold({ context: menu, mine: m.author.id === meId });");
    // The hold is the row's own gesture, made once for the row's life; its menu's views and actions are built only
    // once a message is held (ADR 0310).
    const hold = src("features/chat/hold/useMessageHold.ts");
    expect(hold).toContain("activateAfterLongPress: HOLD_DELAY,");
    expect(hold).toMatch(
      /const config = useMemo\(\s*\(\): PanGestureConfig => \(\{[^}]*?enabled: on \? holdFree : false,/,
    );
    // A finger on an approval's hold inside the row turns the row's hold off until it lifts, so the 700 ms hold
    // finishes instead of the menu opening at 380 ms; a card that leaves under the finger turns it back on.
    const button = src("ui/HoldButton.tsx");
    expect(button).toMatch(/const start = \(\) => \{\s*held\.current = true;\s*holdFree\.value = false;/);
    expect(button).toMatch(/const stop = useCallback\(\(\) => \{\s*if \(held\.current\) holdFree\.value = true;/);
    expect(button).toContain(
      "if (held.current) holdFree.value = true;\n      if (timer.current) clearTimeout(timer.current);",
    );
    expect(hold).toContain("[on, lift],");
    const host = src("features/chat/hold/HoldMenu.tsx");
    expect(host).toContain('const { HoldView } = require("./HoldView") as typeof import("./HoldView");');
  });
});

describe("the conversation's rows", () => {
  test("a row holding the same as before is the same object, and an unchanged list is the same array", () => {
    type Row = { key: string } & Record<string, unknown>;
    const m1 = { id: "1" };
    const m2 = { id: "2" };
    const first: Row = { key: "a", kind: "message", message: m1, grouped: false };
    const second: Row = { key: "b", kind: "message", message: m2, grouped: true };
    const prev: Row[] = [first, second];
    // Rebuilt with nothing changed: the very same array.
    expect(keepSameRows(prev, [{ ...first }, { ...second }])).toBe(prev);
    // One row changed, one added: the others stay the objects they were.
    const edited: Row = { ...second, message: { id: "2", body: "edited" } };
    const added: Row = { key: "c", kind: "wait", wait: {} };
    const kept = keepSameRows(prev, [{ ...first }, edited, added]);
    expect(kept[0]).toBe(first);
    expect(kept[1]).toBe(edited);
    expect(kept[2]).toBe(added);
    // A field gained is a change.
    expect(keepSameRows(prev, [{ ...first, newTurn: true }, second])[0]).not.toBe(first);
    const fresh = [edited];
    expect(keepSameRows([], fresh)).toBe(fresh);
  });

  test("the same items in the same order keep the earlier array", () => {
    const a = { runId: "a" };
    const b = { runId: "b" };
    const prev = [a, b];
    expect(sameItems(prev, [a, b])).toBe(prev);
    const moved = [b, a];
    expect(sameItems(prev, moved)).toBe(moved);
    const fresh = [a, { runId: "b" }];
    expect(sameItems(prev, fresh)).toBe(fresh);
  });
});

describe("older pages", () => {
  const chat = chatScreenSource();

  test("a page that didn't come is not the start: the row above the oldest message offers to try again", () => {
    expect(chat).toContain(".catch(() => setOlderFailed(true))");
    expect(chat).not.toContain(".catch(() => setOlderDone(true))");
    // The list's own asks stop after a failure (they come at every layout); the row's retry asks again.
    expect(chat).toContain("if (!olderFailed && !loadingOlder) fetchOlder();");
    expect(chat).toContain("<OlderRow loading={loadingOlder} failed={olderFailed} onRetry={fetchOlder} />");
    const row = between(chat, "function OlderRow(", "function UnseenLine(");
    expect(row).toContain("if (failed && !loading) return <RetryLine onRetry={onRetry} />;");
    expect(row).toContain(
      '<ActivityIndicator size="small" color={c.muted} accessibilityLabel={t("common.loadingMessages")} />',
    );
    // Waiting or loading, one height: a page starting to load never moves the conversation.
    expect(chat).toContain('older: { height: OLDER_ROW, alignItems: "center", justifyContent: "center" },');
  });
});

describe("sheets that open the next thing", () => {
  test("stack the next step over the sheet, or wait for it to be gone (`sheet.close` says when), never a guessed time", () => {
    const chat = chatScreenSource();
    expect(chat).not.toContain("SHEET_LEAVE_MS");
    expect(chat).not.toMatch(/setTimeout\(\(\) => open(NewMission|Remind)\(\), \d+\)/);
    // The message the last conversation opened at goes with it (`m`): the params merge.
    expect(chat).toContain(
      'else sheet.close(() => router.setParams({ channelId: id, thread: "", handoff: "", m: "" }));',
    );
    // The "+": the GIFs, a reminder and a mission's summary stack over it at once (a flick down goes back to it); the
    // camera, the library and the files picker wait for it to be gone.
    const plus = between(chat, "const onPlus = async (pick: PlusPick) => {", 'case "camera": {');
    expect(plus).toMatch(/case "media":\s*openMedia\(\);\s*return;\s*case "remind":\s*openRemind\(\);\s*return;/);
    expect(plus).toContain("await new Promise<void>((done) => sheet.close(done));");
    expect(chat).toContain("const openMedia = () =>\n    sheet.push(");
  });
});

describe("the working line", () => {
  const lines = src("features/chat/LiveRows.tsx");

  test("the aura is never clipped or into a name: the line and the pinned strip have room", () => {
    // The working line clips nothing (its 24-point face in a 28-point line).
    const pill = between(lines, "  pill: {", "},");
    expect(pill).not.toContain("overflow");
    // The pinned strip scrolls (it clips at its top) and its names sit under the faces.
    const strip = src("features/chats/PinnedStrip.tsx");
    const num = (re: RegExp) => Number(strip.match(re)?.[1]);
    // How far past the face its aura reaches: its line's width.
    const width = workAuraWidth(num(/const FACE = (\d+);/));
    const above = num(/strip: \{[^}]*paddingTop: (\d+)/) + num(/itemIn: \{[^}]*paddingVertical: (\d+)/);
    expect(above).toBeGreaterThanOrEqual(width);
    // Under the face: the gap and the footnote's room over its capitals (18-point line, 13-point text) clear it.
    expect(num(/itemIn: \{[^}]*gap: (\d+)/) + 4).toBeGreaterThanOrEqual(width);
  });
});

describe("dragging sideways in a message", () => {
  test("a voice message's wave and a block's slider wait for a clear sideways move: the list keeps vertical ones", () => {
    for (const file of ["features/voice/VoiceMessage.tsx", "features/blocks/SpecBlock.tsx"]) {
      const s = src(file);
      expect({ file, x: s.includes("activeOffsetX: [-10, 10],") }).toEqual({ file, x: true });
      expect({ file, y: s.includes("failOffsetY: [-6, 6],") }).toEqual({ file, y: true });
    }
  });
});
