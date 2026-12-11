// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2 } from "../engine/types";

export interface Rect {
  lo: Vec2;
  hi: Vec2;
}

export const rectOf = ([a, b]: [Vec2, Vec2]): Rect => ({ lo: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], hi: [Math.max(a[0], b[0]), Math.max(a[1], b[1])] });

export const inRect = ({ lo, hi }: Rect, p: Vec2): boolean => p[0] >= lo[0] && p[0] <= hi[0] && p[1] >= lo[1] && p[1] <= hi[1];

/**
 * A rectangle dragged leftwards on screen catches what it crosses, rightwards only what lies wholly
 * inside: the habit of the other mainstream modeller, the reference offering both rules.
 */
export const crossingDrag = (from: Vec2, to: Vec2): boolean => to[0] < from[0];

function segmentsMeet(p: Vec2, q: Vec2, r: Vec2, s: Vec2): boolean {
  const side = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = side(r, s, p);
  const d2 = side(r, s, q);
  const d3 = side(p, q, r);
  const d4 = side(p, q, s);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Whether a polyline lies wholly inside the rectangle, or with `crossing` touches it anywhere. */
export function polylineInBox(polyline: readonly Vec2[], rect: Rect, crossing: boolean): boolean {
  if (polyline.length === 0) return false;
  if (!crossing) return polyline.every((p) => inRect(rect, p));
  if (polyline.some((p) => inRect(rect, p))) return true;
  const { lo, hi } = rect;
  const corners: Vec2[] = [lo, [hi[0], lo[1]], hi, [lo[0], hi[1]]];
  for (let k = 0; k + 1 < polyline.length; k += 1) {
    for (let side = 0; side < 4; side += 1) if (segmentsMeet(polyline[k]!, polyline[k + 1]!, corners[side]!, corners[(side + 1) % 4]!)) return true;
  }
  return false;
}

function insidePolygon(at: Vec2, polygon: readonly Vec2[]): boolean {
  let inside = false;
  for (let k = 0, j = polygon.length - 1; k < polygon.length; j = k++) {
    const [a, b] = [polygon[k]!, polygon[j]!];
    if (a[1] > at[1] !== b[1] > at[1] && at[0] < ((b[0] - a[0]) * (at[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function nearLoop(p: Vec2, loop: readonly Vec2[], tolerance: number): boolean {
  for (let k = 0; k < loop.length; k += 1) {
    const [a, b] = [loop[k]!, loop[(k + 1) % loop.length]!];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length));
    if (Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]) <= tolerance) return true;
  }
  return false;
}

/** The curves bounding the innermost closed region that holds `at`, its holes' included; empty outside every region. */
export function regionBoundary(regions: readonly { outer: Vec2[]; holes: Vec2[][] }[], curves: readonly { id: number; polyline: Vec2[] }[], at: Vec2, tolerance: number): number[] {
  const holding = regions.filter((region) => insidePolygon(at, region.outer) && !region.holes.some((hole) => insidePolygon(at, hole)));
  if (holding.length === 0) return [];
  const area = (loop: readonly Vec2[]) => Math.abs(loop.reduce((sum, p, k) => sum + p[0] * loop[(k + 1) % loop.length]![1] - loop[(k + 1) % loop.length]![0] * p[1], 0));
  const region = holding.reduce((best, other) => (area(other.outer) < area(best.outer) ? other : best));
  const loops = [region.outer, ...region.holes];
  return curves.filter((curve) => curve.polyline.length > 0 && loops.some((loop) => curve.polyline.every((p) => nearLoop(p, loop, tolerance)))).map((curve) => curve.id);
}
