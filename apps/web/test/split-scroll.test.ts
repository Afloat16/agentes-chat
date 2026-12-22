import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, settle } from "./render";
import { styleOf, windowSize, withStyles } from "./styles";

let undo: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const u of undo) u();
  undo = [];
});

/** The page at `path` with the app's styles; `at` gives the window a size for what it reads. */
const go = async (path: string) => {
  undo.push(withStyles("apps/web/src/layout.css", "apps/web/src/over-pages.css", "apps/web/src/pages/issues.css"));
  await renderApp(`/org/${ORG_ID}/${path}`, { api: createFakeApi(seedState()) });
  await settle(8);
  return function at<T>(width: number, height: number, look: () => T) {
    const back = windowSize(width, height);
    try {
      return look();
    } finally {
      back();
    }
  };
};
const el = (selector: string) => document.querySelector(selector) as HTMLElement;
/** At its end `e` keeps the wheel (or a swipe sideways) to itself instead of handing it to what holds it. */
const keepsScroll = (e: Element, axis: "x" | "y") =>
  ["overscroll-behavior", `overscroll-behavior-${axis}`].some((p) => /contain|none/.test(styleOf(e, p)));
const scrolls = (e: Element, axis: "x" | "y") => /^(auto|scroll)$/.test(styleOf(e, `overflow-${axis}`));
/** Every box from the work area down to `split` may be shorter than what it holds: only then do its columns scroll. */
const heldToWindow = (split: Element) => {
  const main = el(".shell__main");
  expect(styleOf(main, "display")).toBe("flex");
  for (let e = split; e !== main; e = e.parentElement as Element) expect(styleOf(e, "min-height")).toBe("0");
};

test("a list beside what it opens: each column scrolls on its own; in a narrow window they stack, in a short one the page scrolls", async () => {
  const at = await go("settings");
  const split = el(".settings.page-split");
  const columns = [...split.children];
  expect(columns.length).toBeGreaterThan(1);
  const main = el(".shell__main");
  expect(main.hasAttribute("data-has-split")).toBe(true);
  const look = () => ({
    columns: columns.map((c) => scrolls(c, "y")),
    page: scrolls(main, "y"),
    stacked: styleOf(split, "flex-direction") === "column",
  });
  const each = (is: boolean) => columns.map(() => is);
  // The page scrolls too, for when what is above the columns leaves them under half of it.
  expect(at(1280, 900, look)).toEqual({ columns: each(true), page: true, stacked: false });
  expect(at(1280, 500, look)).toEqual({ columns: each(false), page: true, stacked: false });
  expect(at(800, 900, look)).toEqual({ columns: each(false), page: true, stacked: true });
  // Squeezed, a column keeps a height instead of closing up.
  expect(at(1280, 900, () => columns.map((c) => /^(|0|0px|auto)$/.test(styleOf(c, "min-height"))))).toEqual(
    each(false),
  );
  at(1280, 900, () => {
    heldToWindow(split);
    // What a column holds keeps its height instead of squeezing into it.
    const held = columns.flatMap((c) => [...c.children]);
    expect(held.length).toBeGreaterThan(0);
    for (const e of held) expect(styleOf(e, "flex-shrink")).toBe("0");
    // At a column's end the wheel goes on to the page.
    for (const c of columns) expect(keepsScroll(c, "y")).toBe(false);
  });
});

test("the task board fills the window: sideways the board scrolls, up and down each column's cards; in a small window the page does", async () => {
  const at = await go("issues");
  const board = el(".issues-boardwrap");
  const cards = [...document.querySelectorAll(".issues-col:not(.is-folded) > .issues-col__cards")];
  expect(cards.length).toBeGreaterThan(1);
  // Under the page's head by the same rule as the list-and-detail pages.
  const split = board.closest(".page-split") as HTMLElement;
  expect(split).not.toBeNull();
  const look = () => ({
    board: scrolls(board, "x"),
    bar: styleOf(board, "scrollbar-width") !== "none",
    cards: cards.map((c) => scrolls(c, "y")),
  });
  const each = (is: boolean) => cards.map(() => is);
  expect(at(1280, 900, look)).toEqual({ board: true, bar: true, cards: each(true) });
  // The cards scroll only while their column is held to the board's height and lets them shrink in it.
  const held = at(1280, 900, () => [
    styleOf(el(".issues-board"), "height"),
    ...cards.flatMap((c) => [styleOf(c.parentElement as Element, "max-height"), styleOf(c, "min-height")]),
  ]);
  expect(held).toEqual(["100%", ...cards.flatMap(() => ["100%", "0"])]);
  at(1280, 900, () => {
    heldToWindow(split);
    // A swipe sideways over a column slides the board, and at a column's end the wheel goes on to the page.
    for (const c of cards) expect([keepsScroll(c, "x"), keepsScroll(c, "y")]).toEqual([false, false]);
  });
  for (const [width, height] of [
    [1280, 500],
    [800, 900],
    [390, 800],
  ] as const)
    expect(at(width, height, look)).toEqual({ board: true, bar: true, cards: each(false) });
});
