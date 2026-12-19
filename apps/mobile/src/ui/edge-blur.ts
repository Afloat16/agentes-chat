export type Edge = "top" | "bottom";

/**
 * The alpha mask applied directly to a single iOS material. The status bar stays blurred, then the effect
 * tapers through the title and reaches zero before the band's end. UIKit interpolates the samples in one
 * gradient. Both ends of the curve are flat so a message passing the name has no visible cutoff.
 */
export function edgeStrengths(edge: Edge, hold: number): number[] {
  const at = Math.min(0.9, Math.max(0, hold));
  const start = edge === "top" ? at + (1 - at) * 0.14 : at;
  const end = edge === "top" ? at + (1 - at) * 0.82 : 1;
  const samples = 32;
  const strengths = Array.from({ length: samples + 1 }, (_, i) => {
    const t = Math.min(1, Math.max(0, (i / samples - start) / (end - start)));
    return 1 - t * t * (3 - 2 * t);
  });
  return edge === "top" ? strengths : strengths.reverse();
}

/** A wash's stops: the page's color at each alpha, at each location (a share of the band, from its top down). */
export interface Wash {
  alphas: readonly [number, number, ...number[]];
  locations: readonly [number, number, ...number[]];
}

/**
 * The page's color over the blur, at `edgeAlpha` on the edge, still strong at `hold` (a share of the band: the status
 * bar at the top, the field's foot at the bottom) and gone at the band's far end, so what passes under a bar's items
 * reads as color only and the conversation comes back clear past it. `locations` run from the band's top down, as the
 * gradient draws them, whichever its edge.
 */
export function edgeWash(
  edge: Edge,
  hold: number,
  edgeAlpha = 0.92,
): { alphas: [number, number, number]; locations: [number, number, number] } {
  const at = Math.min(0.9, Math.max(0, hold));
  const held = edgeAlpha * 0.86;
  return edge === "top"
    ? { alphas: [edgeAlpha, held, 0], locations: [0, at, 1] }
    : { alphas: [0, held, edgeAlpha], locations: [0, 1 - at, 1] };
}

/**
 * How light the page's color stays over the blur behind the message field's glass (`field`), and how strong it gets at
 * the screen's foot, under the field (`foot`): light enough behind the field for the glass to show what passes under
 * it as color (on the page's own color alone it read as a flat white plate), strong at the foot so the home
 * indicator's strip stays the page.
 */
export const GLASS_WASH = { field: 0.3, foot: 0.85 } as const;

/**
 * The ground under the message field when the field is Liquid Glass on a plain page (`DockBox`), in points: `band` is
 * the ground's height, `lead` how far it reaches over the box's top, `foot` the box's room under the field (the home
 * indicator's). The blur comes in over `lead` and is whole from the box's top down (`hold`, for `edgeStrengths`), so a
 * message passing under the field reads as color, never as words behind the words being typed; the wash
 * (`GLASS_WASH`) comes in over the same `lead`, stays light down to the foot, then grows to its strongest at the
 * band's end.
 */
export function glassGround(
  band: number,
  lead: number,
  foot: number,
  wash: { field: number; foot: number } = GLASS_WASH,
): { hold: number } & Wash {
  const top = band > 0 ? Math.min(0.9, Math.max(0, lead / band)) : 0;
  const low = band > 0 ? Math.min(1, Math.max(top, 1 - foot / band)) : 1;
  return {
    hold: 1 - top,
    alphas: [0, wash.field, wash.field, wash.foot],
    locations: [0, top, low, 1],
  };
}
