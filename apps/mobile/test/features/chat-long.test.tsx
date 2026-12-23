import { afterEach, describe, expect, test } from "bun:test";
import { LONG_MESSAGE, shownWhole } from "@agenteschat/client/lib/message-length";
import { withChatPrefs } from "../../../web/test/fake-api";
import { above, live, message, openChat, roomOf, settleAt } from "../chat";
import { chatList, given, styleOf } from "../native";
import { ADA_ID, ATLAS_ID, controls, ENG_ID, on, phone, press, pressable, seedState, show, words } from "../render";

const { SpecBlock } = await import("../../src/features/blocks/SpecBlock");
const { INLINE_HEIGHT } = await import("../../src/features/blocks/logic");
const { forgetKeptSizes } = await import("../../src/features/chat/kept-sizes");

afterEach(() => {
  shownWhole.clear();
  forgetKeptSizes();
});

const MORE = "See more";
const said = (text: string) => on().getAllByText(text)[0] as HTMLElement;
/** The part whose height decides whether it folds: the nearest one around these words that hears its layout. */
const measuredPart = (el: Element) => [...above(el)].find((at) => given.get(at)?.onLayout) as Element;
const folded = () => controls().filter((name) => name === MORE).length;

describe("a message taller than a phone's two screens", () => {
  const TALL = 3000;
  function talk(author: "João" | "me") {
    const state = seedState();
    const me = { type: "person" as const, id: state.me?.user.id ?? "" };
    state.messages = [
      message({ body: "a very long text", ...(author === "me" ? { author: me } : {}) }),
      message({ body: "a question of mine", author: me }),
      message({ body: "the newest" }),
    ];
    return state;
  }

  test.each(["João", "me"] as const)(
    "by %s: its start, then all of it in place at a press, for good",
    async (author) => {
      const state = talk(author);
      await openChat({ state });
      const text = said("a very long text");
      // Before it is measured, all that a whole message may take, and a little more, so its height tells it is longer.
      expect(roomOf(measuredPart(text))).toBeGreaterThan(LONG_MESSAGE.over);
      expect(roomOf(measuredPart(text))).toBeLessThan(LONG_MESSAGE.over + 24);
      expect(settleAt(measuredPart(text), TALL)).toBe(LONG_MESSAGE.shows);
      expect(folded()).toBe(1);
      // Cut by a fade, never by a count of lines, and what opens it stands on the fade's clear end.
      expect(given.get(text)?.numberOfLines).toBeUndefined();
      const more = pressable(MORE);
      const fade = [...(more.parentElement?.parentElement?.querySelectorAll("*") ?? [])].find(
        (at) => given.get(at)?.colors,
      );
      const { height } = styleOf(fade as Element);
      expect(-styleOf(more).marginTop).toBeCloseTo(height * (1 - given.get(fade as Element)?.locations[1]));

      const before = chatList.props.maintainScrollAtEnd !== false;
      await press(MORE);
      expect(folded()).toBe(0);
      expect(on().queryAllByRole("dialog")).toEqual([]);
      expect(phone.said).toEqual([expect.stringContaining("focus: a very long text")]);
      // Drawn anew at its whole height, with nothing growing there.
      const whole = said("a very long text");
      expect(whole).not.toBe(text);
      expect(settleAt(measuredPart(whole), TALL)).toBe(TALL);
      expect([...above(whole)].slice(0, 6).filter((at) => given.get(at)?.layout)).toEqual([]);
      // The reader is on it: what arrives doesn't take the list to its end.
      expect([before, chatList.props.maintainScrollAtEnd]).toEqual([true, false]);

      await openChat({ state });
      expect(roomOf(measuredPart(said("a very long text")))).toBe(Infinity);
      expect(folded()).toBe(0);
    },
  );

  test("is whole from the start for who chose to see them so", async () => {
    await openChat({ state: withChatPrefs(talk("João"), { fullMessages: true }) });
    expect(settleAt(measuredPart(said("a very long text")), TALL)).toBe(TALL);
    expect(folded()).toBe(0);
  });

  test("scrolled back to, it is cut from its first frame", async () => {
    const state = talk("João");
    await openChat({ state });
    settleAt(measuredPart(said("a very long text")), TALL);
    await openChat({ state });
    expect(roomOf(measuredPart(said("a very long text")))).toBe(LONG_MESSAGE.shows);
  });

  test("one that got short while open is not folded the next time", async () => {
    const state = talk("João");
    await openChat({ state });
    settleAt(measuredPart(said("a very long text")), TALL);
    await press(MORE);
    settleAt(measuredPart(said("a very long text")), 300);
    shownWhole.clear();
    await openChat({ state });
    expect([settleAt(measuredPart(said("a very long text")), 300), folded()]).toEqual([300, 0]);
  });

  test("near the limit, it settles one way and stays", async () => {
    for (const whole of [LONG_MESSAGE.shows, 1000, LONG_MESSAGE.over, LONG_MESSAGE.over + 1, LONG_MESSAGE.over + 40]) {
      forgetKeptSizes();
      await openChat({ state: talk("João") });
      const part = measuredPart(said("a very long text"));
      const drawn = [settleAt(part, whole), settleAt(part, whole)];
      expect(drawn).toEqual(whole > LONG_MESSAGE.over ? [LONG_MESSAGE.shows, LONG_MESSAGE.shows] : [whole, whole]);
    }
  });

  test("the newest, the answer to my latest and one that names me are whole, and stay so under newer ones", async () => {
    const state = seedState();
    const me = { type: "person" as const, id: state.me?.user.id ?? "" };
    const handle = state.members.find((m) => m.userId === me.id)?.handle;
    state.messages = [
      message({ body: `@${handle} look` }),
      message({ body: "an old one" }),
      message({ body: "a question of mine", author: me }),
      message({ body: "an answer" }),
      message({ body: "the newest" }),
    ];
    await openChat({ state });
    const heights = () =>
      ["look", "an old one", "an answer", "the newest"].map((text) =>
        settleAt(measuredPart(on().getByText(new RegExp(text))), TALL),
      );
    expect(heights()).toEqual([TALL, LONG_MESSAGE.shows, TALL, TALL]);
    const [q, a] = [message({ body: "another question", author: me }), message({ body: "newer still" })];
    state.messages.push(q, a);
    for (const m of [q, a])
      await live(ENG_ID, { type: "message.created", channelId: ENG_ID, messageId: m.id, message: m } as never);
    expect(words()).toContain("newer still");
    expect(heights()).toEqual([TALL, LONG_MESSAGE.shows, TALL, TALL]);
    await openChat({ state });
    expect(heights()).toEqual([TALL, LONG_MESSAGE.shows, TALL, TALL]);
  });

  test("an agent's long message to another shows its start, the newest too", async () => {
    const state = seedState();
    const body = `the first part\n\n${"and what goes on. ".repeat(80)}\n\nthe second part`;
    state.messages = [message({ body, author: { type: "agent", id: ADA_ID }, meta: { toAgent: ATLAS_ID } })];
    await openChat({ state });
    expect(words()).not.toContain("the second part");
    await press(MORE);
    expect(words()).toContain("the second part");
  });
});

describe("a live block taller than its card", () => {
  const SPEC = { parts: [{ type: "slider", name: "price", label: "Price", min: 50, max: 200, step: 10, value: 100 }] };
  const block = (id: string, screen = false) =>
    show(<SpecBlock id={id} version={1} spec={SPEC} agentId={ADA_ID} screen={screen} />);
  const parts = () => [...above(on().getByRole("slider"))].filter((at) => given.get(at)?.onLayout)[1] as Element;

  test("is cut at the card's height until it is opened; one that fits isn't", async () => {
    for (const [i, whole] of [100, INLINE_HEIGHT, INLINE_HEIGHT + 1, 900].entries()) {
      await block(`b-${i}`);
      expect(roomOf(parts())).toBeGreaterThan(INLINE_HEIGHT);
      expect(roomOf(parts())).toBeLessThan(INLINE_HEIGHT + 24);
      const tall = whole > INLINE_HEIGHT;
      expect([settleAt(parts(), whole), folded()]).toEqual(tall ? [INLINE_HEIGHT, 1] : [whole, 0]);
      if (!tall) continue;
      await press(MORE);
      expect([settleAt(parts(), whole), folded()]).toEqual([whole, 0]);
    }
  });

  test("cut, it is no taller than what a switch leaves in it", async () => {
    await block("b-8");
    settleAt(parts(), 900);
    expect([settleAt(parts(), 200), roomOf(parts()), folded()]).toEqual([200, Infinity, 0]);
  });

  test("on its own screen it is whole", async () => {
    await block("b-9", true);
    expect(roomOf(parts())).toBe(Infinity);
    expect(settleAt(parts(), 900)).toBe(900);
  });
});
