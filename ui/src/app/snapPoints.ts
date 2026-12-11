// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2, Vec3 } from "../engine/types";
import type { Pick } from "../viewport/picking";
import { SNAP_LABELS, SNAP_OFF_BY_DEFAULT, SNAP_TYPES, snapsAs, type SnapType } from "../sketch/snap";

/**
 * Snap Point options, one set for the sketch and the model as Monge3D keeps one in its Selection
 * Group: the sketch offers those of `SNAP_TYPES`, a step of the model that waits for a point those
 * of `POINT_SNAP_TYPES`.
 */
export type PointSnapType = SnapType | "onFace";
export const POINT_SNAP_TYPES: readonly PointSnapType[] = ["end", "mid", "control", "intersection", "centre", "quadrant", "existing", "onCurve", "onFace"];
export const POINT_SNAP_LABELS: Record<PointSnapType, string> = { ...SNAP_LABELS, onFace: "Point on Face" };

export interface SnapSettings {
  enabled: boolean;
  types: Record<PointSnapType, boolean>;
}

export const DEFAULT_SNAP_SETTINGS: SnapSettings = {
  enabled: true,
  types: Object.fromEntries([...SNAP_TYPES, "onFace"].map((type) => [type, !SNAP_OFF_BY_DEFAULT.has(type as SnapType)])) as Record<PointSnapType, boolean>,
};

export const enabledTypes = (settings: SnapSettings): Set<PointSnapType> => new Set(settings.enabled ? (Object.keys(settings.types) as PointSnapType[]).filter((type) => settings.types[type]) : []);

export interface Circle3 {
  centre: Vec3;
  normal: Vec3;
  radius: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));

/** The point half-way along a polyline. */
export function polylineMid(points: readonly Vec3[]): Vec3 | null {
  if (points.length < 2) return null;
  const steps = points.slice(1).map((point, k) => length(sub(point, points[k]!)));
  const total = steps.reduce((sum, value) => sum + value, 0);
  if (total === 0) return null;
  let run = 0;
  for (let k = 0; k < steps.length; k++) {
    if (run + steps[k]! >= total / 2 && steps[k]! > 0) return add(points[k]!, scale(sub(points[k + 1]!, points[k]!), (total / 2 - run) / steps[k]!));
    run += steps[k]!;
  }
  return points.at(-1)!;
}

/**
 * The circle a polyline lies on, or null when it is not one: the circle through its first point,
 * the point a third along and the point two thirds along, which every point must keep to within
 * `tolerance` of the radius. A tessellated edge stays within its chord deflection of the circle.
 */
export function circleOf(points: readonly Vec3[], tolerance = 0.02): Circle3 | null {
  if (points.length < 4) return null;
  const [a, b, c] = [points[0]!, points[Math.floor(points.length / 3)]!, points[Math.floor((2 * points.length) / 3)]!];
  const [ab, ac] = [sub(b, a), sub(c, a)];
  const n = cross(ab, ac);
  const nn = dot(n, n);
  if (nn < 1e-18 * Math.max(dot(ab, ab), 1e-12) ** 2) return null;
  // The circumcentre of a, b, c.
  const centre = add(a, scale(add(scale(cross(n, ab), dot(ac, ac)), scale(cross(ac, n), dot(ab, ab))), 1 / (2 * nn)));
  const radius = length(sub(a, centre));
  const normal = unit(n);
  for (const point of points) {
    const r = sub(point, centre);
    if (Math.abs(length(r) - radius) > tolerance * radius || Math.abs(dot(r, normal)) > tolerance * radius) return null;
  }
  return { centre, normal, radius };
}

/**
 * The four quadrant points of a circle, at 0, 90, 180 and 270 degrees. The 0 degree direction is
 * the X axis projected onto the plane of the circle, or Y where X is along its normal: a circle
 * drawn in a principal plane has them where Monge3D puts them, along the axes of that plane.
 */
export function circleQuadrants(circle: Circle3): Vec3[] {
  const { centre, normal, radius } = circle;
  const reference: Vec3 = Math.abs(normal[0]) < 0.99 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(sub(reference, scale(normal, dot(reference, normal))));
  const v = cross(normal, u);
  return [u, v, scale(u, -1), scale(v, -1)].map((axis) => add(centre, scale(axis, radius)));
}

/** The point of a polyline nearest to a point. */
export function closestOnPolyline(points: readonly Vec3[], to: Vec3): { at: Vec3; distance: number } | null {
  let best: { at: Vec3; distance: number } | null = null;
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, b] = [points[k]!, points[k + 1]!];
    const ab = sub(b, a);
    const t = Math.min(1, Math.max(0, dot(sub(to, a), ab) / (dot(ab, ab) || 1)));
    const at = add(a, scale(ab, t));
    const d = length(sub(to, at));
    if (!best || d < best.distance) best = { at, distance: d };
  }
  return best;
}

/** The quadrant points a polyline of an arc passes through: all four for a full circle. */
export function quadrantsOnArc(points: readonly Vec3[], circle: Circle3): Vec3[] {
  return circleQuadrants(circle).filter((quadrant) => (closestOnPolyline(points, quadrant)?.distance ?? Infinity) <= 0.02 * circle.radius);
}

/**
 * The place of a polyline under the cursor: the point whose projection is nearest to the cursor,
 * taken at the same fraction of the segment in space, which a parallel projection keeps.
 */
export function pointOnCurveAt(points: readonly Vec3[], project: (point: Vec3) => Vec2, cursor: Vec2): { at: Vec3; distance: number } | null {
  let best: { at: Vec3; distance: number } | null = null;
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, b] = [project(points[k]!), project(points[k + 1]!)];
    const ab: Vec2 = [b[0] - a[0], b[1] - a[1]];
    const t = Math.min(1, Math.max(0, ((cursor[0] - a[0]) * ab[0] + (cursor[1] - a[1]) * ab[1]) / (ab[0] * ab[0] + ab[1] * ab[1] || 1)));
    const d = Math.hypot(a[0] + ab[0] * t - cursor[0], a[1] + ab[1] * t - cursor[1]);
    if (!best || d < best.distance) best = { at: add(points[k]!, scale(sub(points[k + 1]!, points[k]!), t)), distance: d };
  }
  return best;
}

export interface SnapCandidate<T> {
  type: PointSnapType;
  at: Vec3;
  /** Where it is drawn, in pixels of the view. */
  screen: Vec2;
  /** The object it was found on, by which it is offered wherever the cursor lies on that object. */
  owner?: string;
  payload: T;
}

/**
 * The snap point under the cursor among the types enabled, Control Point standing for the ends,
 * middles, centres and existing points whose own types are off. A definite point (an end, a
 * middle, a centre, a quadrant, an intersection, an existing point) within `reach` pixels wins; then
 * a point on the curve under the cursor; then, the nearest definite point of a curve the cursor is
 * on; last a point on the face under it. A tie goes to the earlier candidate, which `snapCandidates`
 * lists with the ends and existing points before the intersections.
 */
export function nearestSnap<T>(candidates: readonly SnapCandidate<T>[], cursor: Vec2, enabled: ReadonlySet<PointSnapType>, reach: number, under: ReadonlySet<string> = new Set()): SnapCandidate<T> | null {
  const offered = candidates.flatMap((candidate) => {
    const type = snapsAs(candidate.type, enabled);
    return !type ? [] : type === candidate.type ? [candidate] : [{ ...candidate, type }];
  });
  const away = (candidate: SnapCandidate<T>) => Math.hypot(candidate.screen[0] - cursor[0], candidate.screen[1] - cursor[1]);
  const nearest = (list: SnapCandidate<T>[]) => list.reduce<SnapCandidate<T> | null>((best, candidate) => (!best || away(candidate) < away(best) ? candidate : best), null);
  const definite = offered.filter((candidate) => candidate.type !== "onCurve" && candidate.type !== "onFace");
  return (
    nearest(definite.filter((candidate) => away(candidate) <= reach)) ??
    nearest(offered.filter((candidate) => candidate.type === "onCurve" && away(candidate) <= reach)) ??
    nearest(definite.filter((candidate) => candidate.owner !== undefined && under.has(candidate.owner))) ??
    nearest(offered.filter((candidate) => candidate.type === "onFace"))
  );
}

/** Where a snap candidate lies on the object it was found on. */
export type SnapSpot = { target: Pick | null; on: "vertex" | "start" | "end" | "middle" | "centre" | "quadrant" | "intersection" | "along" | "face"; circle: boolean };

/** What the objects under the cursor are, for `snapCandidates`: null passes an object by. */
export interface SnapSources {
  project(at: Vec3): Vec2;
  vertex(target: Pick): { at: Vec3; type: "end" | "existing" } | null;
  curve(target: Pick): { points: readonly Vec3[]; circle: Circle3 | null } | null;
  face: Vec3 | null;
  /**
   * Whether a circle offers points of its rim on the curve. A step that takes a location leaves
   * them out, and its quadrants then win only within reach: a click on the rim of a hole or a pin
   * means its centre, which a rim point in reach or a nearer quadrant would beat.
   */
  rimOnCircles: boolean;
}

/** Pixels within which a definite snap point attracts the cursor. */
export const SNAP_REACH = 12;

/** Sine squared of the angle under which two segments are taken as parallel: they have no single crossing. */
const PARALLEL = 1e-6;

interface Stretch {
  a: Vec3;
  b: Vec3;
  low: Vec3;
  high: Vec3;
}

/**
 * Where two polylines meet in space, near the cursor: the segments whose drawing passes within
 * `SNAP_REACH` pixels are tried, and two that come within a thousandth of the smaller curve meet
 * half-way between their nearest points, which leaves room for the chords of a tessellated curve.
 * Parallel or overlapping segments have no single crossing, and a meeting at an end of either curve
 * is that end's own point, not a crossing: edges sharing a vertex would otherwise all "cross" there.
 * A curve known to lie on a circle pulls the crossing from its chord onto it.
 */
export function polylineCrossings(first: readonly Vec3[], second: readonly Vec3[], project: (point: Vec3) => Vec2, cursor: Vec2, circles: readonly [Circle3 | null, Circle3 | null] = [null, null]): Vec3[] {
  const near = (points: readonly Vec3[]): Stretch[] => {
    const stretches: Stretch[] = [];
    for (let k = 0; k + 1 < points.length; k++) {
      const [a, b] = [project(points[k]!), project(points[k + 1]!)];
      const ab: Vec2 = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((cursor[0] - a[0]) * ab[0] + (cursor[1] - a[1]) * ab[1]) / (ab[0] * ab[0] + ab[1] * ab[1] || 1)));
      if (Math.hypot(a[0] + ab[0] * t - cursor[0], a[1] + ab[1] * t - cursor[1]) > SNAP_REACH) continue;
      const [p, q] = [points[k]!, points[k + 1]!];
      stretches.push({ a: p, b: q, low: [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.min(p[2], q[2])], high: [Math.max(p[0], q[0]), Math.max(p[1], q[1]), Math.max(p[2], q[2])] });
    }
    return stretches;
  };
  const size = (points: readonly Vec3[]) => {
    const low: Vec3 = [Infinity, Infinity, Infinity];
    const high: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const point of points) {
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis]!, point[axis]!);
        high[axis] = Math.max(high[axis]!, point[axis]!);
      }
    }
    return length(sub(high, low));
  };
  const [one, two] = [near(first), near(second)];
  if (one.length === 0 || two.length === 0) return [];
  const tolerance = Math.min(size(first), size(second)) * 1e-3;
  const ends = [first[0], first.at(-1), second[0], second.at(-1)].filter((point): point is Vec3 => point !== undefined);
  const apart = (p: Stretch, q: Stretch) => [0, 1, 2].some((axis) => p.low[axis]! > q.high[axis]! + tolerance || q.low[axis]! > p.high[axis]! + tolerance);
  const found: Vec3[] = [];
  for (const p of one) {
    const u = sub(p.b, p.a);
    for (const q of two) {
      if (apart(p, q)) continue;
      const v = sub(q.b, q.a);
      const turn = cross(u, v);
      if (dot(turn, turn) < PARALLEL * dot(u, u) * dot(v, v)) continue;
      const nearest = segmentsNearest(p.a, p.b, q.a, q.b);
      if (length(sub(nearest[0], nearest[1])) > tolerance) continue;
      let at = scale(add(nearest[0], nearest[1]), 0.5);
      const circle = circles[0] ?? circles[1];
      if (circle) {
        const radial = sub(at, circle.centre);
        const inPlane = sub(radial, scale(circle.normal, dot(radial, circle.normal)));
        if (length(inPlane) > 0) at = add(circle.centre, scale(unit(inPlane), circle.radius));
      }
      if (ends.some((end) => length(sub(end, at)) <= tolerance)) continue;
      if (found.every((other) => length(sub(other, at)) > tolerance)) found.push(at);
    }
  }
  return found;
}

/** The nearest points of two segments, on the first and on the second. */
function segmentsNearest(a: Vec3, b: Vec3, c: Vec3, d: Vec3): [Vec3, Vec3] {
  const [u, v, w] = [sub(b, a), sub(d, c), sub(a, c)];
  const [uu, uv, vv, uw, vw] = [dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)];
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const denominator = uu * vv - uv * uv;
  let s = denominator > 1e-12 * uu * vv ? clamp((uv * vw - vv * uw) / denominator) : 0;
  let t = vv > 0 ? clamp((uv * s + vw) / vv) : 0;
  s = uu > 0 ? clamp((uv * t - uw) / uu) : 0;
  t = vv > 0 ? clamp((uv * s + vw) / vv) : 0;
  return [add(a, scale(u, s)), add(c, scale(v, t))];
}

/**
 * The snap points of the objects under the cursor, for `nearestSnap`: the vertices and existing
 * points, the ends, middle, centre, quadrants and a point of each curve or edge, where two of them
 * meet, a point on the face. `onObject` tells that an object other than a face offered points.
 */
export function snapCandidates(targets: readonly Pick[], cursor: Vec2, sources: SnapSources): { list: SnapCandidate<SnapSpot>[]; under: Set<string>; onObject: boolean } {
  const list: SnapCandidate<SnapSpot>[] = [];
  const under = new Set<string>();
  const offer = (type: PointSnapType, at: Vec3, spot: SnapSpot, owner?: string) => list.push({ type, at, screen: sources.project(at), owner, payload: spot });
  const seen = new Set<string>();
  const curves: { target: Pick; points: readonly Vec3[]; circle: Circle3 | null }[] = [];
  for (const target of targets) {
    const key = `${target.kind}:${target.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (target.kind === "vertex") {
      const found = sources.vertex(target);
      if (found) offer(found.type, found.at, { target, on: "vertex", circle: false }, key);
      continue;
    }
    if (target.kind !== "edge") continue;
    const found = sources.curve(target);
    if (!found || found.points.length < 2) continue;
    const { points, circle } = found;
    const spot = (on: SnapSpot["on"]): SnapSpot => ({ target, on, circle: circle !== null });
    under.add(key);
    curves.push({ target, points, circle });
    const [start, end] = [points[0]!, points.at(-1)!];
    if (Math.hypot(start[0] - end[0], start[1] - end[1], start[2] - end[2]) > 1e-6) {
      offer("end", start, spot("start"), key);
      offer("end", end, spot("end"), key);
      const middle = polylineMid(points);
      if (middle) offer("mid", middle, spot("middle"), key);
    }
    if (circle) {
      offer("centre", circle.centre, spot("centre"), key);
      for (const quadrant of quadrantsOnArc(points, circle)) offer("quadrant", quadrant, spot("quadrant"), sources.rimOnCircles ? key : undefined);
    }
    const along = circle && !sources.rimOnCircles ? null : pointOnCurveAt(points, sources.project, cursor);
    if (along) offer("onCurve", along.at, spot("along"));
  }
  for (let i = 0; i < curves.length; i++) {
    for (let j = i + 1; j < curves.length; j++) {
      for (const at of polylineCrossings(curves[i]!.points, curves[j]!.points, sources.project, cursor, [curves[i]!.circle, curves[j]!.circle])) offer("intersection", at, { target: curves[i]!.target, on: "intersection", circle: false });
    }
  }
  const onObject = list.length > 0;
  if (sources.face) offer("onFace", sources.face, { target: null, on: "face", circle: false });
  return { list, under, onObject };
}
