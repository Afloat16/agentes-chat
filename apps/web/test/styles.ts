import { domWindow } from "@agenteschat/ui/testing/dom";
import { rules } from "./built-css";
import { read } from "./ratchet";

/** happy-dom skips an `inherit` that beats another rule: this colour, which no sheet uses, says one won. */
const INHERITED = "#010203";

/**
 * happy-dom works out the cascade (`getComputedStyle`) but has no pointer and no `:focus-within`: each is written as a
 * mark, which `hover()` puts on what the pointer is over and `styleOf()` on what holds the focus.
 */
const matchable = (css: string) =>
  css
    .replace(/:focus-within\b/g, "[data-focus-within]")
    .replace(/:hover\b/g, "[data-pointer-over]")
    .replace(/:active\b/g, "[data-pointer-down]")
    .replace(/(?<![-\w])color:\s*inherit\b/g, `color: ${INHERITED}`)
    // It keeps `overflow` apart from the two it stands for.
    .replace(
      /(?<![-\w])overflow:\s*(\w+)(?:\s+(\w+))?(\s*!important)?/g,
      (_, x, y = x, wins = "") => `overflow-x: ${x}${wins}; overflow-y: ${y}${wins}`,
    )
    // It reads no nested condition.
    .replace("not ((hover: none) or (pointer: coarse))", "(hover: hover) and (pointer: fine)");

/**
 * Styles the page with `sheets` (paths from the repository's root, or CSS text), in order. Call what it returns to take
 * them off. A `@container` block never applies here: pass its rules (`atRule`) as text of their own.
 */
export function withStyles(...sheets: string[]) {
  const added = sheets.map((sheet) => {
    const style = document.createElement("style");
    style.textContent = matchable(sheet.endsWith(".css") ? read(sheet) : sheet);
    document.head.append(style);
    return style;
  });
  return () => {
    for (const style of added) style.remove();
  };
}

/** The pointer over `el`, and so over everything that holds it. Call what it returns to move it away. */
export function hover(el: Element) {
  const over: Element[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) over.push(e);
  for (const e of over) e.setAttribute("data-pointer-over", "");
  return () => {
    for (const e of over) e.removeAttribute("data-pointer-over");
  };
}

/** A touch screen for stylesheets: `(hover: none)` and `(pointer: coarse)` hold. Call what it returns to end it. */
export function touchScreen() {
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
  return () => void Reflect.deleteProperty(navigator, "maxTouchPoints");
}

/** The window at `width` by `height`. Call what it returns to put its size back. */
export function windowSize(width: number, height = 900) {
  const was = { width: innerWidth, height: innerHeight };
  domWindow().happyDOM.setViewport({ width, height });
  return () => domWindow().happyDOM.setViewport(was);
}

/** What `el` gets for `property` once every rule on the page has had its say. */
export function styleOf(el: Element, property: string): string {
  // happy-dom keeps an element's answer until an attribute of its own changes: not when the focus moves, the window
  // changes size or an ancestor gets the attribute a selector starts with.
  for (const e of document.querySelectorAll("[data-focus-within]")) e.removeAttribute("data-focus-within");
  for (let e = document.activeElement; e; e = e.parentElement) e.setAttribute("data-focus-within", "");
  for (let e: Element | null = el; e; e = e.parentElement) {
    e.setAttribute("data-style-read", "");
    e.removeAttribute("data-style-read");
  }
  const value = getComputedStyle(el).getPropertyValue(property);
  return value === INHERITED && el.parentElement ? styleOf(el.parentElement, property) : value;
}

/** Neither `el` nor anything that holds it is taken out of the page. */
export const isShown = (el: Element) => {
  for (let e: Element | null = el; e; e = e.parentElement) if (styleOf(e, "display") === "none") return false;
  return true;
};

export type Pseudo = ":before" | ":after";

/**
 * What the last rule of `css` that picks `el` (or its `pseudo`) says for `property`, `!important` off: for what
 * happy-dom computes nothing for, a pseudo-element or a property it doesn't know.
 */
export const declaredFor = (el: Element, css: string, property: string, pseudo?: Pseudo) =>
  rules(css)
    .filter((r) =>
      r.selectors.some((s) =>
        pseudo
          ? s.endsWith(pseudo) && el.matches(s.slice(0, -pseudo.length))
          : !/:(before|after)$/.test(s) && el.matches(s),
      ),
    )
    .flatMap((r) => r.declarations)
    .findLast(([p]) => p === property)?.[1]
    .replace(/\s*!important$/, "");
