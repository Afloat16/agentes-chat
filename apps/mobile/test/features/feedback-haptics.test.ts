import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

test("the send tap answers in its own frame; the send follows on the next", () => {
  const composer = src("ui/Composer.tsx");
  const send = composer.slice(
    composer.indexOf("  const send = (how: SendHow) => {"),
    composer.indexOf("  const wasTaught = "),
  );
  // Emptied first, then the send scheduled: the conversation's redraw never holds the field and the button back.
  expect(send).toMatch(
    /clear\(\);\s*const joining = working \? how : "join";\s*requestAnimationFrame\(\(\) => onSend\(value, joining\)\);/,
  );
  // On iOS the press gives the haptic before it sends; Material's sends play none on Android. A hold gives its own
  // firm one on both.
  expect(composer).toMatch(/if \(has\) \{\s*if \(!ANDROID\) haptics\.light\(\);/);
  expect(composer).toMatch(/const holdNow = \(\) => \{\s*haptics\.firm\(\);/);
});
