import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup, render } from "@testing-library/react";
import { RequestCard } from "../src/components/RequestCard";
import { atRule, builtCss, declarations, topLevel } from "./built-css";

afterEach(() => cleanup());

const shipped = await builtCss("src/styles.css", "src/components/request-card.css");
const top = topLevel(shipped);
const last = (sheet: string, selector: string, property: string) =>
  declarations(sheet, selector)
    .filter(([p]) => p === property)
    .at(-1)?.[1];

describe("a request card on the compact rhythm", () => {
  test("the agent's words 8 under the first line, the decision on the card's own padding (no band), its buttons 32 tall and 8 apart, their targets 44 on touch", () => {
    expect(last(top, ".rq__lead", "margin")).toBe("var(--space-2) 0 0");
    expect(last(top, ".rq__foot", "margin")).toBe("14px 0 0");
    expect(last(top, ".rq__foot", "padding")).toBeUndefined();
    expect(last(top, ".rq__foot", "min-height")).toBeUndefined();
    expect(last(top, ".rq:not(.rq--ask) .rq__foot > .ac-btn:not(.ac-btn--wrap)", "height")).toBe("32px");
    expect(last(top, ".rq__foot", "column-gap")).toBe("var(--space-2)");
    // An item's buttons are a kit `.ac-acts`: its gap and its plated pair's margin set them 8 apart, never the app.
    expect(last(top, ".rq__item-acts", "column-gap")).toBeUndefined();
    // A request's ⋯ beside the decision is never one of its halves; those two share what is left.
    expect(last(top, ".rq--ask .rq__foot > .ap-more", "flex")).toBe("none");
    expect(last(top, ".rq--ask .rq__foot:has(> .ap-more) > :not(.ap-more)", "flex-basis")).toBe("0");
    // A ghost keeps its own padding: no reach into the gap, so its plate never meets the button before it.
    expect(declarations(top, ".rq__foot > .ac-btn--ghost")).toEqual([]);
    const touch = atRule(shipped, "@media (pointer: coarse)");
    const target = last(touch, ":is(.rq__foot,.rq__item-acts) > .ac-btn::after", "inset")?.replace(/\s+/g, "");
    expect(target).toBe("calc((var(--control-h-sm)-var(--touch-target))/2)0");
  });

  test("Ver … sits in the words' column, and the agent's words show code between backticks as code", () => {
    const { container } = render(
      <RequestCard
        id="r1"
        kind="approval"
        agent={undefined}
        label="Pedido de aprovação"
        mine
        lead="Posso rodar `bun test` no `main` agora?"
        object={{ logo: null, title: "Rodar comando", detail: "em `apps/web`", more: "Ver detalhes" }}
        details={<p>Tudo</p>}
        actions={<button type="button">Aprovar</button>}
        what="Rodar comando"
      />,
    );
    const well = container.querySelector(".rq__well") as HTMLElement;
    expect(well.classList.contains("ac-actrow")).toBe(false);
    expect(well.querySelector(".rq__wt > .rq__more")?.textContent).toContain("Ver detalhes");
    expect(well.querySelector(":scope > .rq__more")).toBeNull();
    expect([...container.querySelectorAll(".rq__lead > code.ac-inlinecode")].map((c) => c.textContent)).toEqual([
      "bun test",
      "main",
    ]);
    expect(well.querySelector(".rq__wt small > code.ac-inlinecode")?.textContent).toBe("apps/web");
  });

  test("the footer's end ends the buttons' line, or wraps to start its own at their edge, never floating at the end", () => {
    const { container } = render(
      <RequestCard
        id="r2"
        kind="approval"
        agent={undefined}
        label="Pedido de aprovação"
        mine
        actions={<button type="button">Aprovar</button>}
        end={<button type="button">Pular</button>}
        what="Rodar comando"
      />,
    );
    const foot = container.querySelector(".rq__foot") as HTMLElement;
    expect(foot.classList.contains("ac-tailrow")).toBe(true);
    expect(foot.querySelector(":scope > .rq__end")?.classList.contains("ac-tail")).toBe(true);
    // No auto margin pushes it: the kit's spring before it takes the first line's room.
    expect(declarations(top, ".rq__end").map(([p]) => p)).not.toContain("margin-left");
  });
});
