// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, Vec2 } from "../engine/types";
import { add, angleOf, closestOn, cross, curveOf, distance, dot, intersections, midOf, parameterOf, perp, pointAt, polar, quadrantsOf, scale, sub, tangentAt, unit, withinCurve, type Curve } from "./geometry";
import { axisOf, isCsysEntity, ownerOf, type Draft, type SketchData } from "./model";

/** Snap Point options, those that have a meaning in a sketch of lines, arcs and points. */
export const SNAP_TYPES = ["end", "mid", "control", "intersection", "centre", "quadrant", "existing", "tangent", "onCurve"] as const;
export type SnapType = (typeof SNAP_TYPES)[number];

/**
 * Control Point takes the ends and middles of lines and arcs, the centres of circles and the
 * existing points. It starts off: on, it would bring them back whatever their own toggles say.
 */
export const SNAP_OFF_BY_DEFAULT: ReadonlySet<SnapType> = new Set(["control"]);
export const CONTROL_POINT_TYPES: ReadonlySet<SnapType> = new Set(["end", "mid", "centre", "existing"]);

/** The type a point of `type` is snapped as, or null when neither its toggle nor Control Point is on. */
export function snapsAs<T extends string>(type: T, enabled: ReadonlySet<string>): T | "control" | null {
  if (enabled.has(type)) return type;
  return CONTROL_POINT_TYPES.has(type as SnapType) && enabled.has("control") ? "control" : null;
}

export const SNAP_LABELS: Record<SnapType, string> = {
  end: "End Point",
  mid: "Mid Point",
  control: "Control Point",
  centre: "Arc Center",
  quadrant: "Quadrant Point",
  intersection: "Intersection",
  existing: "Existing Point",
  tangent: "Tangent Point",
  onCurve: "Point on Curve",
};

export interface SnapHit {
  type: SnapType;
  at: Vec2;
  /** The existing point snapped to. */
  point?: number;
  /** The curve or curves snapped to. */
  curves?: number[];
  /** What a Control Point snap found there. */
  controlOf?: SnapType;
}

export interface SnapOptions {
  /** Reach of a snap, in sketch units. */
  tolerance: number;
  enabled: ReadonlySet<SnapType>;
  /** Entities that do not attract: those of the curve being drawn. */
  exclude?: ReadonlySet<number>;
  /** Ends and middles of the edges of the model, on the plane of the sketch: they attract, and leave no constraint. */
  model?: readonly { type: "end" | "mid"; at: Vec2 }[];
  /** The start of a line being drawn: the points where a line from it touches a circle or an arc attract. */
  tangentFrom?: Vec2;
}

function candidateCurves(data: SketchData, options: SnapOptions): { entity: SketchEntity; curve: Curve; axis: boolean }[] {
  return data.entities.flatMap((entity) => {
    const curve = options.exclude?.has(entity.id) ? null : curveOf(data.entities, entity);
    return curve ? [{ entity, curve, axis: axisOf(data, entity.id) !== null }] : [];
  });
}

/** The snap point within reach of the cursor: a definite point if there is one, else a place on a curve. */
export function snapPoint(data: SketchData, cursor: Vec2, options: SnapOptions): SnapHit | null {
  const { tolerance, enabled, exclude } = options;
  let best: SnapHit | null = null;
  let bestDistance = tolerance;
  const offer = (hit: SnapHit) => {
    const d = distance(hit.at, cursor);
    const type = snapsAs(hit.type, enabled);
    if (type && d < bestDistance) [best, bestDistance] = [type === hit.type ? hit : { ...hit, type, controlOf: hit.type }, d];
  };

  for (const entity of data.entities) {
    if (entity.type !== "point" || exclude?.has(entity.id)) continue;
    if (entity.id === data.csys.xEnd || entity.id === data.csys.yEnd) continue;
    const owner = entity.id === data.csys.origin ? undefined : ownerOf(data, entity.id);
    const type: SnapType = !owner ? "existing" : owner.center === entity.id ? "centre" : "end";
    offer({ type, at: pointAt(data.entities, entity.id), point: entity.id });
  }
  for (const extra of options.model ?? []) offer({ type: extra.type, at: extra.at });
  const curves = candidateCurves(data, options);
  for (const { entity, curve, axis } of curves) {
    if (axis) continue;
    const mid = midOf(curve);
    if (mid) offer({ type: "mid", at: mid, curves: [entity.id] });
    for (const at of quadrantsOf(curve)) offer({ type: "quadrant", at, curves: [entity.id] });
    if (options.tangentFrom) for (const at of tangentPoints(curve, options.tangentFrom)) offer({ type: "tangent", at, curves: [entity.id] });
  }
  const near = curves.filter(({ curve, axis }) => distance(closestOn(curve, cursor, axis), cursor) < tolerance * 2);
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      for (const at of intersections(near[i]!.curve, near[j]!.curve, near[i]!.axis, near[j]!.axis)) {
        offer({ type: "intersection", at, curves: [near[i]!.entity.id, near[j]!.entity.id] });
      }
    }
  }
  if (best || !enabled.has("onCurve")) return best;

  // A drawn curve is preferred to an axis, which reaches everywhere.
  for (const wantAxis of [false, true]) {
    for (const { entity, curve, axis } of curves) {
      if (axis !== wantAxis) continue;
      const at = closestOn(curve, cursor, axis);
      if (distance(at, cursor) < bestDistance) [best, bestDistance] = [{ type: "onCurve", at, curves: [entity.id] }, distance(at, cursor)];
    }
    if (best) return best;
  }
  return null;
}

/** Where a line from `from` touches a circle or an arc: none from inside the circle or on it. */
export function tangentPoints(curve: Curve, from: Vec2): Vec2[] {
  if (curve.kind === "line") return [];
  const d = distance(curve.centre, from);
  if (d <= curve.radius * (1 + 1e-9)) return [];
  const [base, half] = [angleOf(curve.centre, from), Math.acos(curve.radius / d)];
  return [base + half, base - half].map((angle) => polar(curve.centre, curve.radius, angle)).filter((at) => curve.kind === "circle" || withinCurve(curve, parameterOf(curve, at), 1e-6));
}

/** Turns a snap into the constraints Monge3D recognises from it, on a point just created there. */
export function constrainToSnap(draft: Draft, point: number, hit: SnapHit | null): void {
  if (!hit) return;
  const onCurve = (curve: number) => {
    const entity = draft.entity(curve);
    if (entity && entity.type !== "spline") draft.constrain(entity.type === "line" ? "pointOnLine" : "pointOnCircle", [point, curve]);
  };
  const type = hit.controlOf ?? hit.type;
  if (hit.point !== undefined) draft.constrain("coincident", [point, hit.point]);
  else if (type === "mid" && draft.entity(hit.curves?.[0])?.type === "line") draft.constrain("midpoint", [point, hit.curves![0]!]);
  else if (type !== "mid") for (const curve of hit.curves ?? []) onCurve(curve);
}

export type LineRelation = "horizontal" | "vertical" | "parallel" | "perpendicular" | "collinear" | "tangent";

export interface Inference {
  /** Where the click would land. */
  at: Vec2;
  snap: SnapHit | null;
  /** The constraint inferred for the line being drawn, with the curve it relates to. */
  relation: { type: LineRelation; other?: number } | null;
  /** Dashed lines to the points the position is aligned with. */
  helpers: Vec2[][];
}

export interface InferOptions extends SnapOptions {
  /** Angular reach of horizontal, vertical, parallel and perpendicular, in radians. */
  snapAngle: number;
  /** The start of the line being drawn. Without it only the position is inferred. */
  from?: Vec2;
  /** An arc or a line ending where the line starts: a candidate for tangent. */
  previous?: number;
  /** Alt held: nothing is inferred and nothing attracts. */
  suppressed?: boolean;
}

interface Direction {
  type: LineRelation;
  d: Vec2;
  other?: number;
}

function directionCandidates(data: SketchData, options: InferOptions): Direction[] {
  const candidates: Direction[] = [];
  const from = options.from!;
  const previous = options.previous === undefined ? undefined : data.entities.find((entity) => entity.id === options.previous);
  const previousCurve = previous && curveOf(data.entities, previous);
  // Tangent comes first: leaving an arc along its tangent, it is the tangency that must hold.
  if (previous && previousCurve && previousCurve.kind === "arc") candidates.push({ type: "tangent", d: tangentAt(previousCurve, from), other: previous.id });
  candidates.push({ type: "horizontal", d: [1, 0] }, { type: "vertical", d: [0, 1] });
  for (const entity of data.entities) {
    if (entity.type !== "line" || isCsysEntity(data, entity.id) || options.exclude?.has(entity.id)) continue;
    const a = pointAt(data.entities, entity.p1);
    const b = pointAt(data.entities, entity.p2);
    if (distance(a, b) < 1e-9) continue;
    const d = unit(sub(b, a));
    if (Math.abs(d[0]) < 1e-9 || Math.abs(d[1]) < 1e-9) continue;
    const onLine = Math.abs(cross(sub(from, a), d)) < options.tolerance * 0.25;
    candidates.push({ type: onLine ? "collinear" : "parallel", d, other: entity.id }, { type: "perpendicular", d: perp(d), other: entity.id });
  }
  return candidates;
}

/**
 * What is inferred for a click at the cursor: the snap point, the relation of the line being
 * drawn to the axes and to the other lines, and the points it is aligned with.
 */
export function infer(data: SketchData, cursor: Vec2, options: InferOptions): Inference {
  const nothing: Inference = { at: cursor, snap: null, relation: null, helpers: [] };
  if (options.suppressed) return nothing;
  const hit = snapPoint(data, cursor, options);
  const { from } = options;

  const towards = (target: Vec2): Direction | null => {
    if (!from || distance(from, target) < 1e-9) return null;
    const heading = unit(sub(target, from));
    let found: Direction | null = null;
    let bestSine = Math.sin(options.snapAngle);
    for (const candidate of directionCandidates(data, options)) {
      const sine = Math.abs(cross(heading, candidate.d));
      // Strictly less: the first candidate wins a tie.
      if (sine < bestSine) [found, bestSine] = [candidate, sine];
      // Within reach, tangency to the arc being left is not given up for an axis that happens to be closer.
      if (found?.type === "tangent") break;
    }
    return found;
  };

  if (hit?.type === "tangent") return { at: hit.at, snap: hit, relation: { type: "tangent", other: hit.curves![0] }, helpers: [] };
  if (hit && hit.type !== "onCurve") {
    // The point wins over the direction: the line ends on it, and keeps the relation it nearly has.
    const kept = towards(hit.at);
    return { at: hit.at, snap: hit, relation: kept ? { type: kept.type, other: kept.other } : null, helpers: [] };
  }

  let at = hit?.at ?? cursor;
  let snap = hit;
  const direction = towards(cursor);
  if (from && distance(from, cursor) > 1e-9) {
    if (direction) {
      const along = add(from, scale(direction.d, dot(sub(cursor, from), direction.d)));
      const curve = hit?.curves && data.entities.find((entity) => entity.id === hit.curves![0]);
      const resolved = curve && curveOf(data.entities, curve);
      // The line keeps its direction and stops on the curve the cursor is on.
      const crossing = resolved
        ? intersections({ kind: "line", a: from, b: add(from, direction.d) }, resolved, true, axisOf(data, curve!.id) !== null).sort((p, q) => distance(p, cursor) - distance(q, cursor))[0]
        : undefined;
      if (crossing && distance(crossing, cursor) < options.tolerance * 1.5) at = crossing;
      else [at, snap] = [along, null];
    }
  }

  const helpers: Vec2[][] = [];
  if (!snap) {
    const free = (axis: 0 | 1) => !direction || Math.abs(direction.d[axis]) > 0.999;
    for (const axis of [0, 1] as const) {
      if (!free(axis) && direction) continue;
      let aligned: Vec2 | null = null;
      let nearest = options.tolerance;
      for (const entity of data.entities) {
        if (entity.type !== "point" || options.exclude?.has(entity.id) || entity.id === data.csys.xEnd || entity.id === data.csys.yEnd) continue;
        const p = pointAt(data.entities, entity.id);
        const off = Math.abs(p[axis] - at[axis]);
        if (from && Math.abs(p[axis] - from[axis]) < 1e-9) continue;
        if (off < nearest && distance(p, at) > options.tolerance) [aligned, nearest] = [p, off];
      }
      if (aligned) {
        at = axis === 0 ? [aligned[0], at[1]] : [at[0], aligned[1]];
        helpers.push([aligned, at]);
      }
    }
    // The second alignment may have moved the position off the first helper line.
    for (const helper of helpers) helper[1] = at;
  }
  return { at, snap, relation: direction ? { type: direction.type, other: direction.other } : null, helpers };
}
