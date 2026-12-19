import { describe, expect, test } from "bun:test";
import { edgeStrengths, edgeWash, GLASS_WASH, glassGround } from "../../src/ui/edge-blur";

describe("the conversation's soft edge under the bar and the field", () => {
  test("the mask stays strong behind the status bar and fades through the name without a step at the bar", () => {
    // iPhone with a 59pt status bar, 54pt navigation bar, name down to 139pt, 8pt gap and 44pt fade.
    const band = 191;
    const mask = edgeStrengths("top", 59 / band);
    const at = (y: number) => mask[Math.round((y / band) * (mask.length - 1))] ?? -1;
    expect(at(0)).toBe(1);
    expect(at(59)).toBe(1);
    expect(at(85)).toBeGreaterThan(0.95);
    expect(at(113)).toBeGreaterThan(0.5);
    expect(at(139)).toBeLessThan(0.3);
    expect(at(170)).toBeLessThan(1 / 255);
    expect(at(band)).toBe(0);
    for (let i = 1; i < mask.length; i++) {
      const drop = (mask[i - 1] ?? 0) - (mask[i] ?? 0);
      expect(drop).toBeGreaterThanOrEqual(0);
      expect(drop).toBeLessThan(0.11);
    }
  });

  test("a rotated screen and the field over wallpaper fade to clear on the reading side", () => {
    for (const hold of [-1, 0, 0.2, 0.4, 2]) {
      const top = edgeStrengths("top", hold);
      const bottom = edgeStrengths("bottom", hold);
      expect([top[0], top.at(-1)]).toEqual([1, 0]);
      expect([bottom[0], bottom.at(-1)]).toEqual([0, 1]);
      expect([...top, ...bottom].every((alpha) => alpha >= 0 && alpha <= 1)).toBe(true);
    }
  });

  test("the wash is strongest on the edge, still strong where it holds and gone at the band's far end", () => {
    const top = edgeWash("top", 0.4);
    expect(top.locations).toEqual([0, 0.4, 1]);
    expect(top.alphas[0]).toBeGreaterThan(top.alphas[1]);
    expect(top.alphas[1]).toBeGreaterThan(0.7);
    expect(top.alphas[2]).toBe(0);
    // The bottom is the same band upside down: the gradient still runs from the band's top.
    const bottom = edgeWash("bottom", 0.4);
    expect(bottom.locations).toEqual([0, 0.6, 1]);
    expect(bottom.alphas).toEqual([top.alphas[2], top.alphas[1], top.alphas[0]]);
  });

  test("a hold past the band never leaves the wash no room to fade out", () => {
    expect(edgeWash("top", 2).locations[1]).toBe(0.9);
    expect(edgeWash("top", -1).locations[1]).toBe(0);
  });
});

describe("the ground under the message field's glass on a plain page", () => {
  // A one-line field (50) under its box's top room (6), over a 34pt home indicator, the ground 32 over the box.
  const lead = 32;
  const foot = 34;
  const band = lead + 6 + 50 + foot;

  test("the blur is whole from the box's top down, so a message under the glass reads as color, never words", () => {
    const { hold } = glassGround(band, lead, foot);
    const mask = edgeStrengths("bottom", hold);
    const at = (y: number) => mask[Math.round((y / band) * (mask.length - 1))] ?? -1;
    expect(at(0)).toBe(0);
    expect(at(lead / 2)).toBeGreaterThan(0.2);
    expect(at(lead / 2)).toBeLessThan(0.8);
    for (let y = lead + 1; y <= band; y += 4) expect(at(y)).toBeGreaterThan(0.97);
  });

  test("the wash stays light behind the field, for the glass to show what passes, and is the page at the foot", () => {
    const { alphas, locations } = glassGround(band, lead, foot);
    expect(alphas).toEqual([0, GLASS_WASH.field, GLASS_WASH.field, GLASS_WASH.foot]);
    expect(locations[1]).toBeCloseTo(lead / band);
    expect(locations[2]).toBeCloseTo(1 - foot / band);
    expect(locations[3]).toBe(1);
    // Light behind the field (the old ground held the page's color at 0.79 and more through it: a flat white plate).
    expect(GLASS_WASH.field).toBeLessThanOrEqual(0.4);
    expect(GLASS_WASH.foot).toBeGreaterThan(0.8);
  });

  test("with the working line right over the box the ground starts at its top, and a taller field keeps the foot", () => {
    const flush = glassGround(6 + 50 + foot, 0, foot);
    expect(flush.locations.slice(0, 2)).toEqual([0, 0]);
    expect(edgeStrengths("bottom", flush.hold).at(-1)).toBe(1);
    const tall = glassGround(lead + 6 + 140 + foot, lead, foot);
    expect((tall.locations[2] ?? 0) * (lead + 6 + 140 + foot)).toBeCloseTo(lead + 6 + 140);
  });

  test("the stops always run down the band, even before it is laid out", () => {
    for (const [b, l, f] of [
      [0, 32, 34],
      [10, 32, 34],
      [40, 0, 80],
      [band, lead, foot],
    ] as const) {
      const { locations, hold } = glassGround(b, l, f);
      for (let i = 1; i < locations.length; i++) expect(locations[i]).toBeGreaterThanOrEqual(locations[i - 1] ?? 0);
      expect(locations[0]).toBe(0);
      expect(locations.at(-1)).toBe(1);
      expect(hold).toBeGreaterThan(0);
      expect(hold).toBeLessThanOrEqual(1);
    }
  });
});
