import { expect, test } from "bun:test";
import { jsxTags } from "../../web/test/jsx-scan";
import { files, read } from "../../web/test/ratchet";

/** The app's own files, by path, with their text. */
const sources = new Map(files("apps/mobile/{src,app}/**/*.{ts,tsx}").map((path) => [path, read(path)]));
const where = (test: (code: string, path: string) => boolean) =>
  [...sources].filter(([path, code]) => test(code, path)).map(([path]) => path.replace("apps/mobile/", ""));

const FIELDS = [
  "TextInput",
  "TextArea",
  "InputField",
  "GroupedTextField",
  "AuthField",
  "PasteField",
  "Input",
  "TypeBar",
];
/** What a field holds or is called, read off its `value`, label or placeholder, or the helper that spreads them. */
const SECRET =
  /(?:value=\{|abel=\{|placeholder=\{|\.\.\.text\()[^}]*(?:secret|password|token|apiKey|accessKey|pasteLabel)/i;
/** The names of a tag's own props: what is inside their braces is left out. */
const propNames = (props: string): string => {
  const outer = props.replace(/\{[^{}]*\}/g, "");
  return outer === props ? props : propNames(outer);
};

test("a field that takes a secret hides what is typed in it", () => {
  const fields = [...sources].flatMap(([path, code]) =>
    FIELDS.flatMap((tag) => jsxTags(code, tag)).map(({ props }) => ({
      path: path.replace("apps/mobile/src/", ""),
      secret: SECRET.test(props),
      hidden: /\b(?:secureTextEntry|secret)\b/.test(propNames(props)),
    })),
  );
  expect(fields.filter((field) => field.secret && !field.hidden)).toEqual([]);
  // Hidden too, though their words don't say what they take: a new one is added here, and none stops hiding unseen.
  expect(fields.filter((field) => field.hidden && !field.secret).map((field) => field.path)).toEqual([
    "features/ai/AddAccount.tsx",
    "features/ai/AgentKeyScreen.tsx",
    "features/ai/AiAccountsScreen.tsx",
    "features/ai/ConnectAiSteps.tsx",
    "features/ai/parts.tsx",
    "features/computer/AgentScreen.tsx",
    "features/connectors/ConnectForm.tsx",
    "features/connectors/PluginFlow.tsx",
    "features/connectors/PluginFlow.tsx",
    "features/connectors/RequestHeaders.tsx",
    "features/vault/VaultConnectScreen.tsx",
    "ui/auth/PasswordField.tsx",
  ]);
});

test("the iPhone's widgets are loaded by the iPhone's files alone: Android has nothing behind them", () => {
  const imports = (path: string, name: string) =>
    new RegExp(`(?:from |import\\(|require\\()"[^"]*${name}"`).test(sources.get(path) ?? "");
  const loads = [...sources.keys()].filter((path) => imports(path, "expo-widgets"));
  // A file that loads them and isn't an iPhone's own is itself loaded only by one that is.
  const shared = loads.filter((path) => !path.includes(".ios."));
  const loaders = shared.flatMap((path) => {
    // A route is loaded by the router, with no import to find.
    if (path.startsWith("apps/mobile/app/")) return [path];
    const name = path.replace(/^.*\//, "/").replace(/\.tsx?$/, "");
    return [...sources.keys()].filter((from) => imports(from, name) && !from.includes(".ios."));
  });
  expect(loads.length).toBeGreaterThan(0);
  expect(loaders).toEqual([]);
});

test("no face draws itself again on each frame: only a routine's pixels do, a few times a second", () => {
  expect(where((code) => code.includes("useFrameTime("))).toEqual([
    "src/agent/live.tsx",
    "src/features/routines/RunPixels.tsx",
  ]);
});

test("each piece of work with no screen of its own is mounted by the app", () => {
  const works = where((code, path) => code.includes(`export function ${path.match(/(\w+Work)\.tsx$/)?.[1]}(`));
  expect(works.length).toBeGreaterThan(1);
  const idle = works.filter((path) => {
    const name = path.replace(/^.*\/|\.tsx$/g, "");
    return where((code, from) => !from.endsWith(path) && jsxTags(code, name).length > 0).length === 0;
  });
  expect(idle).toEqual([]);
});
