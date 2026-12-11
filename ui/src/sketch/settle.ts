// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, SketchStatus, SolveResult, Vec2 } from "../engine/types";
import { isDimension, measure } from "./dimensions";
import { distance, pointAt } from "./geometry";
import { entityOf, isCsysEntity, originOf, pointsOf, type Constraint, type SketchData } from "./model";
import { FOUND_ID_BASE } from "./relations";

/**
 * Anchors hold points where they are for one solve, so that a change moves what it must and leaves
 * the rest: the solver alone spreads a change over every free point. Their ids are past those of the
 * found relations, so that nothing counts them as stored.
 */
export const ANCHOR_ID_BASE = FOUND_ID_BASE + 100_000_000;

/** A point the solver adds for a drag and never sends back. */
export const GRIP_ID = FOUND_ID_BASE - 1;

export function anchorConstraints(points: readonly number[]): Constraint[] {
  return points.map((point, index) => ({ id: ANCHOR_ID_BASE + index, type: "fixed", refs: [point] }));
}

const dofOf = (status: SketchStatus | null, point: number): number => status?.points.find((candidate) => candidate.id === point)?.dof ?? 2;

/** The points that place a curve or a point: a circle or an arc by its centre. */
function placing(entity: SketchEntity | undefined): number[] {
  if (!entity) return [];
  if (entity.type === "point") return [entity.id];
  if (entity.type === "line") return [entity.p1!, entity.p2!];
  if (entity.type === "circle" || entity.type === "arc") return [entity.center!];
  return [];
}

/** The stored points that a `fixed` holds already. */
function fixedPoints(data: SketchData): Set<number> {
  return new Set(data.constraints.filter((constraint) => constraint.type === "fixed" && constraint.refs.length === 1).map((constraint) => constraint.refs[0]!));
}

/**
 * The points that stay when a dimension takes a new value. Of the two objects it measures, the one
 * held more firmly stays (fewer freedoms), then the one nearer the origin, then the first picked;
 * a length keeps the end that is held more firmly, then the one nearer the origin; a circle keeps
 * its centre; an arc keeps what is not joined to it, so that a fillet changes between still sides.
 */
export function valueAnchors(data: SketchData, status: SketchStatus | null, dimension: Constraint): number[] {
  const origin = originOf(data);
  const free = (points: number[]) => points.filter((point) => !isCsysEntity(data, point) && dofOf(status, point) > 0);
  const rank = (points: number[]): [number, number] => [
    points.reduce((sum, point) => sum + dofOf(status, point), 0),
    Math.min(...points.map((point) => distance(pointAt(data.entities, point), origin))),
  ];
  const before = (a: [number, number], b: [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1] - 1e-9);
  const refs = dimension.refs.map((ref) => entityOf(data, ref));
  if (refs.length === 1) {
    const only = refs[0];
    if (only?.type === "line") {
      const [p1, p2] = [only.p1!, only.p2!];
      return free([before(rank([p2]), rank([p1])) ? p2 : p1]);
    }
    if (only?.type === "circle") return free([only.center!]);
    if (only?.type === "arc") return dragAnchors(data, [only.id]);
    return [];
  }
  const sides = refs.map(placing).filter((points) => points.length > 0);
  if (sides.length !== 2) return [];
  return free(before(rank(sides[1]!), rank(sides[0]!)) ? sides[1]! : sides[0]!);
}

/**
 * The points that stay while curves are dragged: all but those of the curves themselves and those
 * joined to them, which are where one of their points is or are tied to them by a stored relation.
 * Their neighbours then stretch or turn about their far ends, instead of the whole sketch sliding.
 */
export function dragAnchors(data: SketchData, ids: readonly number[], status: SketchStatus | null = null): number[] {
  const own = new Set<number>(ids);
  for (const id of ids) {
    const entity = entityOf(data, id);
    if (entity) for (const point of pointsOf(entity)) own.add(point);
  }
  const at = [...own].flatMap((id) => (entityOf(data, id)?.type === "point" ? [pointAt(data.entities, id)] : []));
  const size = Math.max(1, ...data.entities.filter((entity) => entity.type === "point").map((entity) => Math.hypot(entity.x ?? 0, entity.y ?? 0)));
  const tied = new Set<number>();
  for (const constraint of data.constraints) {
    if (constraint.refs.some((ref) => own.has(ref))) for (const ref of constraint.refs) tied.add(ref);
  }
  const fixed = fixedPoints(data);
  // One anchor a place: two anchors on points that are coincident would repeat each other.
  const taken: Vec2[] = [];
  const near = (places: Vec2[], point: SketchEntity) => places.some((place) => distance(place, [point.x ?? 0, point.y ?? 0]) <= 1e-7 * size);
  return data.entities
    .filter((entity) => entity.type === "point" && !own.has(entity.id) && !tied.has(entity.id) && !fixed.has(entity.id) && !isCsysEntity(data, entity.id) && dofOf(status, entity.id) > 0)
    .filter((entity) => !near(at, entity))
    .filter((entity) => {
      if (near(taken, entity)) return false;
      taken.push([entity.x ?? 0, entity.y ?? 0]);
      return true;
    })
    .map((entity) => entity.id);
}

const LINEAR = new Set(["length", "distance", "hdistance", "vdistance", "pointLineDistance"]);

/**
 * The sketch scaled about its origin so that its first dimension measures `value`: a shape drawn
 * roughly keeps its proportions when its first size is typed, instead of one side stretching
 * away from the rest. Only for a linear dimension that is the one driving dimension of the sketch,
 * with nothing held from outside (no fixed point, no projected curve); null otherwise.
 */
export function scaledForFirstDimension(data: SketchData, dimension: Constraint, value: number): SketchData | null {
  if (!LINEAR.has(dimension.type) || typeof dimension.value !== "number") return null;
  const driving = data.constraints.filter((constraint) => isDimension(constraint) && constraint.id !== dimension.id);
  const heldOutside = [...fixedPoints(data)].some((point) => !isCsysEntity(data, point));
  if (driving.length > 0 || heldOutside) return null;
  if (data.entities.some((entity) => entity.projected) || (data.gears?.length ?? 0) > 0) return null;
  const now = measure(data.entities, dimension.type, dimension.refs, dimension.sector);
  const k = value / now;
  if (!(now > 1e-9) || !Number.isFinite(k) || Math.abs(k - 1) < 1e-9) return null;
  const [ox, oy] = originOf(data);
  const entities = data.entities.map((entity): SketchEntity => {
    if (isCsysEntity(data, entity.id)) return entity;
    if (entity.type === "point") return { ...entity, x: ox + ((entity.x ?? 0) - ox) * k, y: oy + ((entity.y ?? 0) - oy) * k };
    return {
      ...entity,
      ...(entity.radius !== undefined ? { radius: entity.radius * k } : {}),
      ...(entity.minorRadius !== undefined ? { minorRadius: entity.minorRadius * k } : {}),
    };
  });
  return { ...data, entities };
}

/** Whether a drag left the curves where they were. */
export function stayedPut(before: SketchData, after: SketchData, ids: readonly number[]): boolean {
  const points = ids.flatMap((id) => {
    const entity = entityOf(before, id);
    return entity ? (entity.type === "point" ? [id] : pointsOf(entity)) : [];
  });
  const size = (data: SketchData, id: number) => entityOf(data, id)?.radius ?? 0;
  return points.every((point) => distance(pointAt(before.entities, point), pointAt(after.entities, point)) < 1e-6) && ids.every((id) => Math.abs(size(before, id) - size(after, id)) < 1e-6);
}

/** The stored constraints a failed solve blames, without those the edit itself adds. */
export function blamed(result: SolveResult, added: readonly number[]): number[] {
  return result.failed.filter((id) => id < FOUND_ID_BASE && !added.includes(id));
}

/** A grip on an arc: a point kept on it, which a drag pulls so that the arc passes under the cursor. */
export function arcGrip(arc: SketchEntity, at: Vec2): { entity: SketchEntity; constraint: Constraint } {
  return {
    entity: { id: GRIP_ID, type: "point", x: at[0], y: at[1] },
    constraint: { id: ANCHOR_ID_BASE - 1, type: "pointOnCircle", refs: [GRIP_ID, arc.id] },
  };
}
