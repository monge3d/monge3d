// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Frame, SketchConstraint, SketchEntity, Vec2, Vec3 } from "../engine/types";
import { ellipseOf, ellipsePolyline } from "./ellipse";
import { splinePolyline } from "./spline";

export const TAU = 2 * Math.PI;

export const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
export const dot = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Vec2, b: Vec2): number => a[0] * b[1] - a[1] * b[0];
export const norm = (a: Vec2): number => Math.hypot(a[0], a[1]);
export const perp = (a: Vec2): Vec2 => [-a[1], a[0]];
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const polar = (centre: Vec2, radius: number, angle: number): Vec2 => [centre[0] + radius * Math.cos(angle), centre[1] + radius * Math.sin(angle)];
export const angleOf = (from: Vec2, to: Vec2): number => Math.atan2(to[1] - from[1], to[0] - from[0]);

export function unit(a: Vec2): Vec2 {
  const length = norm(a);
  return length < 1e-12 ? [1, 0] : [a[0] / length, a[1] / length];
}

/** An angle brought into [0, 2 pi). */
export function turn(angle: number): number {
  const wrapped = angle % TAU;
  return wrapped < 0 ? wrapped + TAU : wrapped;
}

/** Position of a sketch point by id; id 0 is the origin of the plane. */
export function pointAt(entities: SketchEntity[], id: number | undefined): Vec2 {
  if (!id) return [0, 0];
  const point = entities.find((entity) => entity.id === id && entity.type === "point");
  return point ? [point.x ?? 0, point.y ?? 0] : [0, 0];
}

export function toWorld(frame: Frame, [u, v]: Vec2): Vec3 {
  return [
    frame.origin[0] + frame.x[0] * u + frame.y[0] * v,
    frame.origin[1] + frame.x[1] * u + frame.y[1] * v,
    frame.origin[2] + frame.x[2] * u + frame.y[2] * v,
  ];
}

/** The coordinates in a plane of the projection of a world position onto it. */
export function toPlane(frame: Frame, world: Vec3): Vec2 {
  const d: Vec3 = [world[0] - frame.origin[0], world[1] - frame.origin[1], world[2] - frame.origin[2]];
  return [d[0] * frame.x[0] + d[1] * frame.x[1] + d[2] * frame.x[2], d[0] * frame.y[0] + d[1] * frame.y[1] + d[2] * frame.y[2]];
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Radius of a circle (stored) or of an arc (from its centre to its start). */
export function radiusOf(entities: SketchEntity[], entity: SketchEntity): number {
  if (entity.type === "circle") return entity.radius ?? 0;
  return distance(pointAt(entities, entity.center), pointAt(entities, entity.p1));
}

/** Start and counter-clockwise sweep of an arc or circle, in radians. */
export function sweepOf(entities: SketchEntity[], entity: SketchEntity): { start: number; sweep: number } {
  if (entity.type === "circle") return { start: 0, sweep: TAU };
  const centre = pointAt(entities, entity.center);
  const start = angleOf(centre, pointAt(entities, entity.p1));
  let sweep = angleOf(centre, pointAt(entities, entity.p2)) - start;
  if (sweep <= 1e-12) sweep += TAU;
  return { start, sweep };
}

/** The geometry of a curve entity, resolved from the points it refers to. */
export type Curve =
  | { kind: "line"; a: Vec2; b: Vec2 }
  | { kind: "circle"; centre: Vec2; radius: number }
  | { kind: "arc"; centre: Vec2; radius: number; start: number; sweep: number; a: Vec2; b: Vec2 };

export function curveOf(entities: SketchEntity[], entity: SketchEntity): Curve | null {
  if (entity.type === "line") return { kind: "line", a: pointAt(entities, entity.p1), b: pointAt(entities, entity.p2) };
  if (entity.type === "circle") return { kind: "circle", centre: pointAt(entities, entity.center), radius: entity.radius ?? 0 };
  if (entity.type === "arc") {
    const centre = pointAt(entities, entity.center);
    return { kind: "arc", centre, radius: radiusOf(entities, entity), ...sweepOf(entities, entity), a: pointAt(entities, entity.p1), b: pointAt(entities, entity.p2) };
  }
  return null;
}

/**
 * Where a position falls along a curve: 0 to 1 from end to end of a line, the counter-clockwise
 * angle from its start for an arc (0 to its sweep) or from the x direction for a circle.
 */
export function parameterOf(curve: Curve, at: Vec2): number {
  if (curve.kind === "line") {
    const d = sub(curve.b, curve.a);
    return dot(sub(at, curve.a), d) / (dot(d, d) || 1);
  }
  return turn(angleOf(curve.centre, at) - (curve.kind === "arc" ? curve.start : 0));
}

export function pointAtParameter(curve: Curve, t: number): Vec2 {
  if (curve.kind === "line") return lerp(curve.a, curve.b, t);
  return polar(curve.centre, curve.radius, (curve.kind === "arc" ? curve.start : 0) + t);
}

/** Whether a parameter lies on the curve as drawn, and not on its extension. */
export function withinCurve(curve: Curve, t: number, tolerance = 1e-9): boolean {
  if (curve.kind === "line") return t >= -tolerance && t <= 1 + tolerance;
  if (curve.kind === "circle") return true;
  return t <= curve.sweep + tolerance || t >= TAU - tolerance;
}

/** The position of a curve nearest to another one; on its extension too when `extended`. */
export function closestOn(curve: Curve, at: Vec2, extended = false): Vec2 {
  if (curve.kind === "line") {
    const t = parameterOf(curve, at);
    return lerp(curve.a, curve.b, extended ? t : Math.max(0, Math.min(1, t)));
  }
  const onCircle = polar(curve.centre, curve.radius, angleOf(curve.centre, at));
  if (curve.kind === "circle" || extended || withinCurve(curve, parameterOf(curve, at))) return onCircle;
  return distance(at, curve.a) < distance(at, curve.b) ? curve.a : curve.b;
}

export function midOf(curve: Curve): Vec2 | null {
  if (curve.kind === "line") return lerp(curve.a, curve.b, 0.5);
  if (curve.kind === "arc") return polar(curve.centre, curve.radius, curve.start + curve.sweep / 2);
  return null;
}

/** The points of a circle or an arc at 0, 90, 180 and 270 degrees that lie on it. */
export function quadrantsOf(curve: Curve): Vec2[] {
  if (curve.kind === "line") return [];
  return [0, 1, 2, 3]
    .map((k) => polar(curve.centre, curve.radius, (k * Math.PI) / 2))
    .filter((at) => withinCurve(curve, parameterOf(curve, at), 1e-6));
}

/** The direction a curve runs in at one of its positions, for increasing parameter. */
export function tangentAt(curve: Curve, at: Vec2): Vec2 {
  if (curve.kind === "line") return unit(sub(curve.b, curve.a));
  return perp(unit(sub(at, curve.centre)));
}

function lineLine(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): Vec2[] {
  const da = sub(a2, a1);
  const db = sub(b2, b1);
  const denominator = cross(da, db);
  if (Math.abs(denominator) < 1e-12) return [];
  return [add(a1, scale(da, cross(sub(b1, a1), db) / denominator))];
}

function lineCircle(a: Vec2, b: Vec2, centre: Vec2, radius: number): Vec2[] {
  const d = unit(sub(b, a));
  const foot = add(a, scale(d, dot(sub(centre, a), d)));
  const offset = distance(foot, centre);
  if (offset > radius + 1e-9) return [];
  const half = Math.sqrt(Math.max(0, radius * radius - offset * offset));
  return half < 1e-9 ? [foot] : [add(foot, scale(d, -half)), add(foot, scale(d, half))];
}

function circleCircle(c1: Vec2, r1: number, c2: Vec2, r2: number): Vec2[] {
  const d = distance(c1, c2);
  if (d < 1e-12 || d > r1 + r2 + 1e-9 || d < Math.abs(r1 - r2) - 1e-9) return [];
  const along = (d * d + r1 * r1 - r2 * r2) / (2 * d);
  const half = Math.sqrt(Math.max(0, r1 * r1 - along * along));
  const axis = unit(sub(c2, c1));
  const foot = add(c1, scale(axis, along));
  return half < 1e-9 ? [foot] : [add(foot, scale(perp(axis), half)), add(foot, scale(perp(axis), -half))];
}

/**
 * Where two curves meet. A curve marked extended is taken on its whole line or circle, the other
 * only as drawn.
 */
export function intersections(first: Curve, second: Curve, firstExtended = false, secondExtended = false): Vec2[] {
  let found: Vec2[];
  if (first.kind === "line" && second.kind === "line") found = lineLine(first.a, first.b, second.a, second.b);
  else if (first.kind === "line" && second.kind !== "line") found = lineCircle(first.a, first.b, second.centre, second.radius);
  else if (first.kind !== "line" && second.kind === "line") found = lineCircle(second.a, second.b, first.centre, first.radius);
  else if (first.kind !== "line" && second.kind !== "line") found = circleCircle(first.centre, first.radius, second.centre, second.radius);
  else found = [];
  return found.filter(
    (at) => (firstExtended || withinCurve(first, parameterOf(first, at), 1e-7)) && (secondExtended || withinCurve(second, parameterOf(second, at), 1e-7)),
  );
}

/** The circle through three positions, or null when they are aligned. */
export function circleThrough(a: Vec2, b: Vec2, c: Vec2): { centre: Vec2; radius: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const [a2, b2, c2] = [dot(a, a), dot(b, b), dot(c, c)];
  const centre: Vec2 = [
    (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d,
    (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d,
  ];
  return { centre, radius: distance(centre, a) };
}

/** An arc from a start to an end as a polyline, turning counter-clockwise or clockwise. */
export function arcPolyline(centre: Vec2, start: Vec2, sweep: number): Vec2[] {
  const radius = distance(centre, start);
  const from = angleOf(centre, start);
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 36)));
  return Array.from({ length: steps + 1 }, (_, k) => polar(centre, radius, from + (sweep * k) / steps));
}

/**
 * The curve of an entity as a polyline in sketch coordinates; empty for a point. A spline that
 * cannot be built is its control polygon, unless `strict`.
 */
export function polylineOf(entities: SketchEntity[], entity: SketchEntity, constraints: SketchConstraint[] = [], strict = false): Vec2[] {
  if (entity.type === "line") return [pointAt(entities, entity.p1), pointAt(entities, entity.p2)];
  if (entity.type === "point") return [];
  if (entity.type === "spline") return splinePolyline(entities, entity, constraints, !strict);
  if (entity.type === "ellipse") return ellipsePolyline(entities, entity);
  const centre = pointAt(entities, entity.center);
  const { start, sweep } = sweepOf(entities, entity);
  return arcPolyline(centre, polar(centre, radiusOf(entities, entity), start), sweep);
}

/** Distance from a position to the curve of an entity, in sketch units. */
export function distanceToEntity(entities: SketchEntity[], entity: SketchEntity, at: Vec2, constraints: SketchConstraint[] = []): number {
  if (entity.type === "point") return distance(pointAt(entities, entity.id), at);
  if (entity.type === "ellipse") {
    const shape = ellipseOf(entities, entity);
    if (distance(at, shape.centre) < 1e-12) return Math.min(shape.a, shape.b);
  }
  if (entity.type === "spline" || entity.type === "ellipse") {
    const polyline = polylineOf(entities, entity, constraints);
    let best = Infinity;
    for (let k = 0; k + 1 < polyline.length; k++) best = Math.min(best, distance(at, closestOn({ kind: "line", a: polyline[k]!, b: polyline[k + 1]! }, at)));
    return best;
  }
  const curve = curveOf(entities, entity);
  return curve ? distance(at, closestOn(curve, at)) : Infinity;
}

export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  return distance(p, closestOn({ kind: "line", a, b }, p));
}

/** Curves as consecutive pairs of world positions. */
export function worldSegments(frame: Frame, entities: SketchEntity[], shown: (entity: SketchEntity) => boolean = () => true, constraints: SketchConstraint[] = []): Float32Array {
  const values: number[] = [];
  for (const entity of entities) {
    if (!shown(entity)) continue;
    const polyline = polylineOf(entities, entity, constraints);
    for (let k = 0; k + 1 < polyline.length; k++) values.push(...toWorld(frame, polyline[k]!), ...toWorld(frame, polyline[k + 1]!));
  }
  return new Float32Array(values);
}

/** Points as world positions. */
export function worldPoints(frame: Frame, entities: SketchEntity[], shown: (entity: SketchEntity) => boolean = () => true): Float32Array {
  return new Float32Array(entities.flatMap((entity) => (entity.type === "point" && shown(entity) ? toWorld(frame, pointAt(entities, entity.id)) : [])));
}
