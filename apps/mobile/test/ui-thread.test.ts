import { expect, test } from "bun:test";
import { files, read } from "../../web/test/ratchet";

const SOURCES = files("apps/mobile/src/**/*.{ts,tsx}").map((path) => ({ path, text: read(path) }));

/** The text from the bracket at `at` to the one that closes it. */
function closed(text: string, at: number) {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if ("({[".includes(text.charAt(i))) depth++;
    else if (")}]".includes(text.charAt(i)) && --depth === 0) return text.slice(at, i + 1);
  }
  return text.slice(at);
}

/** The functions a file declares, and whether each opens with the worklet directive. */
const DECLARED = /^(?:export )?(?:async )?(?:function (\w+)[^(\n]*|const (\w+) = (?:async )?)\(/gm;
const functionsOf = (text: string) =>
  [...text.matchAll(DECLARED)].flatMap((m) => {
    const params = m.index + m[0].length - 1;
    const after = text.slice(params + closed(text, params).length);
    if (m[2] && !/^(?::[^=]+)? =>/.test(after)) return [];
    const body = after.replace(/^: \{[^}]*\}/, "");
    return [{ name: (m[1] ?? m[2]) as string, worklet: /^[^{]*\{\s*(?:\/\/[^\n]*\n\s*)*"worklet"/.test(body) }];
  });

/** What runs on the UI thread in a file: each worklet's body, and what Reanimated's hooks are handed. */
const HOOKS =
  /\b(?:useAnimated(?:Style|Props|Reaction|ScrollHandler)|useDerivedValue|useFrameCallback)(?:<[^(\n]*>)?\(/g;
const onUiThread = (text: string) => [
  ...[...text.matchAll(/\{\s*"worklet"/g)].map((m) => closed(text, m.index)),
  ...[...text.matchAll(HOOKS)].map((m) => closed(text, m.index + m[0].length - 1)),
];

test("what runs on the UI thread calls only worklets: a plain function of the app's crashes it there", () => {
  const declared = SOURCES.map(({ path, text }) => ({ path, text, functions: functionsOf(text) }));
  const worklets = new Set(declared.flatMap((s) => s.functions.filter((f) => f.worklet).map((f) => f.name)));
  const plain = new Set(declared.flatMap((s) => s.functions.map((f) => f.name)).filter((name) => !worklets.has(name)));
  // It reads the app: it finds the worklets there are.
  expect(worklets.size).toBeGreaterThan(100);
  const calls = declared.flatMap(({ path, text, functions }) => {
    const imported = [
      ...text.matchAll(/^import \{([^}]*)\} from "[.@]\/?(?!shopify|expo|legendapp|tanstack)[^"]*"/gm),
    ].flatMap((m) => (m[1] ?? "").split(",").map((name) => name.trim()));
    const here = new Set([...imported, ...functions.map((f) => f.name)].filter((name) => plain.has(name)));
    return onUiThread(text)
      .flatMap((body) => [...body.matchAll(/(?<![.\w])(\w+)\(/g)].map((m) => m[1] as string))
      .filter((name) => here.has(name))
      .map((name) => `${path}: ${name}`);
  });
  expect(calls).toEqual([]);
});

test("nobody writes where the keyboard stands but its library, or zeros once it is gone: the dock floated over the keys", () => {
  const writes = SOURCES.flatMap(({ path, text }) =>
    [...text.matchAll(/^.*\bkeyboard\w*\.(?:height|progress)\.(?:value = |set\()(?!0\b).*$/gm)].map(
      (m) => `${path}: ${m[0].trim()}`,
    ),
  );
  expect(writes).toEqual([]);
});
