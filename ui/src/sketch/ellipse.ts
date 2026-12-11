// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, Vec2 } from "../engine/types";
import { add, distance, dot, lerp, pointAt, scale, sub, TAU, turn } from "./geometry";

/**
 * An ellipse of the sketch: the point at parameter t is centre + a cos t u + b sin t v, u along the
 * major radius at `rotation` and v a quarter turn counter-clockwise from it. A part runs
 * counter-clockwise from `start` over `sweep`; a whole one has start 0 and sweep TAU.
 */
export interface EllipseShape {
  centre: Vec2;
  a: number;
  b: number;
  rotation: number;
  u: Vec2;
  v: Vec2;
  start: number;
  sweep: number;
  whole: boolean;
}

export const isPartialEllipse = (entity: SketchEntity): boolean => entity.type === "ellipse" && entity.p1 !== undefined && entity.p2 !== undefined;

export function ellipseFrame(centre: Vec2, a: number, b: number, rotation: number): EllipseShape {
  const u: Vec2 = [Math.cos(rotation), Math.sin(rotation)];
  return { centre, a, b, rotation, u, v: [-u[1], u[0]], start: 0, sweep: TAU, whole: true };
}

/** The raw parameter of the position of the ellipse that `at` projects to from its centre, in (-pi, pi]. */
export function ellipseParameter(shape: EllipseShape, at: Vec2): number {
  const d = sub(at, shape.centre);
  return Math.atan2(dot(d, shape.v) / (shape.b || 1), dot(d, shape.u) / (shape.a || 1));
}

export function ellipsePoint(shape: EllipseShape, t: number): Vec2 {
  return add(shape.centre, add(scale(shape.u, shape.a * Math.cos(t)), scale(shape.v, shape.b * Math.sin(t))));
}

export function ellipseOf(entities: SketchEntity[], entity: SketchEntity): EllipseShape {
  const shape = ellipseFrame(pointAt(entities, entity.center), entity.radius ?? 0, entity.minorRadius ?? 0, ((entity.rotation ?? 0) * Math.PI) / 180);
  if (!isPartialEllipse(entity)) return shape;
  const start = ellipseParameter(shape, pointAt(entities, entity.p1));
  let sweep = turn(ellipseParameter(shape, pointAt(entities, entity.p2)) - start);
  if (sweep <= 1e-12) sweep += TAU;
  return { ...shape, start, sweep, whole: false };
}

/** The parameter of a position along the ellipse as drawn, from its start: 0 to its sweep, or to TAU when whole. */
export function alongEllipse(shape: EllipseShape, at: Vec2): number {
  return turn(ellipseParameter(shape, at) - shape.start);
}

/** The ellipse from `from` to `to`, parameters counted from its start, as a polyline. */
export function ellipseSpan(shape: EllipseShape, from: number, to: number): Vec2[] {
  const steps = Math.max(4, Math.ceil(((to - from) / TAU) * 96));
  return Array.from({ length: steps + 1 }, (_, k) => ellipsePoint(shape, shape.start + from + ((to - from) * k) / steps));
}

/** The curve of an ellipse entity as a polyline; a part ends exactly on its end points. */
export function ellipsePolyline(entities: SketchEntity[], entity: SketchEntity): Vec2[] {
  const shape = ellipseOf(entities, entity);
  if (!(shape.a > 0) || !(shape.b > 0)) return [];
  const polyline = ellipseSpan(shape, 0, shape.sweep);
  if (!shape.whole) {
    polyline[0] = pointAt(entities, entity.p1);
    polyline[polyline.length - 1] = pointAt(entities, entity.p2);
  }
  return polyline;
}

/**
 * Where the ellipse, taken whole, meets a segment: in the frame scaled to a unit circle the segment
 * stays a segment, so the crossings are exact. `extended` takes the segment's whole line.
 */
export function ellipseSegmentCrossings(shape: EllipseShape, p: Vec2, q: Vec2, extended = false): Vec2[] {
  const local = (at: Vec2): Vec2 => {
    const d = sub(at, shape.centre);
    return [dot(d, shape.u) / shape.a, dot(d, shape.v) / shape.b];
  };
  const [a, b] = [local(p), local(q)];
  const d = sub(b, a);
  const qa = dot(d, d);
  if (qa < 1e-24) return [];
  const qb = 2 * dot(a, d);
  const qc = dot(a, a) - 1;
  const disc = qb * qb - 4 * qa * qc;
  if (disc < 0) return [];
  const root = Math.sqrt(disc);
  const ts = root < 1e-12 ? [-qb / (2 * qa)] : [(-qb - root) / (2 * qa), (-qb + root) / (2 * qa)];
  return ts.filter((t) => extended || (t >= -1e-9 && t <= 1 + 1e-9)).map((t) => lerp(p, q, t));
}

/** Whether a position of the whole ellipse lies on it as drawn. */
export function withinEllipse(shape: EllipseShape, at: Vec2, tolerance = 1e-7): boolean {
  if (shape.whole) return true;
  const t = alongEllipse(shape, at);
  return t <= shape.sweep + tolerance || t >= TAU - tolerance;
}

/** Where the ellipse as drawn meets a polyline. */
export function ellipsePolylineCrossings(shape: EllipseShape, polyline: Vec2[]): Vec2[] {
  const found: Vec2[] = [];
  for (let k = 0; k + 1 < polyline.length; k++) {
    for (const at of ellipseSegmentCrossings(shape, polyline[k]!, polyline[k + 1]!)) {
      if (withinEllipse(shape, at) && !found.some((seen) => distance(seen, at) < 1e-9)) found.push(at);
    }
  }
  return found;
}

/** The unit direction the ellipse runs in at a position, for increasing parameter. */
export function ellipseTangent(shape: EllipseShape, at: Vec2): Vec2 {
  const t = ellipseParameter(shape, at);
  const d = add(scale(shape.u, -shape.a * Math.sin(t)), scale(shape.v, shape.b * Math.cos(t)));
  const length = Math.hypot(d[0], d[1]) || 1;
  return [d[0] / length, d[1] / length];
}


/** The outward unit normal of the ellipse at parameter t: along (b cos t, a sin t) in the frame of its axes. */
export function ellipseNormal(shape: EllipseShape, t: number): Vec2 {
  const d = add(scale(shape.u, shape.b * Math.cos(t)), scale(shape.v, shape.a * Math.sin(t)));
  const length = Math.hypot(d[0], d[1]) || 1;
  return [d[0] / length, d[1] / length];
}

/** The point of the whole ellipse nearest to `p`: the best of a ring of samples, refined by Newton's method. */
export function nearestOnEllipse(shape: EllipseShape, p: Vec2): { t: number; at: Vec2; distance: number } {
  let t = 0;
  let best = Infinity;
  for (let k = 0; k < 72; k++) {
    const candidate = (k * TAU) / 72;
    const gap = distance(ellipsePoint(shape, candidate), p);
    if (gap < best) [best, t] = [gap, candidate];
  }
  for (let step = 0; step < 30; step++) {
    const d = sub(ellipsePoint(shape, t), p);
    const along = add(scale(shape.u, -shape.a * Math.sin(t)), scale(shape.v, shape.b * Math.cos(t)));
    const bend = sub(shape.centre, ellipsePoint(shape, t));
    const slope = dot(d, along);
    const curvature = dot(along, along) + dot(d, bend);
    if (!(Math.abs(curvature) > 1e-300)) break;
    const move = Math.max(-0.5, Math.min(0.5, slope / curvature));
    t -= move;
    if (Math.abs(move) < 1e-14) break;
  }
  const at = ellipsePoint(shape, t);
  return { t, at, distance: distance(at, p) };
}
