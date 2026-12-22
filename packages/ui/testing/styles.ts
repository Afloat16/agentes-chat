import { domWindow } from "./dom";

const STYLES = new URL("../src/styles/", import.meta.url).pathname;

/** The kit's stylesheets, tokens first, as its `styles.css` loads them. */
export const kitCss = async () =>
  (await Promise.all(["tokens.css", "components.css"].map((name) => Bun.file(STYLES + name).text()))).join("\n");

/** A selector list's parts, split at the commas outside its parentheses. */
function parts(list: string) {
  const out = [""];
  let depth = 0;
  for (const char of list) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) out.push("");
    else out[out.length - 1] += char;
  }
  return out.map((part) => part.trim());
}

/**
 * `:is(.a .b, .c) .d` as `.a .b .d` and `.c .d`: happy-dom matches no selector of several parts inside `:is()`, nor
 * inside `:where()`, whose parts keep their zero weight each in a `:where()` of its own.
 */
const written = (selector: string) => {
  const [, name, list = "", rest] = /^:(is|where)\(([^()]*)\)(.*)$/s.exec(selector) ?? [];
  if (!list.includes(" ")) return [selector];
  return parts(list).map((part) => (name === "is" ? part : part.replace(/[^\s>+~]+/g, ":where($&)")) + rest);
};

/**
 * Stylesheets on the test's page, so `getComputedStyle` answers what the cascade gives an element there: selectors,
 * weights, variables and media queries, on a window `width` wide, under a finger or a mouse. A `data-hover` attribute
 * is the pointer over an element. Returns the undo.
 *
 * happy-dom lays nothing out and knows no container query, no cascade layer and no pseudo-element: `::before` and
 * `::after` become a child of their element (`drawn` gives it), which matches with the same weight. It also takes a
 * media query's comma for "and" and weighs a selector list by its first match: each part is written out as its own.
 */
export function applyStyles(css: string, { width = 1280, touch = false } = {}) {
  const { happyDOM, innerWidth } = domWindow();
  const points = Object.getOwnPropertyDescriptor(navigator, "maxTouchPoints");
  happyDOM.setViewport({ width });
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: touch ? 5 : 0 });
  const sheet = document.createElement("style");
  sheet.textContent = css
    .split("/*")
    .map((text, i) => (i === 0 ? text : text.slice(text.indexOf("*/") + 2)))
    .join("")
    .replace(/@media ([^@{]*)\{/g, (_, list: string) => {
      const queries = list.split(",");
      return `@media ${queries.find((q) => matchMedia(q.trim()).matches) ?? queries[0]}{`;
    })
    .replace(/::(before|after)\b/g, ">x-$1")
    .replace(/(?<!\(hover):hover\b/g, "[data-hover]")
    .replace(/:focus-within\b/g, ":is(:focus,:has(:focus))")
    .replace(/:read-write\b/g, ":is(input,textarea)")
    .split("}")
    .map((block) => {
      const open = block.lastIndexOf("{");
      const start = Math.max(block.lastIndexOf("{", open - 1), block.lastIndexOf(";", open - 1)) + 1;
      const list = block.slice(start, open);
      if (open < 0 || list.trim().startsWith("@")) return block;
      const rules = parts(list).flatMap(written);
      return block.slice(0, start) + rules.map((selector) => selector + block.slice(open)).join("}\n");
    })
    .join("}");
  document.head.append(sheet);
  return () => {
    sheet.remove();
    // A part left in a flex row takes its gap.
    for (const part of document.querySelectorAll("x-before, x-after")) part.remove();
    happyDOM.setViewport({ width: innerWidth });
    if (points) Object.defineProperty(navigator, "maxTouchPoints", points);
    else Reflect.deleteProperty(navigator, "maxTouchPoints");
  };
}

/** The style of what `el` draws `before` or `after` its content, under `applyStyles`. */
export function drawn(el: Element, where: "before" | "after") {
  const part = el.querySelector(`:scope > x-${where}`) ?? el.appendChild(document.createElement(`x-${where}`));
  return getComputedStyle(part);
}

/** Whether a person sees `el` under `applyStyles`: nothing around it hides it or fades it out. */
export function seen(el: Element) {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const style = getComputedStyle(e);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
  }
  return true;
}

/** A length in px, `calc()` included. */
export function px(length: string) {
  const sum = length.replace(/calc|px/g, "").trim();
  return /^[-+*/().\d\s]+$/.test(sum) ? Number(new Function(`return ${sum}`)()) : Number.NaN;
}

/**
 * A finger's target on `el` under `applyStyles`: how tall it is (the element's own height, else its line's, and what
 * its `::after` grows past it) and how far it reaches past each side. An `::after` on an element that isn't positioned
 * spreads over whatever box around it is: no part of this target.
 */
export function finger(el: Element) {
  const { height, minHeight, lineHeight, position: placed } = getComputedStyle(el);
  const own = [height, minHeight, lineHeight].map(px).find((n) => n > 0) ?? Number.NaN;
  const { content, position, inset } = drawn(el, "after");
  const holds = placed !== "" && placed !== "static";
  if (!holds || !content || content === "none" || position !== "absolute") return { height: own, side: 0 };
  const sides = inset.replaceAll("1lh", lineHeight);
  const [top = "", right = top, bottom = top] = sides.match(/calc\((?:[^()]|\([^()]*\))*\)|\S+/g) ?? [];
  return { height: own - px(top) - px(bottom), side: -px(right) };
}
