import { afterEach, expect, test } from "bun:test";
import { applyStyles, setupDom, styleOf } from "../testing";

setupDom();

let undo = () => {};
afterEach(() => undo());

test("a test that reads what a box's width decides fails until it says how wide the box is", () => {
  document.body.innerHTML = '<p class="fact"></p>';
  const fact = document.body.firstElementChild as Element;
  const css = ".fact { display: grid; color: red } @container row (max-width: 400px) { .fact { display: none } }";
  undo = applyStyles(css);
  expect(() => styleOf(fact, "display")).toThrow("@container row (max-width: 400px)");
  expect(styleOf(fact, "color")).toBe("red");
  undo();
  const shown = [400, 401].map((container) => {
    undo = applyStyles(css, { container });
    const display = styleOf(fact, "display");
    undo();
    return display;
  });
  expect(shown).toEqual(["none", "grid"]);
});
