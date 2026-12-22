import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// No renderer for the phone's components in these tests: what only the source can say is read from it.
const src = (file: string) => readFileSync(join(import.meta.dir, "../../src/features", file), "utf8");
/** A function's body, from its name to the next top-level function. */
const fn = (text: string, name: string) => {
  const start = text.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = text.indexOf("\nfunction ", start + 1);
  return text.slice(start, end < 0 ? undefined : end);
};
/** A style's one-line body. */
const style = (text: string, name: string) => text.match(new RegExp(`\\n  ${name}: \\{([^}]*)\\}`))?.[1] ?? "";

describe("code and charts in a message", () => {
  test("charts of several series draw every one, each in its own tone, as the web does", () => {
    const chart = src("chat/ChartCard.tsx");
    const line = fn(chart, "Line");
    // Every line on one shared scale, named in a legend: none dropped after the first.
    expect(line).toContain("seriesLinePoints(");
    expect(line).toContain("<SeriesLegend");
    expect(line).not.toContain("linePoints(values");
    const bars = fn(chart, "SeriesBars");
    expect(bars).toContain("seriesTone(slices, k, spec.series.length)");
    expect(bars).not.toContain("(k * 2) % slices.length");
    // A stack's total sits on its stack, and only its free end is rounded.
    expect(bars).toContain("corners(b.end)");
    expect(style(chart, "columnTotal")).toContain('position: "absolute"');
  });
});
