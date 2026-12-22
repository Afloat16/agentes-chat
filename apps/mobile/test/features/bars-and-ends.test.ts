import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { composerLift, listKeyboardRoom } from "../../src/features/chat/dock-height";
import { afterLayout } from "../../src/features/chat/scroll";
import { chatScreenSource } from "./chat-screen-source";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

test("a new destination or drag wins over a send or a delayed correction for the dock", () => {
  const queue: (() => void)[] = [];
  const frame = (run: () => void) => queue.push(run);
  const aimed = { current: 1 };
  const moves: string[] = [];
  afterLayout(aimed, () => moves.push("dock"), 2, frame);
  queue.shift()?.();
  expect(moves).toEqual([]);
  aimed.current++;
  queue.shift()?.();
  expect(moves).toEqual([]);
  afterLayout(aimed, () => moves.push("send"), 1, frame);
  aimed.current++;
  afterLayout(aimed, () => moves.push("pin"), 1, frame);
  while (queue.length) queue.shift()?.();
  expect(moves).toEqual(["pin"]);
  afterLayout(aimed, () => moves.push("settled"), 2, frame);
  queue.shift()?.();
  expect(moves).toEqual(["pin"]);
  queue.shift()?.();
  expect(moves).toEqual(["pin", "settled"]);
});

test("the dock rides the keyboard library's values alone: nothing rewrites them from a notification's height", () => {
  const chat = chatScreenSource();
  // On iOS 26 and later a notification's height can be off by the suggestion row (40 points): rewritten from one,
  // the dock floated that much over the keys once the row left after a message was sent.
  expect(chat).not.toMatch(/keyboardAt\.(height|progress)\.(value =|set\()/);
  expect(chat).not.toContain("useKeyboardTruth");
  expect(chat).not.toContain("Keyboard.metrics()");
  expect(chat).not.toContain("KeyboardController.state()");
  expect(chat).toContain("<KeyboardStickyView offset={{ opened: lift }}");
  // The list ends where the dock starts (`useListEnd`); the agent's face and a background's band size to the box.
  expect(chat).toContain("useListEnd({ keyboard: keyboardAt, box: boxHeight, lift, freeze })");
  expect(chat).toContain("contentInsetEndAdjustment={listEnd}");
  // A drag holds the list's room while the keys follow the finger.
  expect(chat).toMatch(
    /const onDragStart = useCallback\([\s\S]{0,400}takeOver\(\);[\s\S]{0,200}keyboardDragStarted\(\);/,
  );
  expect(chat).toMatch(/hideDay\(\);\s*dragging\.current = false;\s*keyboardDragSettled\(\);/);
});

test("the list follows the dock when the keys' top moves with no notification, and rests with it once they are gone", () => {
  const end = src("features/chat/list-end.ts");
  // A move the system announced: both take its height, no gap.
  expect(end).toMatch(/room\.set\(listKeyboardRoom\(e\.height, target\.get\(\), lift\)\);\s*gap\.set\(0\);/);
  // The layout guide's reading with no finger on the list: the gap between where the dock rides and the list's room.
  expect(end).toMatch(
    /if \(dragging\.get\(\)\) \{\s*keysDragged\.set\(true\);\s*return;\s*\}[\s\S]{0,200}gap\.set\(composerLift\(-e\.height, e\.progress, lift\) - room\.get\(\)\);/,
  );
  expect(end).toMatch(
    /\(\) => box\.get\(\) \+ gap\.get\(\),\s*\(next, previous\) => \{\s*end\.set\(previous === null \? next : withTiming\(next, END_FOLLOW\)\);/,
  );
  // The system saying the keyboard is gone puts the dock down (zeros only), unless it comes back at once.
  expect(end).toMatch(/if \(back\) return;\s*if \(keyboard\.height\.get\(\) !== 0\) keyboard\.height\.set\(0\);/);
  expect(end).not.toMatch(/keyboard\.height\.set\((?!0\))/);
  expect(end).toMatch(/useEffect\(\(\) => \{\s*if \(!IOS\) return;/);
});

test("the dock's lift and the list's keyboard room agree for every reading of the same keyboard", () => {
  // A keyboard of 336 points, the composer's padding hiding 26 behind it: both 310.
  expect(composerLift(-336, 1, 26)).toBe(310);
  expect(listKeyboardRoom(336, 336, 26)).toBe(310);
  // Gone: nothing.
  expect(composerLift(0, 0, 26)).toBe(0);
  expect(listKeyboardRoom(0, 336, 26)).toBe(0);
  // No offset, or no target yet: the height as is.
  expect(listKeyboardRoom(200, 336, 0)).toBe(200);
  expect(listKeyboardRoom(200, 0, 26)).toBe(200);
  // Part way (the layout guide's reading, its progress against the open height): the same share on both sides.
  expect(composerLift(-168, 0.5, 26)).toBeCloseTo(listKeyboardRoom(168, 336, 26), 6);
  // The suggestion row leaving (360.67 → 320.67 on a 932-point iPhone): the list's end comes down with the dock.
  const gap = composerLift(-320.67, 320.67 / 360.67, 26) - listKeyboardRoom(360.67, 360.67, 26);
  expect(gap).toBeCloseTo(-37.11, 1);
});

test("a cover freezes the list only once a keyboard that was up has gone: no keyboard-tall gap over the dock after", () => {
  const chat = chatScreenSource();
  expect(chat).toMatch(
    /const cover = useCallback\(\(\) => \{\s*covered\.current = true;\s*if \(KeyboardController\.isVisible\(\)\) freezeOnHide\.current = true;\s*else freeze\.value = true;/,
  );
  expect(chat).toMatch(
    /KeyboardEvents\.addListener\("keyboardDidHide", \(\) => \{\s*if \(!freezeOnHide\.current\) return;\s*freezeOnHide\.current = false;\s*if \(covered\.current\) freeze\.value = true;/,
  );
  // The cover gone first: nothing left to freeze.
  expect(chat).toMatch(
    /const uncover = useCallback\(\s*\(now = false\) => \{\s*covered\.current = false;\s*freezeOnHide\.current = false;/,
  );
});

test('an agent\'s "pensando…" comes with my message, in the same frame: the conversation grows once, with it', () => {
  const chat = chatScreenSource();
  const optimistic = chat.slice(
    chat.indexOf("onOptimistic: (local) => {"),
    chat.indexOf("onSent: (message, local) => {"),
  );
  // On the copy on its way, not from the server's answer (the dock grew while the list was still going down to it).
  expect(optimistic).toContain(
    "if (dmAgentId && !atWork) live.expect(local.threadId ?? local.id, [dmAgentId], local.id);",
  );
  // An agent at work already takes the message into that work: no second "pensando…".
  expect(optimistic).toContain("AT_WORK.has(r.status)");
  // Moved to its server id with it; dropped when it went into work going on, or was never sent.
  expect(chat).toContain("live.retarget(local.id, message.id);");
  expect(chat).toContain("live.forget(message.id, false);");
  expect(chat).toMatch(/live\.forget\(`local-\$\{clientId\}`, true\);/);
  // The socket's copy can come before the answer: the move happens in that same update, so nothing drops out between.
  const live = src("features/chat/live.ts");
  expect(live).toContain("const base = sent?.clientId ? retargeted(state, localIdOf(sent.clientId), sent.id) : state;");
  expect(live).toContain('case "retarget":');
});
