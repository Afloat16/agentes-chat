import { describe, expect, test } from "bun:test";
import { LOGO_PLATES } from "@agenteschat/ui/org-logo";

/** The first run's own CSS (ADR 0265: `layer/first-run/`), and the app's shared one. */
const firstRunCss = () => Bun.file(new URL("../src/layer/first-run/first-run.css", import.meta.url).pathname).text();
const ruleIn = (css: string) => (selector: string) => css.split(`\n${selector} {`)[1]?.split("}")[0];

describe("The first run's frame (ADR 0265 §3)", () => {
  test("the sky behind the whole window, the step on a card in its middle, scrolling when the window is short", async () => {
    const rule = ruleIn(await firstRunCss());
    expect(rule(".dk-first__sky")).toContain("position: absolute;");
    expect(rule(".dk-first__sky")).toContain("inset: 0;");
    expect(rule(".dk-first__stage")).toContain("overflow-y: auto;");
    expect(rule(".dk-first__card")).toContain("margin: auto 0;");
    expect(rule(".dk-first__card")).toContain("background: var(--raised);");
    // The actions are the card's last row: no hairline of their own across the window.
    expect(rule(".dk-flow__foot")).not.toContain("border-top");
  });
});

test("an organization's logo shows whole, on the web's plate: only where the surface would hide its ink", async () => {
  const css = await Bun.file(new URL("../src/styles.css", import.meta.url).pathname).text();
  const rule = (selector: string) => css.split(`\n${selector} {`)[1]?.split("}")[0] ?? "";
  expect(rule(".dk-org--logo")).toContain("object-fit: contain;");
  expect(rule(".dk-org--logo")).toContain("background: none;");
  expect(rule('.dk-org--logo[data-ink="light"]')).toContain(`background: ${LOGO_PLATES.lightInk};`);
  expect(rule('[data-theme="dark"] .dk-org--logo')).toContain(`background: ${LOGO_PLATES.darkInk};`);
  expect(rule('[data-theme="dark"] .dk-org--logo[data-ink="light"]')).toContain("background: none;");
});

describe("This Mac is the kit's dialog (DK-02, DK-09)", () => {
  const src = (path: string) => Bun.file(new URL(`../src/${path}`, import.meta.url).pathname).text();
  const thisMac = [
    "Access",
    "Accounts",
    "Activity",
    "Advanced",
    "AlwaysOn",
    "AppSettings",
    "fixes",
    "Folders",
    "Overview",
    "Server",
    "Servers",
    "Settings",
    "SettingsSearch",
    "ThisMac",
    "Tools",
    "Updates",
  ];

  test("its sections use the kit's Section and SettingRow, never the desktop's own rows, cards or captions", async () => {
    for (const name of thisMac) {
      const tsx = await src(`layer/settings/${name}.tsx`);
      expect({ name, own: tsx.match(/\b(PrefRow|CardTitle|PrefHead)\b|dk-crow|dk-card\b/g) ?? [] }).toEqual({
        name,
        own: [],
      });
    }
  });

  test("its sheet sets no spacing in raw px: every gap, padding and margin is a token", async () => {
    const css = (await src("layer/settings/settings.css")).replace(/\/\*[\s\S]*?\*\//g, "");
    const raw = [...css.matchAll(/(?:padding|margin|gap)[a-z-]*\s*:\s*[^;]*\d+px/g)].map((m) => m[0]);
    expect(raw).toEqual([]);
  });
});
