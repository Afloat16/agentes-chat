import { expect, test } from "bun:test";
import path from "node:path";
import { declarations } from "./built-css";

const ROOT = path.join(import.meta.dir, "../../..");
const sheet = (file: string) => Bun.file(path.join(ROOT, file)).text();
const last = (pairs: (readonly [string, string])[], property: string) => pairs.findLast(([p]) => p === property)?.[1];

test("a version's note longer than its line breaks instead of running past its card", async () => {
  const kit = await sheet("packages/ui/src/styles/components.css");
  // "alerta confirmado15:15:57Brasília,link/ts/ação" ran past the version card's right edge in the file viewer's
  // versions. break-word, not anywhere: no box sizes itself differently for it.
  expect(last(declarations(kit, ".ac-navcard"), "overflow-wrap")).toBe("break-word");
  // The wiki's versions and how a request ended in its card (an agent's quoted reason, a long answer): text in a flex
  // row, which only anywhere lets shrink below its longest word.
  const wiki = await sheet("apps/web/src/pages/wiki.css");
  const request = await sheet("apps/web/src/components/request-card.css");
  expect(last(declarations(wiki, ".wiki-history__item"), "overflow-wrap")).toBe("anywhere");
  expect(last(declarations(request, ".rq__result-line"), "overflow-wrap")).toBe("anywhere");
  // A toast's names and titles (a setor someone named) ran under its × and past its edge.
  expect(last(declarations(kit, ".ac-toast__text"), "overflow-wrap")).toBe("break-word");
  // Not the whole app: a word in an already squeezed box would break letter by letter.
  expect(last(declarations(kit, "body"), "overflow-wrap")).toBeUndefined();
});
