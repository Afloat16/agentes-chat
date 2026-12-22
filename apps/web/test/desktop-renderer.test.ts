import { afterEach, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { setWindowSeen, sight, watchSight } from "@agenteschat/ui";
import { desktopRenderer, desktopReportTags, followWindowSeen } from "@/lib/desktop";
import { atRule } from "./built-css";
import { read } from "./ratchet";
import { declaredFor, type Pseudo } from "./styles";

const app = (bridge: object | undefined) => {
  (window as { __agentesDesktop?: object }).__agentesDesktop = bridge;
};

afterEach(() => app(undefined));

test("the renderer the app says it paints with; Linux apps that don't say painted on the CPU", () => {
  expect(desktopRenderer()).toBeNull();
  app({ platform: "linux", renderer: "gpu" });
  expect(desktopRenderer()).toBe("gpu");
  app({ platform: "linux", renderer: "cpu" });
  expect(desktopRenderer()).toBe("cpu");
  app({ platform: "linux" });
  expect(desktopRenderer()).toBe("cpu");
  app({ platform: "mac" });
  expect(desktopRenderer()).toBe("gpu");
  app({ platform: "windows", renderer: "something else" });
  expect(desktopRenderer()).toBe("gpu");
});

test("error reports carry how the app draws, from the app's own facts only", () => {
  expect(desktopReportTags()).toEqual({});
  app({ platform: "mac", renderer: "gpu", system: null });
  expect(desktopReportTags()).toEqual({ desktop_renderer: "gpu" });
  app({
    platform: "linux",
    renderer: "cpu",
    system: {
      distro: "Ubuntu 26.04 LTS",
      session: "wayland (GNOME)",
      webkit: "2.50.4",
      gpu: "",
      renderer: "cpu",
      bundle: "AppImage",
      odd: 3,
    },
  });
  expect(desktopReportTags()).toEqual({
    desktop_renderer: "cpu",
    desktop_distro: "Ubuntu 26.04 LTS",
    desktop_session: "wayland (GNOME)",
    desktop_webkit: "2.50.4",
    desktop_bundle: "AppImage",
  });
});

test("a Windows app says when its window can be seen; one that doesn't is out of sight without the focus", () => {
  const focus = spyOn(document, "hasFocus").mockReturnValue(false);
  const stop = watchSight();
  const page = window as { __agentesSeen?: (seen: boolean) => void };
  try {
    app({ platform: "mac" });
    followWindowSeen();
    expect(page.__agentesSeen).toBeUndefined();
    expect(sight()).toBe("away");
    app({ platform: "windows" });
    followWindowSeen();
    expect(sight()).toBe("hidden");
    app({ platform: "windows", seen: true });
    followWindowSeen();
    page.__agentesSeen?.(true);
    expect(sight()).toBe("away");
    page.__agentesSeen?.(false);
    expect(sight()).toBe("hidden");
  } finally {
    setWindowSeen(true);
    delete page.__agentesSeen;
    stop();
    focus.mockRestore();
  }
});

const decided = (el: Element, property: string, pseudo?: Pseudo) =>
  declaredFor(el, read("apps/web/src/desktop.css"), property, pseudo);
const PARTS = [undefined, ":before", ":after"] as const;

/** An element inside a themed page whose <html> carries `data`. */
const inPage = (data: Record<string, string>) => {
  const doc = document.implementation.createHTMLDocument();
  Object.assign(doc.documentElement.dataset, data);
  doc.body.innerHTML = '<div data-theme="light"><p></p></div>';
  return { theme: doc.querySelector("[data-theme]") as Element, el: doc.querySelector("p") as Element };
};

test("painted on the CPU, glass is solid and nothing blurs or loops; on the GPU both stay", () => {
  const cpu = inPage({ desktopRenderer: "cpu" });
  const gpu = inPage({ desktopRenderer: "gpu" });
  expect(decided(cpu.theme, "--glass")).toContain("--glass-solid");
  expect(decided(gpu.theme, "--glass")).toBeUndefined();
  for (const part of PARTS)
    for (const [property, off] of [
      ["backdrop-filter", "none"],
      ["-webkit-backdrop-filter", "none"],
      ["animation-iteration-count", "1"],
    ] as const) {
      expect([part, property, decided(cpu.el, property, part)]).toEqual([part, property, off]);
      expect([part, property, decided(gpu.el, property, part)]).toEqual([part, property, undefined]);
    }
});

test("Drive previews appear at once on the CPU and keep their entrance on the GPU and the web", () => {
  const css = readFileSync(path.join(import.meta.dir, "../src/pages/drive.css"), "utf8");
  const motion = new window.CSSStyleSheet();
  motion.replaceSync(atRule(css, "@media (prefers-reduced-motion: no-preference)"));
  const animates = (renderer?: "cpu" | "gpu") => {
    const doc = document.implementation.createHTMLDocument();
    if (renderer) doc.documentElement.dataset.desktopRenderer = renderer;
    const group = doc.createElement("section");
    group.className = "drive-group";
    doc.body.append(group);
    return [...motion.cssRules].some(
      (rule) => rule instanceof window.CSSStyleRule && rule.style.animation && group.matches(rule.selectorText),
    );
  };
  expect(animates()).toBe(true);
  expect(animates("gpu")).toBe(true);
  expect(animates("cpu")).toBe(false);
});

test("out of sight, endless loops end their round; behind another window or merely idle, they keep going", () => {
  const rounds = (sight: string) => PARTS.map((p) => decided(inPage({ sight }).el, "animation-iteration-count", p));
  expect(rounds("hidden")).toEqual(["1", "1", "1"]);
  for (const sight of ["seen", "idle", "away"]) expect(rounds(sight)).toEqual([undefined, undefined, undefined]);
});
