import { expect, test } from "bun:test";
import { builtCss, declarations, topLevel } from "./built-css";

const css = topLevel(
  await builtCss("src/styles.css", "src/components/notice-island.css", "src/components/request-card.css"),
);
const last = (selector: string, property: string) =>
  declarations(css, selector)
    .filter(([p]) => p === property)
    .at(-1)?.[1];

test("the island's open list keeps a max height and scrolls inside", () => {
  expect(last(".ni__list", "max-height")).toBeDefined();
  expect(last(".ni__list", "overflow")).toBe("auto");
});
