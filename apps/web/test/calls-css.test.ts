import { expect, test } from "bun:test";
import { builtCss, declarations, topLevel } from "./built-css";

test("the call's cards over a conversation stand above the masked message list, so their edge ring stays whole", async () => {
  const css = topLevel(await builtCss("src/calls/calls.css"));
  const last = (selector: string, property: string) =>
    declarations(css, selector)
      .filter(([p]) => p === property)
      .at(-1)?.[1];
  for (const card of [".call-stage", ".call-strip", ".call-notice"]) {
    expect(last(card, "position")).toBe("relative");
    expect(last(card, "z-index")).toBe("var(--z-raised)");
  }
});
