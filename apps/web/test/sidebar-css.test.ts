import { expect, test } from "bun:test";
import { join } from "node:path";
import { declarations } from "./built-css";

const css = await Bun.file(join(import.meta.dir, "../src/layout.css")).text();
const value = (selector: string, property: string) =>
  declarations(css, selector).findLast(([p]) => p === property)?.[1];

test("a row's hover buttons get their own room instead of covering the name and role, and Tab shows them", () => {
  // Each button is 24px, from 4px before the row's end.
  const open = '.sidebar__row[data-acts]:is(:hover, :focus-within, :has([data-state="open"]))';
  expect(value(`${open} > .sidebar__row-acts`, "opacity")).toBe("1");
  // Not in the rail, which has no such buttons: room kept there would push the mark out of its plate.
  const wide = `.sidebar:not([data-rail="true"]) ${open} > .sidebar__item`;
  expect(value(wide, "padding-right")).toBe("var(--acts-room, 32px)");
  expect(value(`${open} > .sidebar__item`, "padding-right")).toBeUndefined();
  // Two: the words 8 from the first icon, as from one (the icons 16 apart).
  expect(value('.sidebar__row[data-acts="2"]', "--acts-room")).toBe("64px");
  expect(value(".sidebar__row-acts", "opacity")).toBe("0");
  // Centred on the row, as the face is, on a two-line row too.
  expect([value(".sidebar__row-acts", "top"), value(".sidebar__row-acts", "translate")]).toEqual(["50%", "0 -50%"]);
  expect(value('.sidebar[data-rail="true"] .sidebar__row-acts', "display")).toBe("none");
});

test("the right hand stays in sight in a closed Agentes, a plain row like any agent's", () => {
  expect(value('.sidebar__section[data-open="false"] .sidebar__section-body > [data-right-hand]', "display")).toBe(
    "flex",
  );
  expect(declarations(css, '.sidebar__item[data-right-hand]:not([data-status="active"])')).toEqual([]);
  expect(declarations(css, '.sidebar__item[data-right-hand]:not([data-status="active"]):hover')).toEqual([]);
});

test("a row's hidden hover buttons don't catch the pointer, so a drag over a row's end lands before or after it", () => {
  const shown = '.sidebar__row[data-acts]:is(:hover, :focus-within, :has([data-state="open"])) > .sidebar__row-acts';
  expect([value(".sidebar__row-acts", "pointer-events"), value(shown, "pointer-events")]).toEqual(["none", "auto"]);
});
