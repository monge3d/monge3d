// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2, Vec3 } from "../engine/types";
import { toUnits, type Units } from "../app/units";

/** A dragged value on its increment: Monge3D snaps handle drags, here to the whole millimetre or degree. */
export function snapHandle(value: number, step = 1): number {
  const snapped = step > 0 ? Math.round(value / step) * step : value;
  return Number(snapped.toFixed(6)) + 0;
}

/**
 * How far along an arrow the pointer has moved, in units of its direction: the pointer offset
 * projected on the arrow as drawn, `from` and `to` being the screen positions of its origin and
 * of origin plus direction. An arrow seen end-on cannot be dragged.
 */
export function dragAlong(from: Vec2, to: Vec2, dx: number, dy: number): number {
  const [sx, sy] = [to[0] - from[0], to[1] - from[1]];
  const squared = sx * sx + sy * sy;
  return squared < 1e-6 ? 0 : (dx * sx + dy * sy) / squared;
}

/**
 * Which way a distance arrow is drawn along its line for a value: backwards for a negative one, and
 * for zero when `backAtZero` (the Start limit of an extrusion).
 */
export function arrowSense(value: number, backAtZero = false): 1 | -1 {
  return value < 0 || (value === 0 && backAtZero) ? -1 : 1;
}

/**
 * The value a distance handle reaches from `base`, its value when taken, once the pointer has moved
 * `along` units along the arrow as drawn then. The arrow turns round as the value changes sign, so
 * `along` must be measured against the arrow taken, not the one drawn now: against the redrawn
 * arrow it changes sign at every step past zero and the value jumps from side to side.
 */
export function draggedDistance(base: number, along: number, backAtZero = false, step = 1): number {
  return snapHandle(base + arrowSense(base, backAtZero) * along, step);
}

/**
 * The increment a length handle snaps to, in the units of the part: the whole millimetre, or in a
 * part in inches the four decimals its lengths are shown with, a whole millimetre being no round
 * number of inches.
 */
export const lengthStep = (units: Units | undefined): number => (units === "in" ? 0.0001 : 1);

/** `draggedDistance` for a length field: `base` and `along` in millimetres, the value in the units of the part. */
export function draggedLength(base: number, along: number, units: Units | undefined, backAtZero = false): number {
  return draggedDistance(toUnits(base, units), toUnits(along, units), backAtZero, lengthStep(units));
}

/**
 * The signed angle in degrees from `from` to `to` about `axis` (right hand), both taken from a
 * point on the axis; `undefined` when either lies on it.
 */
export function angleAbout(axis: Vec3, from: Vec3, to: Vec3): number | undefined {
  const length = Math.hypot(...axis);
  if (length < 1e-12) return undefined;
  const n: Vec3 = [axis[0] / length, axis[1] / length, axis[2] / length];
  const flat = (v: Vec3): Vec3 => {
    const d = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    return [v[0] - d * n[0], v[1] - d * n[1], v[2] - d * n[2]];
  };
  const [a, b] = [flat(from), flat(to)];
  if (Math.hypot(...a) < 1e-9 || Math.hypot(...b) < 1e-9) return undefined;
  const cross: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return (Math.atan2(cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2], a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180) / Math.PI;
}

/** The box of the triangles of some ranges of a tessellation; null when they hold none. */
export function trianglesBox(positions: ArrayLike<number>, indices: ArrayLike<number>, ranges: { first: number; count: number }[]): { min: Vec3; max: Vec3 } | null {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { first, count } of ranges) {
    for (let k = first; k < first + count; k++) {
      const v = indices[k]!;
      for (let d = 0; d < 3; d++) {
        min[d] = Math.min(min[d]!, positions[3 * v + d]!);
        max[d] = Math.max(max[d]!, positions[3 * v + d]!);
      }
    }
  }
  return min[0] <= max[0] ? { min, max } : null;
}

/**
 * Where the distance handle of a whole body stands: the point of the support plane of its box that
 * `direction` points out of, in line with the centre, so that its tip, moved by the distance, lies
 * on the support plane of the body moved.
 */
export function boxSupport(box: { min: Vec3; max: Vec3 }, direction: Vec3): Vec3 {
  const centre = [0, 1, 2].map((k) => (box.min[k]! + box.max[k]!) / 2) as Vec3;
  const length = Math.hypot(...direction);
  if (length < 1e-12) return centre;
  const d = direction.map((value) => value / length) as Vec3;
  const reach = [0, 1, 2].reduce((sum, k) => sum + (Math.abs(d[k]!) * (box.max[k]! - box.min[k]!)) / 2, 0);
  return [0, 1, 2].map((k) => centre[k]! + d[k]! * reach + 0) as Vec3;
}

/**
 * Where a handle sits on a tessellated face: the area-weighted centre of its triangles and its
 * mean normal, from the shading normals so that the outward side is the one drawn lit.
 */
export function faceFrame(positions: ArrayLike<number>, normals: ArrayLike<number>, indices: ArrayLike<number>, first: number, count: number): { centre: Vec3; normal: Vec3 } | null {
  const centre: Vec3 = [0, 0, 0];
  const normal: Vec3 = [0, 0, 0];
  let area = 0;
  for (let k = first; k + 2 < first + count; k += 3) {
    const [i, j, l] = [indices[k]!, indices[k + 1]!, indices[k + 2]!];
    const p = (v: number): Vec3 => [positions[3 * v]!, positions[3 * v + 1]!, positions[3 * v + 2]!];
    const [a, b, c] = [p(i), p(j), p(l)];
    const [u, w] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]] as const;
    const s = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    area += s;
    for (let d = 0; d < 3; d++) {
      centre[d] = centre[d]! + (s * (a[d]! + b[d]! + c[d]!)) / 3;
      normal[d] = normal[d]! + (s * (normals[3 * i + d]! + normals[3 * j + d]! + normals[3 * l + d]!)) / 3;
    }
  }
  const length = Math.hypot(...normal);
  if (area < 1e-12 || length < 1e-12) return null;
  return { centre: [centre[0] / area, centre[1] / area, centre[2] / area], normal: [normal[0] / length, normal[1] / length, normal[2] / length] };
}

/**
 * A size that only makes sense above zero (a radius, a thickness, a diameter), dragged from `base`
 * by `along` millimetres on an arrow that does not turn round, `scale` being the change of the size
 * per millimetre dragged; in the units of the part, null where the drag would take it to zero.
 */
export function draggedSize(base: number, along: number, units: Units | undefined, scale = 1): number | null {
  const value = snapHandle(toUnits(base + scale * along, units), lengthStep(units));
  return value > 0 ? value : null;
}

/** The pitch of a pattern from a handle on its last instance: the drag is shared by the pitches before it. */
export function draggedPitch(base: number, along: number, count: number, units: Units | undefined): number {
  return draggedLength(base, along / Math.max(count - 1, 1), units);
}

/** The count of a pattern from a handle one pitch past its last instance: one more instance per pitch dragged, never below one. */
export function draggedCount(base: number, along: number, pitch: number): number {
  return Math.abs(pitch) < 1e-9 ? base : Math.max(1, base + Math.round(along / Math.abs(pitch)));
}

const unitOf = (v: Vec3): Vec3 | null => {
  const length = Math.hypot(...v);
  return length < 1e-9 ? null : (v.map((c) => c / length + 0) as Vec3);
};

/** Across the edge between two faces into the material, against their outward normals: where a blend eats in. */
export const intoCorner = (n1: Vec3, n2: Vec3): Vec3 | null => unitOf([-n1[0] - n2[0], -n1[1] - n2[1], -n1[2] - n2[2]]);

/** On the first of two faces away from the edge they share: the second's normal turned round and laid on the first. */
export function alongFace(n1: Vec3, n2: Vec3): Vec3 | null {
  const d = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
  return unitOf([d * n1[0] - n2[0], d * n1[1] - n2[1], d * n1[2] - n2[2]]);
}

/** A unit vector at right angles to `axis`. */
export function acrossOf(axis: Vec3): Vec3 {
  const side: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return unitOf([axis[1] * side[2] - axis[2] * side[1], axis[2] * side[0] - axis[0] * side[2], axis[0] * side[1] - axis[1] * side[0]]) ?? [1, 0, 0];
}

/** The point halfway along a polyline, by length. */
export function polylineMiddle(points: readonly Vec3[]): Vec3 {
  const lengths = points.slice(1).map((at, k) => Math.hypot(at[0] - points[k]![0], at[1] - points[k]![1], at[2] - points[k]![2]));
  let left = lengths.reduce((sum, each) => sum + each, 0) / 2;
  for (let k = 0; k < lengths.length; k++) {
    if (left <= lengths[k]! && lengths[k]! > 0) {
      const t = left / lengths[k]!;
      return [0, 1, 2].map((d) => points[k]![d]! + t * (points[k + 1]![d]! - points[k]![d]!)) as Vec3;
    }
    left -= lengths[k]!;
  }
  return points[0] ?? [0, 0, 0];
}

/** The direction of a polyline where it is halfway along, by length. */
export function polylineTangent(points: readonly Vec3[]): Vec3 | null {
  const middle = polylineMiddle(points);
  let best: Vec3 | null = null;
  let nearest = Infinity;
  for (let k = 1; k < points.length; k++) {
    const [a, b] = [points[k - 1]!, points[k]!];
    const along = unitOf([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    if (!along) continue;
    const gap = Math.hypot(middle[0] - (a[0] + b[0]) / 2, middle[1] - (a[1] + b[1]) / 2, middle[2] - (a[2] + b[2]) / 2);
    if (gap < nearest) [best, nearest] = [along, gap];
  }
  return best;
}

/**
 * The arc of an angular handle about a line: the foot of `point` on the line (`origin`, `direction`)
 * and the radial from the foot to a point on the arc, at least `minReach` long; when `point` is on
 * the line the radial is any vector across it.
 */
export function arcAbout(origin: Vec3, direction: Vec3, point: Vec3, minReach: number): { foot: Vec3; axis: Vec3; radial: Vec3 } | null {
  const axis = unitOf(direction);
  if (!axis) return null;
  const relative: Vec3 = [point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]];
  const along = relative[0] * axis[0] + relative[1] * axis[1] + relative[2] * axis[2];
  const foot: Vec3 = [origin[0] + along * axis[0], origin[1] + along * axis[1], origin[2] + along * axis[2]];
  const off: Vec3 = [relative[0] - along * axis[0], relative[1] - along * axis[1], relative[2] - along * axis[2]];
  const length = Math.hypot(...off);
  const side = length < 1e-6 ? acrossOf(axis) : off;
  const scale = Math.max(minReach, length) / Math.hypot(...side);
  return { foot, axis, radial: [side[0] * scale, side[1] * scale, side[2] * scale] };
}

/** The angular pitch of a circular pattern from a handle on its last instance: the turn is shared by the pitches before it. */
export function draggedAnglePitch(base: number, turn: number, count: number): number {
  return snapHandle(base + turn / Math.max(count - 1, 1));
}

/**
 * An angle field that is `scale` times the angle the sphere sweeps (an included angle is twice the
 * half angle drawn), kept strictly between 0 and `limit`; null where the drag would leave that.
 */
export function draggedBoundedAngle(base: number, turn: number, scale: number, limit: number): number | null {
  const value = snapHandle(base + scale * turn);
  return value > 0 && value < limit ? value : null;
}

/** The rho of a conic blend from an arrow as long as its radius: the drag is a fraction of the radius, on hundredths, kept inside (0, 1). */
export function draggedRho(base: number, along: number, radius: number): number | null {
  if (!(radius > 0)) return null;
  const value = snapHandle(base + along / radius, 0.01);
  return value > 0 && value < 1 ? value : null;
}

/**
 * Where the value boxes of the handles go, top left corner in pixels, so that none covers another or
 * the foot of its own handle. A box stands beyond the tip along the handle's screen direction
 * (`dir`, from its origin to its tip; zero for a sphere on an arc, which gets the usual corner), and
 * one that would cover an earlier box is stacked below it.
 */
export function placeValueBoxes(items: { tip: Vec2; dir: Vec2; size: Vec2 }[], gap = 3): Vec2[] {
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  return items.map(({ tip, dir, size }) => {
    const length = Math.hypot(...dir);
    const free = length < 1e-6;
    const [ux, uy] = free ? [0, 0] : [dir[0] / length, dir[1] / length];
    const x = free ? tip[0] + 14 : ux >= 0 ? tip[0] + 8 + ux * 6 : tip[0] - 8 + ux * 6 - size[0];
    let y = free ? tip[1] + 8 : tip[1] - size[1] / 2 + uy * (size[1] / 2 + 6);
    for (let pass = 0; pass <= placed.length; pass++) {
      const hit = placed.find((box) => x < box.x + box.w + gap && x + size[0] + gap > box.x && y < box.y + box.h + gap && y + size[1] + gap > box.y);
      if (!hit) break;
      y = hit.y + hit.h + gap;
    }
    placed.push({ x, y, w: size[0], h: size[1] });
    return [Math.round(x), Math.round(y)] as Vec2;
  });
}

/**
 * The arrow a resolved Specify Vector is drawn as: on the middle of the edge it was inferred from,
 * else at `at`, along `direction` turned round by its Reverse Direction. Null for a vector of no length.
 */
export function vectorPlacement(direction: Vec3, reversed: boolean, place: { edge?: readonly Vec3[]; at?: Vec3 }): { origin: Vec3; direction: Vec3 } | null {
  const along = unitOf(direction);
  const origin = place.edge && place.edge.length > 1 ? polylineMiddle(place.edge) : place.at;
  if (!along || !origin) return null;
  return { origin, direction: reversed ? (along.map((value) => -value || 0) as Vec3) : along };
}

/** Whether one of `handles` already stands on `origin` along the line of `direction`, so that a vector there would be drawn twice. */
export function drawnAlong(handles: readonly { origin: Vec3; direction: Vec3; radial?: Vec3 }[], origin: Vec3, direction: Vec3, tolerance: number): boolean {
  const along = unitOf(direction);
  return Boolean(along) && handles.some((handle) => {
    const other = unitOf(handle.direction);
    const near = Math.hypot(handle.origin[0] - origin[0], handle.origin[1] - origin[1], handle.origin[2] - origin[2]) <= tolerance;
    return !handle.radial && other !== null && near && Math.abs(other[0] * along![0] + other[1] * along![1] + other[2] * along![2]) > 1 - 1e-6;
  });
}
