import { expect, test } from "bun:test";
import path from "node:path";
import { atRule, declarations, topLevel } from "./built-css";

const ROOT = path.join(import.meta.dir, "../../..");
const read = (file: string) => Bun.file(path.join(ROOT, file)).text();
const last = (sheet: string, selector: string, property: string) =>
  declarations(sheet, selector)
    .filter(([p]) => p === property)
    .at(-1)?.[1];

test("a toast arriving or leaving never moves or resizes the ones shown: each stands on the foot, lifted by transform", async () => {
  const kit = await read("packages/ui/src/styles/components.css");
  const top = topLevel(kit);
  // The stack takes no room of its own: no flex column whose height or width follows its toasts.
  expect(last(top, ".ac-toasts", "height")).toBe("0");
  expect(last(top, ".ac-toasts", "display")).toBeUndefined();
  expect(last(top, ".ac-toasts", "width")).toBe("min(420px, calc(100% - 32px))");
  expect(last(top, ".ac-toast", "position")).toBe("absolute");
  expect(last(top, ".ac-toast", "bottom")).toBe("0");
  expect(last(top, ".ac-toast", "right")).toBe("0");
  // Each at its own width, never stretched to a wider neighbour's (a phone's toasts take the row).
  expect(last(top, ".ac-toast", "left")).toBeUndefined();
  expect(last(atRule(kit, "@media (max-width: 640px)"), ".ac-toast", "left")).toBe("0");
  expect(last(top, ".ac-toast", "transform")).toBe("translateY(var(--toast-lift))");
  // The entrance and the exit keep the lift, or a toast entering over others would rise from the foot.
  const motion = atRule(kit, "@media (prefers-reduced-motion: no-preference)");
  expect(last(atRule(motion, "@starting-style"), ".ac-toast", "transform")).toBe(
    "translateY(calc(var(--toast-lift) + 8px))",
  );
  expect(last(motion, ".ac-toast[data-leaving]", "transform")).toBe("translateY(calc(var(--toast-lift) + 4px))");
  // Lifted over the newer toasts under it, oldest first: their heights and a gap each.
  const { toastLifts } = await import("@/lib/toast");
  expect(toastLifts([76, 104, 52])).toEqual([
    { y: 156, n: 2 },
    { y: 52, n: 1 },
    { y: 0, n: 0 },
  ]);
  expect(toastLifts([])).toEqual([]);
});

test("a toast given no tone is a done confirmation, green like the phone's, never the informational blue", async () => {
  const { createToastStore } = await import("@/lib/toast");
  const store = createToastStore();
  store.show("Link copiado");
  store.show("Pedido enviado", "info");
  expect(store.get().map((x) => x.tone)).toEqual(["success", "info"]);
});
