// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, Vec2 } from "../engine/types";
import { cross, polar, pointAt, sub, TAU, unit } from "./geometry";
import { ellipseFrame, ellipsePoint } from "./ellipse";
import { coincidentWith, type Draft } from "./model";
import { constrainToSnap, type Inference, type SnapHit } from "./snap";
import type { PolygonSize } from "./draw";

/** A position chosen for a curve being created, with what it was snapped to. */
export interface Placed {
  at: Vec2;
  snap: SnapHit | null;
}

// Each curve owns the points that define it: curves that meet are held together by a
// Coincident constraint the user can see and delete, never by sharing a point.

export function createPoint(draft: Draft, placed: Placed): number {
  const point = draft.point(placed.at);
  constrainToSnap(draft, point, placed.snap);
  return point;
}

/** Whether the constraints hold a point on a line: it, or a point coincident with it, ends the line or is put on it. */
function heldOn(draft: Draft, point: number, curve: number): boolean {
  const line = draft.entity(curve);
  if (line?.type !== "line") return false;
  const group = coincidentWith(draft.data, point);
  if (group.has(line.p1!) || group.has(line.p2!)) return true;
  return draft.data.constraints.some((constraint) => constraint.type === "pointOnLine" && constraint.refs[1] === curve && group.has(constraint.refs[0]!));
}

export function createLine(draft: Draft, start: Placed, end: Placed, relation: Inference["relation"]): SketchEntity {
  const line = draft.line(start.at, end.at);
  const ends: [number, SnapHit | null][] = [[line.p1!, start.snap], [line.p2!, end.snap]];
  for (const [point, hit] of ends) if (hit?.point !== undefined) constrainToSnap(draft, point, hit);
  // A line kept along a curve with one end held on it has the other end on it already: putting that
  // end on the curve too would over constrain the sketch, as a line from the origin along an axis.
  const direction = unit(sub(end.at, start.at));
  const along = (curve: number) => {
    if (relation?.type === "collinear" && relation.other === curve) return true;
    if (!relation || relation.type === "perpendicular" || relation.type === "tangent") return false;
    const other = draft.entity(curve);
    if (other?.type !== "line") return false;
    return Math.abs(cross(direction, unit(sub(pointAt(draft.data.entities, other.p2), pointAt(draft.data.entities, other.p1))))) < 1e-9;
  };
  ends.forEach(([point, hit], k) => {
    if (!hit || hit.point !== undefined) return;
    if ((hit.controlOf ?? hit.type) === "mid") return constrainToSnap(draft, point, hit);
    const [opposite] = ends[1 - k]!;
    const curves = (hit.curves ?? []).filter((curve) => !(along(curve) && (relation?.type === "collinear" || heldOn(draft, opposite, curve))));
    constrainToSnap(draft, point, { ...hit, curves });
  });
  // Both ends held on a line the new one runs along: the relation is implied, and would be redundant,
  // as the side that closes a profile onto the origin after a corner was put on an axis.
  const implied = draft.data.entities.some((curve) => curve.id !== line.id && curve.type === "line" && along(curve.id) && heldOn(draft, line.p1!, curve.id) && heldOn(draft, line.p2!, curve.id));
  if (implied) return line;
  if (relation?.type === "horizontal" || relation?.type === "vertical") draft.constrain(relation.type, [line.id]);
  else if (relation?.other !== undefined) draft.constrain(relation.type, [line.id, relation.other]);
  return line;
}

/**
 * Four lines through four corners given in order.
 *
 * @param aligned the sides run along the sketch axes, the first one horizontal
 */
export function createRectangle(draft: Draft, corners: [Vec2, Vec2, Vec2, Vec2], snaps: (SnapHit | null)[], aligned: boolean): SketchEntity[] {
  const lines = corners.map((corner, k) => draft.line(corner, corners[(k + 1) % 4]!));
  lines.forEach((line, k) => {
    draft.constrain("coincident", [line.p2!, lines[(k + 1) % 4]!.p1!]);
    constrainToSnap(draft, line.p1!, snaps[k] ?? null);
  });
  if (aligned) {
    lines.forEach((line, k) => draft.constrain(k % 2 === 0 ? "horizontal" : "vertical", [line.id]));
  } else {
    draft.constrain("parallel", [lines[0]!.id, lines[2]!.id]);
    draft.constrain("parallel", [lines[1]!.id, lines[3]!.id]);
    draft.constrain("perpendicular", [lines[0]!.id, lines[1]!.id]);
  }
  return lines;
}

function passThrough(draft: Draft, round: SketchEntity, through: (SnapHit | null)[]): void {
  for (const hit of through) if (hit?.point !== undefined) draft.constrain("pointOnCircle", [hit.point, round.id]);
}

export function createCircle(draft: Draft, centre: Placed, radius: number, through: (SnapHit | null)[] = []): SketchEntity {
  const circle = draft.circle(centre.at, radius);
  constrainToSnap(draft, circle.center!, centre.snap);
  passThrough(draft, circle, through);
  return circle;
}

/** An arc from `start` to `end`, turning counter-clockwise when `ccw`. */
export function createArc(draft: Draft, centre: Placed, start: Placed, end: Placed, ccw: boolean, through: (SnapHit | null)[] = []): SketchEntity {
  const [first, last] = ccw ? [start, end] : [end, start];
  const arc = draft.arc(centre.at, first.at, last.at);
  constrainToSnap(draft, arc.center!, centre.snap);
  constrainToSnap(draft, arc.p1!, first.snap);
  constrainToSnap(draft, arc.p2!, last.snap);
  passThrough(draft, arc, through);
  return arc;
}

/** The dimensions a polygon gets from the values typed for it. */
export interface PolygonDimensions {
  size?: { type: PolygonSize; value: number };
  /** Degrees: the direction of the second position from XC. */
  rotation?: number;
  xAxis?: number;
  /** The second position is the middle of the first side, not its first corner. */
  inscribed?: boolean;
}

/**
 * A regular polygon: equal sides with their corners on a reference circle. A typed size is kept by
 * the radius of that circle, the length of a side or the distance of the centre to a side; a typed
 * rotation by the angle from the X axis of a construction line from the centre to the second position.
 */
export function createPolygon(draft: Draft, centre: Placed, corner: Vec2, sides: number, dimensions: PolygonDimensions = {}): SketchEntity[] {
  const radius = Math.hypot(corner[0] - centre.at[0], corner[1] - centre.at[1]);
  const first = Math.atan2(corner[1] - centre.at[1], corner[0] - centre.at[0]);
  const at = (k: number) => polar(centre.at, radius, first + (k * TAU) / sides);
  const circle = draft.circle(centre.at, radius, true);
  constrainToSnap(draft, circle.center!, centre.snap);
  const lines = Array.from({ length: sides }, (_, k) => draft.line(at(k), at(k + 1)));
  lines.forEach((line, k) => {
    const next = lines[(k + 1) % sides]!;
    draft.constrain("coincident", [line.p2!, next.p1!]);
    draft.constrain("pointOnCircle", [line.p1!, circle.id]);
    if (k + 1 < sides) draft.constrain("equal", [line.id, next.id]);
  });
  const side = lines[0]!;
  if (dimensions.size?.type === "circumscribed") draft.dimension("radius", [circle.id], dimensions.size.value);
  else if (dimensions.size?.type === "side") draft.dimension("length", [side.id], dimensions.size.value);
  else if (dimensions.size) draft.dimension("pointLineDistance", [circle.center!, side.id], dimensions.size.value);
  if (dimensions.rotation != null && dimensions.xAxis != null) {
    // Measured on the first side, the angle would be the typed one plus a quarter turn and half a side.
    const reach: Vec2 = dimensions.inscribed ? [(at(0)[0] + at(1)[0]) / 2, (at(0)[1] + at(1)[1]) / 2] : at(0);
    const spoke = draft.line(centre.at, reach, true);
    draft.constrain("coincident", [spoke.p1!, circle.center!]);
    if (dimensions.inscribed) draft.constrain("midpoint", [spoke.p2!, side.id]);
    else draft.constrain("coincident", [spoke.p2!, side.p1!]);
    const direction = ((((Math.atan2(reach[1] - centre.at[1], reach[0] - centre.at[0]) * 180) / Math.PI) % 360) + 360) % 360;
    const across = Math.round((direction % 180) * 1e9) / 1e9;
    if (across < 1e-6 || across > 180 - 1e-6) draft.constrain("horizontal", [spoke.id]);
    else if (Math.abs(across - 90) < 1e-6) draft.constrain("vertical", [spoke.id]);
    // The engine measures between rays: a line running leftwards is measured from its reversed ray.
    else draft.dimension("angle", [dimensions.xAxis, spoke.id], across, undefined, direction < 180 ? [1, 1] : [1, -1]);
  }
  return lines;
}

/** A spline through the positions or with them as poles; each position snapped keeps its relation. */
export function createSpline(draft: Draft, placed: Placed[], options: { splineMethod: "through" | "poles"; splineDegree: number; splineClosed: boolean }): string | void {
  for (let k = 1; k < placed.length; k++) {
    if (Math.hypot(placed[k]!.at[0] - placed[k - 1]!.at[0], placed[k]!.at[1] - placed[k - 1]!.at[1]) < 1e-9) return "Two points in a row of the spline are at the same place";
  }
  const spline = draft.spline(
    placed.map((one) => one.at),
    { closed: options.splineClosed, poles: options.splineMethod === "poles", degree: options.splineDegree },
  );
  placed.forEach((one, k) => {
    if (one.snap) constrainToSnap(draft, spline.points![k]!, one.snap);
  });
}

/**
 * An ellipse about a centre, its major radius along `rotation` degrees; with limits in radians of its
 * parameter, the part between them counter-clockwise.
 */
export function createEllipse(draft: Draft, centre: Placed, a: number, b: number, rotation: number, limits: [number, number] | null): SketchEntity {
  const shape = ellipseFrame(centre.at, a, b, (rotation * Math.PI) / 180);
  const ends = limits ? ([ellipsePoint(shape, limits[0]), ellipsePoint(shape, limits[1])] as [Vec2, Vec2]) : undefined;
  const created = draft.ellipse(centre.at, a, b, rotation, ends);
  constrainToSnap(draft, created.center!, centre.snap);
  return created;
}
