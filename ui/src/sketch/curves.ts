// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, Vec2 } from "../engine/types";
import {
  add,
  angleOf,
  arcPolyline,
  closestOn,
  cross,
  curveOf,
  distance,
  dot,
  intersections,
  lerp,
  parameterOf,
  perp,
  pointAtParameter,
  polar,
  polylineOf,
  scale,
  sub,
  tangentAt,
  TAU,
  turn,
  unit,
  type Curve,
} from "./geometry";
import {
  alongEllipse,
  ellipseNormal,
  ellipseOf,
  ellipsePoint,
  ellipsePolylineCrossings,
  ellipseSegmentCrossings,
  ellipseSpan,
  ellipseTangent,
  isPartialEllipse,
  nearestOnEllipse,
  withinEllipse,
  type EllipseShape,
} from "./ellipse";
import { axisOf, coincidentWith, entityOf, isCsysEntity, ownerOf, pointsOf, type Constraint, type Draft, type SketchData } from "./model";
import { isDimension } from "./dimensions";
import { samples, throughPoints } from "./spline";

// The curve editing commands of the sketch: Quick Trim, Quick Extend, Make Corner, Fillet,
// Chamfer, Offset, Mirror and Pattern. Each works on a Draft and leaves the constraints
// consistent: what tied a point that moved is dropped, and what the result calls for is added.

interface Cut {
  /** Parameter along the curve being cut. */
  t: number;
  at: Vec2;
  /** The curve that cuts. */
  by: number;
}

function cutsOf(data: SketchData, entity: SketchEntity, extended: boolean): { curve: Curve; cuts: Cut[] } | null {
  const curve = curveOf(data.entities, entity);
  if (!curve) return null;
  const cuts: Cut[] = [];
  for (const other of data.entities) {
    if (other.id === entity.id) continue;
    const boundary = curveOf(data.entities, other);
    if (other.type === "spline" || other.type === "ellipse") {
      // A spline or an ellipse cuts as its polyline does: a crossing found on two pieces at their common point is one cut.
      const polyline = polylineOf(data.entities, other, data.constraints, true);
      const found: Vec2[] = [];
      for (let k = 0; k + 1 < polyline.length; k++) {
        for (const at of intersections(curve, { kind: "line", a: polyline[k]!, b: polyline[k + 1]! }, extended, false)) {
          if (!found.some((seen) => distance(seen, at) < 1e-9)) found.push(at);
        }
      }
      for (const at of found) cuts.push({ t: parameterOf(curve, at), at, by: other.id });
    }
    if (!boundary) continue;
    for (const at of intersections(curve, boundary, extended, axisOf(data, other.id) !== null)) cuts.push({ t: parameterOf(curve, at), at, by: other.id });
  }
  return { curve, cuts: cuts.sort((a, b) => a.t - b.t) };
}

function span(curve: Curve): number {
  return curve.kind === "line" ? 1 : curve.kind === "arc" ? curve.sweep : TAU;
}

export interface Portion {
  entity: number;
  /** The cuts bounding the portion; null where it runs to an end of the curve. */
  lower: Cut | null;
  upper: Cut | null;
  /** For display. */
  polyline: Vec2[];
}

function portionPolyline(curve: Curve, from: number, to: number): Vec2[] {
  if (curve.kind === "line") return [pointAtParameter(curve, from), pointAtParameter(curve, to)];
  const sweep = to >= from ? to - from : to - from + TAU;
  return arcPolyline(curve.centre, pointAtParameter(curve, from), sweep);
}

/**
 * The portion of an ellipse Quick Trim removes, between the cuts of `ellipseCuts`. Null for the middle of a part of an ellipse, which would take a second ellipse kept the same.
 */
function ellipsePortion(data: SketchData, entity: SketchEntity, at: Vec2): Portion | null {
  const shape = ellipseOf(data.entities, entity);
  const cuts = ellipseCuts(data, entity, shape).filter((cut) => !isCsysEntity(data, cut.by));
  const t = alongEllipse(shape, at);
  if (shape.whole) {
    if (cuts.length < 2) return { entity: entity.id, lower: null, upper: null, polyline: ellipseSpan(shape, 0, TAU) };
    const upper = cuts.find((cut) => cut.t > t) ?? cuts[0]!;
    const lower = [...cuts].reverse().find((cut) => cut.t < t) ?? cuts.at(-1)!;
    return { entity: entity.id, lower, upper, polyline: ellipseSpan(shape, lower.t, upper.t >= lower.t ? upper.t : upper.t + TAU) };
  }
  const margin = 1e-7;
  const inside = cuts.filter((cut) => cut.t > margin && cut.t < shape.sweep - margin);
  const lower = [...inside].reverse().find((cut) => cut.t < t) ?? null;
  const upper = inside.find((cut) => cut.t > t) ?? null;
  if (lower && upper) return null;
  return { entity: entity.id, lower, upper, polyline: ellipseSpan(shape, lower?.t ?? 0, upper?.t ?? shape.sweep) };
}

/** The part of a curve Quick Trim would remove for a pick at `at`: between the two nearest crossings. */
export function trimPortion(data: SketchData, id: number, at: Vec2): Portion | null {
  const entity = data.entities.find((candidate) => candidate.id === id);
  if (!entity || entity.type === "point" || isCsysEntity(data, id)) return null;
  if (entity.type === "ellipse") return ellipsePortion(data, entity, at);
  const found = cutsOf(data, entity, false);
  if (!found) return null;
  // Only the curves of the sketch bound a trim: an axis would leave a stub between itself and the curve that bounds it on the screen.
  const { curve } = found;
  const cuts = found.cuts.filter((cut) => !isCsysEntity(data, cut.by));
  const t = parameterOf(curve, at);
  const margin = 1e-7;
  if (curve.kind === "circle") {
    if (cuts.length < 2) return { entity: id, lower: null, upper: null, polyline: portionPolyline(curve, 0, TAU - 1e-9) };
    const upper = cuts.find((cut) => cut.t > t) ?? cuts[0]!;
    const lower = [...cuts].reverse().find((cut) => cut.t < t) ?? cuts.at(-1)!;
    return { entity: id, lower, upper, polyline: portionPolyline(curve, lower.t, upper.t) };
  }
  const inside = cuts.filter((cut) => cut.t > margin && cut.t < span(curve) - margin);
  const lower = [...inside].reverse().find((cut) => cut.t < t) ?? null;
  const upper = inside.find((cut) => cut.t > t) ?? null;
  return { entity: id, lower, upper, polyline: portionPolyline(curve, lower?.t ?? 0, upper?.t ?? span(curve)) };
}

/** Drops what held a point that is about to move elsewhere. */
function release(draft: Draft, point: number): void {
  draft.removeConstraints(draft.data.constraints.filter((constraint) => constraint.refs.includes(point)).map((constraint) => constraint.id));
  draft.removeConstraints(draft.data.references.filter((constraint) => constraint.refs.includes(point)).map((constraint) => constraint.id));
}

function releaseLength(draft: Draft, curve: number): void {
  const sized = new Set(["length", "equal", "midpoint"]);
  draft.removeConstraints(draft.data.constraints.filter((constraint) => sized.has(constraint.type) && constraint.refs.includes(curve)).map((constraint) => constraint.id));
}

function putOn(draft: Draft, point: number, curve: number): void {
  const entity = draft.entity(curve);
  // Two crossing curves both trimmed at their crossing: their ends meet, one coincidence instead of each on the other.
  const owner = ownerOf(draft.data, point);
  const met = entity && owner ? [entity.p1, entity.p2].find((end) => end !== undefined && distance(draft.at(end), draft.at(point)) < 1e-9) : undefined;
  const onOwner = (constraint: Constraint) => (constraint.type === "pointOnLine" || constraint.type === "pointOnCircle") && constraint.refs[0] === met && constraint.refs[1] === owner?.id;
  if (met !== undefined && draft.data.constraints.some(onOwner)) {
    draft.removeConstraints(draft.data.constraints.filter(onOwner).map((constraint) => constraint.id));
    draft.constrain("coincident", [met, point]);
    return;
  }
  // No relation holds a point on a spline yet: the end is left where the spline crossed.
  if (entity && entity.type !== "spline") draft.constrain(entity.type === "line" ? "pointOnLine" : "pointOnCircle", [point, curve]);
}

function moveEnd(draft: Draft, entity: SketchEntity, end: "p1" | "p2", cut: Cut): void {
  const point = entity[end]!;
  release(draft, point);
  releaseLength(draft, entity.id);
  draft.movePoint(point, cut.at);
  putOn(draft, point, cut.by);
}

/**
 * Where the other curves cross an ellipse as drawn, or the whole of it, by parameter from its start. A line crosses it
 * exactly; another curve crosses it where its polyline does, the end put on that curve then held there
 * exactly by the solver.
 */
function ellipseCuts(data: SketchData, entity: SketchEntity, shape: EllipseShape, whole = false): Cut[] {
  const cuts: Cut[] = [];
  const drawn = whole ? { ...shape, whole: true } : shape;
  for (const other of data.entities) {
    if (other.id === entity.id || other.type === "point") continue;
    const polyline = polylineOf(data.entities, other, data.constraints, true);
    const found =
      other.type === "line"
        ? ellipseSegmentCrossings(drawn, polyline[0]!, polyline[1]!, axisOf(data, other.id) !== null).filter((point) => withinEllipse(drawn, point))
        : ellipsePolylineCrossings(drawn, polyline);
    for (const point of found) cuts.push({ t: alongEllipse(shape, point), at: point, by: other.id });
  }
  return cuts.sort((a, b) => a.t - b.t);
}

/** Quick Trim: removes the portion found by `trimPortion`. Returns whether anything changed. */
export function trim(draft: Draft, portion: Portion): boolean {
  const entity = draft.entity(portion.entity);
  if (!entity) return false;
  const { lower, upper } = portion;
  if (!lower && !upper) {
    draft.remove([entity.id]);
    return true;
  }
  if (entity.type === "ellipse" && entity.p1 === undefined) {
    // What is left of a whole ellipse is the part from the upper cut round to the lower one.
    entity.p1 = draft.point(upper!.at);
    entity.p2 = draft.point(lower!.at);
    putOn(draft, entity.p1, upper!.by);
    putOn(draft, entity.p2, lower!.by);
    return true;
  }
  if (entity.type === "circle") {
    // What is left of a circle is an arc from the upper cut round to the lower one, about the same centre point.
    const centre = entity.center!;
    const id = draft.data.nextId++;
    const arc: SketchEntity = { id, type: "arc", center: centre, p1: draft.point(upper!.at), p2: draft.point(lower!.at), ...(entity.construction ? { construction: true } : {}) };
    draft.data.entities = draft.data.entities.map((candidate) => (candidate.id === entity.id ? arc : candidate));
    for (const constraint of [...draft.data.constraints, ...draft.data.references]) constraint.refs = constraint.refs.map((ref) => (ref === entity.id ? id : ref));
    putOn(draft, arc.p1!, upper!.by);
    putOn(draft, arc.p2!, lower!.by);
    return true;
  }
  if (lower && upper) {
    // The middle goes: the curve keeps its start, and a new curve takes over its end point.
    const tail = entity.p2!;
    const fresh = draft.point(lower.at);
    let piece: SketchEntity;
    if (entity.type === "line") {
      piece = { id: draft.data.nextId++, type: "line", p1: draft.point(upper.at), p2: tail };
      draft.constrain("collinear", [entity.id, piece.id]);
    } else {
      piece = { id: draft.data.nextId++, type: "arc", center: draft.point(draft.at(entity.center)), p1: draft.point(upper.at), p2: tail };
      draft.constrain("coincident", [piece.center!, entity.center!]);
    }
    if (entity.construction) piece.construction = true;
    releaseLength(draft, entity.id);
    entity.p2 = fresh;
    draft.data.entities.push(piece);
    putOn(draft, fresh, lower.by);
    putOn(draft, piece.p1!, upper.by);
    return true;
  }
  if (lower) moveEnd(draft, entity, "p2", lower);
  else moveEnd(draft, entity, "p1", upper!);
  return true;
}

export interface Extension {
  entity: number;
  end: "p1" | "p2";
  cut: Cut;
  polyline: Vec2[];
}

/** Quick Extend: the end of the curve nearest to `at`, carried on to the first curve it meets. */
export function extension(data: SketchData, id: number, at: Vec2): Extension | null {
  const entity = data.entities.find((candidate) => candidate.id === id);
  if (entity && isPartialEllipse(entity)) return ellipseExtension(data, entity, at);
  if (!entity || (entity.type !== "line" && entity.type !== "arc") || isCsysEntity(data, id)) return null;
  const found = cutsOf(data, entity, true);
  if (!found) return null;
  const { curve, cuts } = found;
  const length = span(curve);
  const end: "p1" | "p2" = parameterOf(curve, at) > length / 2 && parameterOf(curve, at) <= length + 1e-9 ? "p2" : "p1";
  const margin = 1e-7;
  let cut: Cut | undefined;
  if (curve.kind === "line") {
    cut = end === "p2" ? cuts.find((candidate) => candidate.t > 1 + margin) : [...cuts].reverse().find((candidate) => candidate.t < -margin);
  } else {
    const beyond = cuts.filter((candidate) => candidate.t > length + margin && candidate.t < TAU - margin);
    cut = end === "p2" ? beyond[0] : beyond.at(-1);
  }
  if (!cut) return null;
  const from = end === "p2" ? length : 0;
  const polyline = curve.kind === "line" ? [pointAtParameter(curve, from), cut.at] : end === "p2" ? portionPolyline(curve, length, cut.t) : portionPolyline(curve, cut.t, TAU);
  return { entity: id, end, cut, polyline };
}

/** A part of an ellipse carried on along the ellipse from its end nearer to `at`. */
function ellipseExtension(data: SketchData, entity: SketchEntity, at: Vec2): Extension | null {
  const shape = ellipseOf(data.entities, entity);
  const margin = 1e-7;
  const beyond = ellipseCuts(data, entity, shape, true).filter((candidate) => candidate.t > shape.sweep + margin && candidate.t < TAU - margin);
  const end: "p1" | "p2" = alongEllipse(shape, at) > shape.sweep / 2 ? "p2" : "p1";
  const cut = end === "p2" ? beyond[0] : beyond.at(-1);
  if (!cut) return null;
  return { entity: entity.id, end, cut, polyline: end === "p2" ? ellipseSpan(shape, shape.sweep, cut.t) : ellipseSpan(shape, cut.t, TAU) };
}

export function extend(draft: Draft, found: Extension): boolean {
  const entity = draft.entity(found.entity);
  if (!entity) return false;
  moveEnd(draft, entity, found.end, found.cut);
  return true;
}

export interface CurvePick {
  id: number;
  at: Vec2;
}

/** The end of a line or an arc that lies beyond a position, seen from where the curve was picked. */
function endBeyond(curve: Curve, picked: Vec2, corner: Vec2): "p1" | "p2" {
  const [tp, tc] = [parameterOf(curve, picked), parameterOf(curve, corner)];
  if (curve.kind === "line") return tc > tp ? "p2" : "p1";
  // On an arc the corner may lie on its extension, past either end.
  const past = (t: number) => (t > TAU - (TAU - (curve.kind === "arc" ? curve.sweep : TAU)) / 2 ? t - TAU : t);
  return past(tc) > past(tp) ? "p2" : "p1";
}

/** Make Corner: trims or extends two curves to where they meet, keeping the sides they were picked on. */
export function makeCorner(draft: Draft, first: CurvePick, second: CurvePick): string | null {
  const [a, b] = [draft.entity(first.id), draft.entity(second.id)];
  const [ca, cb] = [a && curveOf(draft.data.entities, a), b && curveOf(draft.data.entities, b)];
  if (!a || !b || !ca || !cb || a.id === b.id || ca.kind === "circle" || cb.kind === "circle") return "Select two lines or arcs";
  if (isCsysEntity(draft.data, a.id) || isCsysEntity(draft.data, b.id)) return "The sketch axes cannot be trimmed";
  const middle = lerp(first.at, second.at, 0.5);
  const corner = intersections(ca, cb, true, true).sort((p, q) => distance(p, middle) - distance(q, middle))[0];
  if (!corner) return "These curves do not meet, even extended";
  const ends = [
    { entity: a, end: endBeyond(ca, first.at, corner) },
    { entity: b, end: endBeyond(cb, second.at, corner) },
  ];
  for (const { entity, end } of ends) {
    release(draft, entity[end]!);
    releaseLength(draft, entity.id);
    draft.movePoint(entity[end]!, corner);
  }
  draft.constrain("coincident", [ends[0]!.entity[ends[0]!.end]!, ends[1]!.entity[ends[1]!.end]!]);
  return null;
}

interface CornerGeometry {
  corner: Vec2;
  /** Unit directions from the corner along each line, on the sides that are kept. */
  u: [Vec2, Vec2];
  /** The ends of the two lines that sit at the corner. */
  ends: ["p1" | "p2", "p1" | "p2"];
  /** Half the angle between the two lines. */
  half: number;
  /** How far the kept sides run from the corner. */
  room: number;
  /** How far each kept side runs from the corner. */
  rooms: [number, number];
}

function cornerOf(data: SketchData, first: CurvePick, second: CurvePick): CornerGeometry | string {
  const [a, b] = [data.entities.find((entity) => entity.id === first.id), data.entities.find((entity) => entity.id === second.id)];
  if (!a || !b || a.id === b.id || a.type !== "line" || b.type !== "line") return "Select two lines: chamfers between arcs are not available";
  if (isCsysEntity(data, a.id) || isCsysEntity(data, b.id)) return "The sketch axes cannot be trimmed";
  const [ca, cb] = [curveOf(data.entities, a) as Extract<Curve, { kind: "line" }>, curveOf(data.entities, b) as Extract<Curve, { kind: "line" }>];
  const corner = intersections(ca, cb, true, true)[0];
  if (!corner) return "Parallel lines have no corner";
  const side = (curve: Extract<Curve, { kind: "line" }>, picked: Vec2) => {
    const direction = unit(sub(curve.b, curve.a));
    const far = distance(curve.a, corner) > distance(curve.b, corner) ? curve.a : curve.b;
    let along = dot(sub(picked, corner), direction);
    // A pick at the corner itself says nothing: the longer side is kept.
    if (Math.abs(along) < 1e-9) along = dot(sub(far, corner), direction);
    const u = scale(direction, Math.sign(along) || 1);
    const [pa, pb] = [dot(sub(curve.a, corner), u), dot(sub(curve.b, corner), u)];
    return { u, end: (pa < pb ? "p1" : "p2") as "p1" | "p2", room: Math.max(pa, pb) };
  };
  const [sa, sb] = [side(ca, first.at), side(cb, second.at)];
  const half = Math.acos(Math.max(-1, Math.min(1, dot(sa.u, sb.u)))) / 2;
  if (half < 1e-6 || half > Math.PI / 2 - 1e-6) return "Parallel lines have no corner";
  return { corner, u: [sa.u, sb.u], ends: [sa.end, sb.end], half, room: Math.min(sa.room, sb.room), rooms: [sa.room, sb.room] };
}

/** The radius of the fillet that follows the cursor: for two lines, the one whose tangent points are as far from the corner as the cursor is; otherwise the one through the cursor. */
export function filletRadiusAt(data: SketchData, first: CurvePick, second: CurvePick, cursor: Vec2): number | null {
  const shape = filletShape(data, first, second, null, { cursor });
  return typeof shape === "string" ? null : shape.radius;
}

export interface FilletOptions {
  /** Chooses among the solutions, and gives the radius when none is typed. */
  cursor?: Vec2;
  /** The complementary arc of the same circle, between the same tangent points. */
  alternate?: boolean;
}

export interface FilletShape {
  centre: Vec2;
  radius: number;
  /** Tangent points on the picked curves, in the order of the picks. */
  tangents: Vec2[];
  /** Whether the arc turns counter-clockwise from the first tangent point to the second. */
  ccw: boolean;
  polyline: Vec2[];
}

function shapeOf(centre: Vec2, radius: number, tangents: Vec2[], ccw: boolean): FilletShape {
  const [from, to]: [Vec2, Vec2] = ccw ? [tangents[0]!, tangents[1]!] : [tangents[1]!, tangents[0]!];
  return { centre, radius, tangents, ccw, polyline: arcPolyline(centre, from, turn(angleOf(centre, to) - angleOf(centre, from)) || TAU) };
}

/**
 * A condition on a circle of centre (x, y) and radius r:
 * `quadratic` (x^2 + y^2 - r^2) + row[0] x + row[1] y + row[2] r + row[3] = 0.
 * All quadratic conditions share that quadratic part, so their differences are linear.
 */
interface Condition {
  quadratic: boolean;
  row: [number, number, number, number];
}

/** Tangency to a line on one side of it, or to a circle from outside (`side` 1) or inside (-1). */
function tangency(curve: Curve, side: 1 | -1): Condition {
  if (curve.kind === "line") {
    const normal = perp(unit(sub(curve.b, curve.a)));
    return { quadratic: false, row: [normal[0], normal[1], -side, -dot(normal, curve.a)] };
  }
  const { centre, radius } = curve;
  return { quadratic: true, row: [-2 * centre[0], -2 * centre[1], -2 * radius * side, dot(centre, centre) - radius * radius] };
}

type Vec3 = [number, number, number];
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The circles meeting three conditions: two linear ones and a quadratic one after elimination, or three linear ones. */
function circlesMeeting(conditions: Condition[]): { centre: Vec2; radius: number }[] {
  const quadratics = conditions.filter((condition) => condition.quadratic).map((condition) => condition.row);
  const rows = conditions.filter((condition) => !condition.quadratic).map((condition) => condition.row);
  for (const row of quadratics.slice(1)) rows.push(row.map((value, k) => value - quadratics[0]![k]!) as Condition["row"]);
  const normals = rows.map((row): Vec3 => [row[0], row[1], row[2]]);
  const found: Vec3[] = [];
  if (quadratics.length === 0) {
    const [a, b, c] = normals as [Vec3, Vec3, Vec3];
    const [bc, ca, ab] = [cross3(b, c), cross3(c, a), cross3(a, b)];
    const det = dot3(a, bc);
    if (Math.abs(det) < 1e-12) return [];
    const [ha, hb, hc] = rows.map((row) => -row[3]) as Vec3;
    found.push([0, 1, 2].map((k) => (ha * bc[k]! + hb * ca[k]! + hc * ab[k]!) / det) as Vec3);
  } else {
    const [n1, n2] = normals as [Vec3, Vec3];
    const along = cross3(n1, n2);
    const [n11, n22, n12] = [dot3(n1, n1), dot3(n2, n2), dot3(n1, n2)];
    const det = n11 * n22 - n12 * n12;
    if (det < 1e-12 * n11 * n22) return [];
    const [h1, h2] = [-rows[0]![3], -rows[1]![3]];
    const [k1, k2] = [(h1 * n22 - h2 * n12) / det, (h2 * n11 - h1 * n12) / det];
    const origin = [0, 1, 2].map((k) => k1 * n1[k]! + k2 * n2[k]!) as Vec3;
    const length = Math.sqrt(dot3(along, along));
    const d: Vec3 = [along[0] / length, along[1] / length, along[2] / length];
    const g = quadratics[0]!;
    const metric = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] - u[2] * v[2];
    const linear = (u: Vec3) => g[0] * u[0] + g[1] * u[1] + g[2] * u[2];
    const [qa, qb, qc] = [metric(d, d), 2 * metric(origin, d) + linear(d), metric(origin, origin) + linear(origin) + g[3]];
    const roots: number[] = [];
    if (Math.abs(qa) < 1e-12) {
      if (Math.abs(qb) > 1e-12) roots.push(-qc / qb);
    } else {
      let discriminant = qb * qb - 4 * qa * qc;
      // A discriminant a rounding below zero is a double root: the circle just reaches a curve.
      if (discriminant < 0 && discriminant > -1e-9 * Math.max(1, qb * qb)) discriminant = 0;
      if (discriminant >= 0) roots.push((-qb + Math.sqrt(discriminant)) / (2 * qa), (-qb - Math.sqrt(discriminant)) / (2 * qa));
    }
    for (const t of roots) found.push([origin[0] + t * d[0], origin[1] + t * d[1], origin[2] + t * d[2]]);
  }
  return found.filter((circle) => circle[2] > 1e-9).map((circle) => ({ centre: [circle[0], circle[1]], radius: circle[2] }));
}

/** Where a circle tangent to a curve touches it. */
function touchOn(curve: Curve, centre: Vec2, radius: number): Vec2 | null {
  if (curve.kind === "line") return closestOn(curve, centre, true);
  const apart = distance(centre, curve.centre);
  if (apart < 1e-12) return null;
  const spoke = scale(sub(centre, curve.centre), curve.radius / apart);
  const [near, far] = [add(curve.centre, spoke), sub(curve.centre, spoke)];
  return Math.abs(distance(near, centre) - radius) <= Math.abs(distance(far, centre) - radius) ? near : far;
}

/**
 * Between concentric curves a typed radius repeats what the two tangencies already fix, and the
 * general solution finds nothing: the fillet lies in the ring, of radius (R1 - R2) / 2, or wraps the
 * inner curve, of radius (R1 + R2) / 2, its centre in the direction of the cursor. Null when the
 * curves are not concentric.
 */
function concentricShape(curves: Curve[], radius: number, cursor: Vec2): FilletShape | string | null {
  const [a, b] = curves;
  if (!a || !b || a.kind === "line" || b.kind === "line" || distance(a.centre, b.centre) > 1e-9) return null;
  const [outer, inner] = a.radius >= b.radius ? [a.radius, b.radius] : [b.radius, a.radius];
  if (outer - inner < 1e-9) return "The curves lie on the same circle";
  const exact = [(outer - inner) / 2, (outer + inner) / 2].find((candidate) => Math.abs(radius - candidate) <= 1e-6 * Math.max(1, outer));
  if (exact === undefined) return `Between concentric curves the fillet radius is ${Number(((outer - inner) / 2).toFixed(6))} or ${Number(((outer + inner) / 2).toFixed(6))}`;
  const away = sub(cursor, a.centre);
  const direction: Vec2 = Math.hypot(away[0], away[1]) > 1e-12 ? unit(away) : [1, 0];
  const centre = add(a.centre, scale(direction, outer - exact));
  const tangents = curves.map((curve) => touchOn(curve, centre, exact));
  if (tangents.some((at) => at === null)) return null;
  // The tangent points lie opposite each other on the fillet: of its two halves, the one nearer the cursor.
  const halves = [true, false].map((ccw) => shapeOf(centre, exact, tangents as Vec2[], ccw));
  const nearness = (shape: FilletShape) => Math.min(...shape.polyline.map((at) => distance(at, cursor)));
  return nearness(halves[0]!) <= nearness(halves[1]!) ? halves[0]! : halves[1]!;
}

/**
 * A fillet tangent to two curves, of a given radius or through the cursor, or tangent to three
 * curves and running from the first to the second through its tangent point on the third.
 * Of the solutions, the one whose arc passes nearest the cursor is kept, then the one whose
 * tangent points are nearest the picks.
 */
function roundShape(data: SketchData, picks: CurvePick[], radius: number | null, options: FilletOptions): FilletShape | string {
  if (picks.some((pick) => entityOf(data, pick.id)?.type === "ellipse")) {
    if (picks.length !== 2) return "A fillet tangent to three curves takes lines, arcs or circles";
    return ellipseFilletShape(data, picks, radius, options);
  }
  const curves: Curve[] = [];
  for (const pick of picks) {
    const entity = entityOf(data, pick.id);
    const curve = entity && entity.type !== "point" ? curveOf(data.entities, entity) : null;
    if (!curve) return "Select lines, arcs or circles";
    curves.push(curve);
  }
  if (new Set(picks.map((pick) => pick.id)).size !== picks.length) return "Select different curves";
  const cursor = options.cursor ?? lerp(picks[0]!.at, picks[1]!.at, 0.5);
  let extra: Condition | null = null;
  if (picks.length === 2) {
    if (radius === null) extra = tangency({ kind: "circle", centre: cursor, radius: 0 }, 1);
    else if (radius > 0) extra = { quadratic: false, row: [0, 0, 1, -radius] };
    else return "The radius must be greater than 0";
  }
  if (picks.length === 2 && radius !== null) {
    const concentric = concentricShape(curves, radius, cursor);
    if (typeof concentric === "string") return concentric;
    if (concentric) return options.alternate ? shapeOf(concentric.centre, concentric.radius, concentric.tangents, !concentric.ccw) : concentric;
  }
  let best: { shape: FilletShape; score: number } | null = null;
  for (let signs = 0; signs < 1 << curves.length; signs++) {
    const conditions = curves.map((curve, k) => tangency(curve, signs & (1 << k) ? -1 : 1));
    if (extra) conditions.push(extra);
    for (const circle of circlesMeeting(conditions)) {
      const touching = curves.map((curve) => touchOn(curve, circle.centre, circle.radius));
      if (touching.some((at) => at === null)) continue;
      const tangents = touching as Vec2[];
      const [t0, t1, t2] = [tangents[0]!, tangents[1]!, tangents[2]];
      if (distance(t0, t1) < 1e-9) continue;
      const turnTo = (at: Vec2) => turn(angleOf(circle.centre, at) - angleOf(circle.centre, t0));
      const ccw = t2 ? turnTo(t2) < turnTo(t1) : cross(sub(t0, circle.centre), sub(t1, circle.centre)) > 0;
      const shape = shapeOf(circle.centre, circle.radius, tangents, ccw);
      const [from, to]: [Vec2, Vec2] = ccw ? [t0, t1] : [t1, t0];
      const start = angleOf(circle.centre, from);
      const arc: Curve = { kind: "arc", centre: circle.centre, radius: circle.radius, start, sweep: turn(angleOf(circle.centre, to) - start), a: from, b: to };
      const nearCursor = picks.length === 2 ? distance(cursor, closestOn(arc, cursor)) : 0;
      const score = nearCursor + 0.25 * picks.reduce((sum, pick, k) => sum + distance(pick.at, tangents[k]!), 0);
      if (!best || score < best.score) best = { shape, score };
    }
  }
  if (!best) {
    if (picks.length === 3) return "No arc is tangent to these three curves";
    return radius === null ? "No fillet passes through the cursor: move it between the curves, or type the radius" : "No arc of this radius is tangent to both curves";
  }
  const { shape } = best;
  return picks.length === 2 && options.alternate ? shapeOf(shape.centre, shape.radius, shape.tangents, !shape.ccw) : shape;
}

/** The point of a curve nearest to `p`, a line taken whole, and how far it is. */
function nearestOn(data: SketchData, entity: SketchEntity, p: Vec2): { at: Vec2; gap: number } | null {
  if (entity.type === "ellipse") {
    const near = nearestOnEllipse(ellipseOf(data.entities, entity), p);
    return { at: near.at, gap: near.distance };
  }
  const curve = curveOf(data.entities, entity);
  if (!curve) return null;
  if (curve.kind === "line") {
    const at = closestOn(curve, p, true);
    return { at, gap: distance(at, p) };
  }
  const apart = distance(p, curve.centre);
  if (apart < 1e-12) return null;
  return { at: add(curve.centre, scale(sub(p, curve.centre), curve.radius / apart)), gap: Math.abs(apart - curve.radius) };
}

/** The unit normal of a curve at a point of it. */
function normalOn(data: SketchData, entity: SketchEntity, at: Vec2): Vec2 {
  if (entity.type === "ellipse") {
    const shape = ellipseOf(data.entities, entity);
    return ellipseNormal(shape, alongEllipse(shape, at) + shape.start);
  }
  return perp(tangentAt(curveOf(data.entities, entity)!, at));
}

/**
 * A fillet of an ellipse: the circle as far from both curves as its radius, typed or through the cursor,
 * found by Newton's method from each side of each curve at the picks, each curve touched where it is
 * nearest. The solution kept is chosen as for other curves.
 */
function ellipseFilletShape(data: SketchData, picks: CurvePick[], radius: number | null, options: FilletOptions): FilletShape | string {
  const entities = picks.map((pick) => entityOf(data, pick.id));
  if (entities.some((entity) => !entity || entity.type === "point" || entity.type === "spline")) return "Select lines, arcs, circles or ellipses";
  if (picks[0]!.id === picks[1]!.id) return "Select different curves";
  if (radius !== null && !(radius > 0)) return "The radius must be greater than 0";
  const curves = entities as SketchEntity[];
  const cursor = options.cursor ?? lerp(picks[0]!.at, picks[1]!.at, 0.5);
  const scaleOf = Math.max(1, ...picks.map((pick) => Math.hypot(pick.at[0], pick.at[1])));
  const found: { centre: Vec2; radius: number }[] = [];
  for (const [k, pick] of picks.entries()) {
    const foot = nearestOn(data, curves[k]!, pick.at);
    if (!foot) continue;
    const reach = radius ?? Math.max(distance(cursor, foot.at), 1e-3);
    for (const side of [1, -1]) {
      let centre = add(foot.at, scale(normalOn(data, curves[k]!, foot.at), side * reach));
      let r = reach;
      let converged = false;
      for (let step = 0; step < 40 && !converged; step++) {
        const near = curves.map((curve) => nearestOn(data, curve, centre));
        if (near.some((one) => !one || one.gap < 1e-12)) break;
        const rows = near.map((one) => [...scale(sub(centre, one!.at), 1 / one!.gap), -1, one!.gap - r]);
        if (radius === null) {
          const apart = Math.max(distance(centre, cursor), 1e-12);
          rows.push([...scale(sub(centre, cursor), 1 / apart), -1, apart - r]);
        }
        const move = radius === null ? solve3(rows) : solve2(rows.map((row) => [row[0]!, row[1]!, row[3]!]));
        if (!move) break;
        centre = sub(centre, [move[0]!, move[1]!]);
        if (radius === null) r -= move[2]!;
        converged = Math.hypot(...move) < 1e-11 * scaleOf;
      }
      const near = curves.map((curve) => nearestOn(data, curve, centre));
      if (converged && r > 1e-9 && near.every((one) => one && Math.abs(one.gap - r) < 1e-7 * scaleOf) && !found.some((seen) => distance(seen.centre, centre) < 1e-6 * scaleOf)) {
        found.push({ centre, radius: r });
      }
    }
  }
  let best: { shape: FilletShape; score: number } | null = null;
  for (const circle of found) {
    const tangents = curves.map((curve) => nearestOn(data, curve, circle.centre)!.at);
    if (distance(tangents[0]!, tangents[1]!) < 1e-9) continue;
    const ccw = cross(sub(tangents[0]!, circle.centre), sub(tangents[1]!, circle.centre)) > 0;
    const shape = shapeOf(circle.centre, circle.radius, tangents, ccw);
    const nearCursor = Math.min(...shape.polyline.map((at) => distance(at, cursor)));
    const score = nearCursor + 0.25 * picks.reduce((sum, pick, k) => sum + distance(pick.at, tangents[k]!), 0);
    if (!best || score < best.score) best = { shape, score };
  }
  if (!best) return radius === null ? "No fillet passes through the cursor: move it between the curves, or type the radius" : "No arc of this radius is tangent to both curves";
  return options.alternate ? shapeOf(best.shape.centre, best.shape.radius, best.shape.tangents, !best.shape.ccw) : best.shape;
}

/** The solution of a b = c for rows [a0, a1, c]; null when singular. */
function solve2(rows: number[][]): number[] | null {
  const [[a, b, e], [c, d, f]] = rows as [[number, number, number], [number, number, number]];
  const det = a * d - b * c;
  return Math.abs(det) < 1e-14 ? null : [(e * d - b * f) / det, (a * f - e * c) / det];
}

/** The solution of a x = c for rows [a0, a1, a2, c], by Cramer's rule; null when singular. */
function solve3(rows: number[][]): number[] | null {
  const m = rows.map((row) => [row[0]!, row[1]!, row[2]!] as Vec3);
  const det = dot3(m[0]!, cross3(m[1]!, m[2]!));
  if (Math.abs(det) < 1e-14) return null;
  return [0, 1, 2].map((k) => {
    const n = m.map((row, r) => row.map((value, j) => (j === k ? rows[r]![3]! : value)) as Vec3);
    return dot3(n[0]!, cross3(n[1]!, n[2]!)) / det;
  });
}

const bothLines = (data: SketchData, first: CurvePick, second: CurvePick) => [first, second].every((pick) => entityOf(data, pick.id)?.type === "line");

/** The fillet of two curves; `radius` null takes it from the cursor. */
export function filletShape(data: SketchData, first: CurvePick, second: CurvePick, radius: number | null, options: FilletOptions = {}): FilletShape | string {
  if (!bothLines(data, first, second)) return roundShape(data, [first, second], radius, options);
  const geometry = cornerOf(data, first, second);
  if (typeof geometry === "string") return geometry;
  if (radius === null) {
    if (!options.cursor) return "Type the radius";
    radius = Math.min(distance(options.cursor, geometry.corner), geometry.room * 0.999) * Math.tan(geometry.half);
  }
  const reach = radius / Math.tan(geometry.half);
  if (!(radius > 0)) return "The radius must be greater than 0";
  if (reach > geometry.room + 1e-9) return "The radius is too large for these lines";
  const tangents: [Vec2, Vec2] = [add(geometry.corner, scale(geometry.u[0], reach)), add(geometry.corner, scale(geometry.u[1], reach))];
  const centre = add(geometry.corner, scale(unit(add(geometry.u[0], geometry.u[1])), radius / Math.sin(geometry.half)));
  const ccw = cross(sub(tangents[0], centre), sub(tangents[1], centre)) > 0;
  return shapeOf(centre, radius, tangents, options.alternate ? !ccw : ccw);
}

/** The fillet tangent to three curves, its radius found; the third is the one deleted. */
export function filletThreeShape(data: SketchData, picks: [CurvePick, CurvePick, CurvePick]): FilletShape | string {
  return roundShape(data, picks, null, {});
}

/**
 * Before a fillet or a chamfer moves the corner ends of two lines, what held the corner is carried by a point
 * left at the sharp corner, held on both lines: the dimensions to the corner and its relations to other objects
 * keep their meaning, and a length of either line becomes the distance from that point to the line's far end.
 * Nothing is made when nothing but the two lines held the corner.
 */
function keepCorner(draft: Draft, picks: [CurvePick, CurvePick], geometry: CornerGeometry): void {
  const lines = picks.map((pick) => draft.entity(pick.id)!);
  const ends = [0, 1].map((k) => lines[k]![geometry.ends[k]!]!);
  const far = [0, 1].map((k) => lines[k]![geometry.ends[k] === "p1" ? "p2" : "p1"]!);
  const touches = (constraint: Constraint) => constraint.refs.some((ref) => ends.includes(ref));
  const between = (constraint: Constraint) => constraint.refs.every((ref) => ends.includes(ref));
  const lengths = (constraint: Constraint) => constraint.type === "length" && constraint.refs.length === 1 && lines.some((line) => line.id === constraint.refs[0]);
  const all = [...draft.data.constraints, ...draft.data.references];
  if (!all.some((constraint) => (touches(constraint) && !between(constraint)) || lengths(constraint))) return;
  const corner = draft.point(geometry.corner);
  draft.constrain("pointOnLine", [corner, lines[0]!.id]);
  draft.constrain("pointOnLine", [corner, lines[1]!.id]);
  for (const list of [draft.data.constraints, draft.data.references]) {
    for (const constraint of list) {
      if (lengths(constraint)) {
        const k = lines.findIndex((line) => line.id === constraint.refs[0]);
        constraint.type = "distance";
        constraint.refs = [corner, far[k]!];
      } else if (touches(constraint) && !between(constraint)) {
        constraint.refs = constraint.refs.map((ref) => (ends.includes(ref) ? corner : ref));
      }
    }
  }
  // Both ends tied the same way to one object now tie the corner twice.
  const seen = new Set<string>();
  const twice = draft.data.constraints.filter((constraint) => {
    if (!constraint.refs.includes(corner) || isDimension(constraint)) return false;
    const key = `${constraint.type}:${[...constraint.refs].sort((a, b) => a - b).join(",")}`;
    return seen.has(key) || !seen.add(key);
  });
  draft.removeConstraints(twice.map((constraint) => constraint.id));
}

function trimToCorner(draft: Draft, picks: [CurvePick, CurvePick], geometry: CornerGeometry, targets: [Vec2, Vec2]): [number, number] {
  keepCorner(draft, picks, geometry);
  return [0, 1].map((k) => {
    const entity = draft.entity(picks[k]!.id)!;
    const point = entity[geometry.ends[k]!]!;
    release(draft, point);
    releaseLength(draft, entity.id);
    draft.movePoint(point, targets[k]!);
    return point;
  }) as [number, number];
}

/** As `endToTrim`, for a part of an ellipse. */
function ellipseEndToTrim(shape: EllipseShape, at: Vec2, ahead: Vec2): "p1" | "p2" {
  const forward = dot(ahead, ellipseTangent(shape, at)) > 0;
  const t = alongEllipse(shape, at);
  const along = t > (shape.sweep + TAU) / 2 ? t - TAU : t;
  if (forward && along > 1e-9) return "p2";
  if (!forward && along < shape.sweep - 1e-9) return "p1";
  return along <= shape.sweep / 2 ? "p1" : "p2";
}

/**
 * The end of a line or an arc to move to `at` so that the part ahead of `at`, along `ahead`, goes:
 * the fillet leaves the curve in the direction the removed part ran.
 */
function endToTrim(curve: Curve, at: Vec2, ahead: Vec2): "p1" | "p2" {
  const forward = dot(ahead, tangentAt(curve, at)) > 0;
  const length = span(curve);
  const t = parameterOf(curve, at);
  // Off an arc, a point is before its start or past its end, whichever half of the gap it lies in.
  const along = curve.kind === "arc" && t > (curve.sweep + TAU) / 2 ? t - TAU : t;
  if (forward && along > 1e-9) return "p2";
  if (!forward && along < length - 1e-9) return "p1";
  return along <= length / 2 ? "p1" : "p2";
}

/**
 * Draws the arc of a fillet and ties it to the first two picks. A trimmed line or arc loses what
 * lies beyond the tangent point on the side the arc leaves towards (`departsCcw` gives that arc's
 * turn, the short one for two curves even when the alternate is drawn); a circle is never
 * trimmed, the arc end is put on it.
 */
function placeFillet(draft: Draft, picks: [CurvePick, CurvePick], shape: FilletShape, trimInputs: boolean, corner: CornerGeometry | null, departsCcw: boolean): SketchEntity {
  const tangents = shape.tangents as [Vec2, Vec2];
  const arc = draft.arc(shape.centre, tangents[shape.ccw ? 0 : 1], tangents[shape.ccw ? 1 : 0]);
  const arcEnds = shape.ccw ? [arc.p1!, arc.p2!] : [arc.p2!, arc.p1!];
  if (trimInputs && corner) {
    const moved = trimToCorner(draft, picks, corner, tangents);
    for (const k of [0, 1]) draft.constrain("coincident", [arcEnds[k]!, moved[k]!]);
  } else {
    picks.forEach((pick, k) => {
      const entity = draft.entity(pick.id)!;
      // A whole ellipse, as a circle, has no end to trim.
      if (!trimInputs || entity.type === "circle" || (entity.type === "ellipse" && !isPartialEllipse(entity))) return putOn(draft, arcEnds[k]!, entity.id);
      const at = tangents[k]!;
      const spoke = perp(sub(at, shape.centre));
      const ahead = (k === 0) === departsCcw ? spoke : scale(spoke, -1);
      const end = entity.type === "ellipse" ? ellipseEndToTrim(ellipseOf(draft.data.entities, entity), at, ahead) : endToTrim(curveOf(draft.data.entities, entity)!, at, ahead);
      const point = entity[end]!;
      release(draft, point);
      releaseLength(draft, entity.id);
      draft.movePoint(point, at);
      draft.constrain("coincident", [arcEnds[k]!, point]);
    });
  }
  for (const pick of picks) draft.constrain("tangent", [pick.id, arc.id]);
  return arc;
}

function trimsAxis(draft: Draft, picks: CurvePick[], trimInputs: boolean): boolean {
  return trimInputs && picks.some((pick) => isCsysEntity(draft.data, pick.id));
}

/** Fillet: an arc tangent to two lines, arcs or circles. Returns the arc, or a sentence saying why not. */
export function fillet(draft: Draft, first: CurvePick, second: CurvePick, radius: number | null, trimInputs: boolean, options: FilletOptions = {}): SketchEntity | string {
  const shape = filletShape(draft.data, first, second, radius, options);
  if (typeof shape === "string") return shape;
  if (trimsAxis(draft, [first, second], trimInputs)) return "The sketch axes cannot be trimmed";
  const corner = bothLines(draft.data, first, second) ? (cornerOf(draft.data, first, second) as CornerGeometry) : null;
  return placeFillet(draft, [first, second], shape, trimInputs, corner, options.alternate ? !shape.ccw : shape.ccw);
}

/** Fillet with Delete Third Curve: tangent to three curves, the third deleted. */
export function filletThree(draft: Draft, picks: [CurvePick, CurvePick, CurvePick], trimInputs: boolean): SketchEntity | string {
  const shape = filletThreeShape(draft.data, picks);
  if (typeof shape === "string") return shape;
  if (isCsysEntity(draft.data, picks[2].id)) return "The sketch axes cannot be deleted";
  if (trimsAxis(draft, picks.slice(0, 2), trimInputs)) return "The sketch axes cannot be trimmed";
  const arc = placeFillet(draft, [picks[0], picks[1]], shape, trimInputs, null, shape.ccw);
  draft.remove([picks[2].id]);
  return arc;
}

/**
 * How a chamfer is sized. Symmetric: one distance from the corner on both lines. Asymmetric: a
 * distance on the first line picked and another on the second. Offset and Angle: a distance on the
 * first line and the angle the chamfer makes with it there, in degrees.
 */
export type ChamferSize = { method: "symmetric"; distance: number } | { method: "asymmetric"; first: number; second: number } | { method: "offsetAngle"; distance: number; angle: number };

/** The two distances from the corner, along the first and the second line, or why the chamfer cannot exist. */
function setbacks(geometry: CornerGeometry, size: ChamferSize): [number, number] | string {
  if (size.method === "symmetric") return [size.distance, size.distance];
  if (size.method === "asymmetric") return [size.first, size.second];
  // In the triangle the chamfer cuts off, the corner angle and the chamfer angle at the first line leave the third angle at the second.
  const angle = (size.angle * Math.PI) / 180;
  const third = Math.PI - 2 * geometry.half - angle;
  if (!(angle > 0) || !(third > 1e-9)) return "The angle must be greater than 0 and leave room for the corner";
  return [size.distance, (size.distance * Math.sin(angle)) / Math.sin(third)];
}

export function chamferShape(data: SketchData, first: CurvePick, second: CurvePick, size: ChamferSize): [Vec2, Vec2] | string {
  const geometry = cornerOf(data, first, second);
  if (typeof geometry === "string") return geometry;
  const back = setbacks(geometry, size);
  if (typeof back === "string") return back;
  if (!(back[0] > 0) || !(back[1] > 0)) return "The distance must be greater than 0";
  if (back[0] > geometry.rooms[0] + 1e-9 || back[1] > geometry.rooms[1] + 1e-9) return "The distance is too large for these lines";
  return [add(geometry.corner, scale(geometry.u[0], back[0])), add(geometry.corner, scale(geometry.u[1], back[1]))];
}

export function chamferDistanceAt(data: SketchData, first: CurvePick, second: CurvePick, cursor: Vec2): number | null {
  const geometry = cornerOf(data, first, second);
  return typeof geometry === "string" ? null : Math.min(distance(cursor, geometry.corner), geometry.room * 0.999);
}

/** The angle a symmetric chamfer makes with the lines of a corner, in degrees: what Offset and Angle starts from. */
export function chamferAngleOf(data: SketchData, first: CurvePick, second: CurvePick): number | null {
  const geometry = cornerOf(data, first, second);
  return typeof geometry === "string" ? null : ((Math.PI / 2 - geometry.half) * 180) / Math.PI;
}

/** Chamfer: a line cutting the corner of two lines, sized as `size` says. */
export function chamfer(draft: Draft, first: CurvePick, second: CurvePick, size: ChamferSize, trimInputs: boolean): SketchEntity | string {
  const ends = chamferShape(draft.data, first, second, size);
  if (typeof ends === "string") return ends;
  const geometry = cornerOf(draft.data, first, second) as CornerGeometry;
  const line = draft.line(ends[0], ends[1]);
  if (trimInputs) {
    const moved = trimToCorner(draft, [first, second], geometry, ends);
    draft.constrain("coincident", [line.p1!, moved[0]]);
    draft.constrain("coincident", [line.p2!, moved[1]]);
  } else {
    draft.constrain("pointOnLine", [line.p1!, first.id]);
    draft.constrain("pointOnLine", [line.p2!, second.id]);
  }
  return line;
}

/** The curves and free points among some entities, the coordinate system left out. */
function copyable(data: SketchData, ids: number[]): SketchEntity[] {
  return data.entities.filter((entity) => ids.includes(entity.id) && !isCsysEntity(data, entity.id) && (entity.type !== "point" || !ownerOf(data, entity.id)));
}

/**
 * Copies curves through a transformation of the plane. A mirror image turns the other way, so the
 * ends of a reflected arc are swapped. Coincidences between the copied curves are copied too.
 * Returns which new entity stands for each original one, points included.
 */
export function copyCurves(draft: Draft, ids: number[], map: (at: Vec2) => Vec2, reflected: boolean, withCoincidences = true): Map<number, number> {
  const images = new Map<number, number>();
  const at = (point: number | undefined) => map(draft.at(point));
  for (const entity of copyable(draft.data, ids)) {
    if (entity.type === "point") {
      images.set(entity.id, draft.point(at(entity.id)));
    } else if (entity.type === "line") {
      const copy = draft.line(at(entity.p1), at(entity.p2), entity.construction);
      images.set(entity.id, copy.id).set(entity.p1!, copy.p1!).set(entity.p2!, copy.p2!);
    } else if (entity.type === "circle") {
      const copy = draft.circle(at(entity.center), entity.radius ?? 0, entity.construction);
      images.set(entity.id, copy.id).set(entity.center!, copy.center!);
    } else if (entity.type === "ellipse") {
      const centre = at(entity.center);
      const shape = ellipseOf(draft.data.entities, entity);
      const major = sub(map(add(shape.centre, scale(shape.u, shape.a))), centre);
      const rotation = (Math.atan2(major[1], major[0]) * 180) / Math.PI;
      const ends: [Vec2, Vec2] | undefined = entity.p1 === undefined ? undefined : reflected ? [at(entity.p2), at(entity.p1)] : [at(entity.p1), at(entity.p2)];
      const copy = draft.ellipse(centre, shape.a, shape.b, rotation, ends);
      if (entity.construction) copy.construction = true;
      images.set(entity.id, copy.id).set(entity.center!, copy.center!);
      if (entity.p1 !== undefined) images.set(entity.p1, reflected ? copy.p2! : copy.p1!).set(entity.p2!, reflected ? copy.p1! : copy.p2!);
    } else if (entity.type === "spline") {
      // A mirror image keeps the order of the points: the curve through their images is the image of the curve.
      const points = entity.points ?? [];
      const copy = draft.spline(points.map(at), { closed: Boolean(entity.closed), poles: Boolean(entity.poles), degree: entity.degree ?? 3, knots: entity.knots });
      if (entity.construction) copy.construction = true;
      images.set(entity.id, copy.id);
      points.forEach((point, k) => images.set(point, copy.points![k]!));
    } else {
      const copy = reflected ? draft.arc(at(entity.center), at(entity.p2), at(entity.p1), entity.construction) : draft.arc(at(entity.center), at(entity.p1), at(entity.p2), entity.construction);
      images.set(entity.id, copy.id).set(entity.center!, copy.center!);
      images.set(entity.p1!, reflected ? copy.p2! : copy.p1!).set(entity.p2!, reflected ? copy.p1! : copy.p2!);
    }
  }
  for (const constraint of withCoincidences ? [...draft.data.constraints] : []) {
    if (constraint.type !== "coincident") continue;
    const [a, b] = [images.get(constraint.refs[0]!), images.get(constraint.refs[1]!)];
    if (a !== undefined && b !== undefined) draft.constrain("coincident", [a, b]);
  }
  return images;
}

/** Mirror Curve: copies kept symmetric to their originals about a line. */
export function mirror(draft: Draft, ids: number[], centerline: number, toReference: boolean): string | null {
  const axis = draft.entity(centerline);
  const sources = copyable(draft.data, ids).filter((entity) => entity.id !== centerline);
  if (!axis || axis.type !== "line") return "Select a line as centerline";
  if (sources.length === 0) return "Select the curves to mirror";
  const a = draft.at(axis.p1);
  const d = unit(sub(draft.at(axis.p2), a));
  const reflect = (at: Vec2): Vec2 => sub(scale(add(a, scale(d, dot(sub(at, a), d))), 2), at);
  const images = copyCurves(draft, sources.map((entity) => entity.id), reflect, true);
  for (const entity of sources) {
    const points = entity.type === "point" ? [entity.id] : pointsOf(entity);
    for (const point of points) draft.constrain("symmetric", [point, images.get(point)!, centerline]);
    if (entity.type === "circle") draft.constrain("equalRadius", [entity.id, images.get(entity.id)!]);
    // Between two ellipses the relation holds the ends of their major radii, and their minor radii equal.
    if (entity.type === "ellipse") draft.constrain("symmetric", [entity.id, images.get(entity.id)!, centerline]);
  }
  if (toReference && !isCsysEntity(draft.data, centerline)) axis.construction = true;
  return null;
}

/** Where Pattern Curve places its copies: along a line by a pitch, or about a point by a pitch angle in degrees. */
export type PatternLayout = { kind: "linear"; line: number; pitch: number } | { kind: "circular"; centre: number; pitch: number };

function placementOf(draft: Draft, layout: PatternLayout, k: number): (at: Vec2) => Vec2 {
  if (layout.kind === "linear") {
    const line = draft.entity(layout.line)!;
    const d = unit(sub(draft.at(line.p2), draft.at(line.p1)));
    return (at) => add(at, scale(d, layout.pitch * k));
  }
  const centre = draft.at(layout.centre);
  return (at) => polar(centre, distance(centre, at), angleOf(centre, at) + (k * layout.pitch * Math.PI) / 180);
}

// Every point of an associative copy is placed by its own relation, and coincidences between the
// copies are not copied: they would repeat what the relations already hold.
function patternStep(draft: Draft, sources: SketchEntity[], k: number, layout: PatternLayout, set: number | null): void {
  const images = copyCurves(draft, sources.map((entity) => entity.id), placementOf(draft, layout, k), false, set === null);
  if (set === null) return;
  const tag = { copy: set, step: k };
  for (const entity of sources) {
    for (const point of entity.type === "point" ? [entity.id] : pointsOf(entity)) {
      if (layout.kind === "linear") draft.constrain("translated", [point, images.get(point)!, layout.line], { value: k * layout.pitch, ...tag });
      else draft.constrain("rotated", [point, images.get(point)!, layout.centre], { value: k * layout.pitch, ...tag });
    }
    if (entity.type === "circle") draft.constrain("equalRadius", [entity.id, images.get(entity.id)!], tag);
    if (entity.type === "ellipse") {
      const value = k * layout.pitch;
      draft.constrain(layout.kind === "linear" ? "translated" : "rotated", [entity.id, images.get(entity.id)!, layout.kind === "linear" ? layout.line : layout.centre], { value, ...tag });
    }
  }
}

/**
 * Pattern Curve: `count` instances, the originals being the first. Associative copies follow their
 * originals and the layout; others are plain curves.
 */
export function pattern(draft: Draft, ids: number[], count: number, layout: PatternLayout, associative = true): string | null {
  const sources = copyable(draft.data, ids).filter((entity) => entity.id !== (layout.kind === "linear" ? layout.line : layout.centre));
  if (sources.length === 0) return "Select the curves to pattern";
  if (!Number.isInteger(count) || count < 2) return "The count must be a whole number, 2 or more";
  if (!Number.isFinite(layout.pitch) || layout.pitch === 0) return "The pitch must be a number other than 0";
  const set = associative ? draft.data.nextId++ : null;
  for (let k = 1; k < count; k++) patternStep(draft, sources, k, layout, set);
  return null;
}

/** The relations of an associative Offset or Pattern Curve, and what its dialog edits. */
export interface CopySet {
  id: number;
  kind: "offset" | "linear" | "circular";
  constraints: Constraint[];
  /** Offset: the distance. Pattern: the pitch, a length or an angle in degrees. */
  value: number;
  /** Pattern: the number of instances, the originals included. */
  count: number;
}

export function copySet(data: SketchData, id: number): CopySet | null {
  const constraints = data.constraints.filter((constraint) => constraint.copy === id);
  if (constraints.length === 0) return null;
  if (constraints[0]!.type === "offset") return { id, kind: "offset", constraints, value: Math.abs(Number(constraints[0]!.value)) / (constraints[0]!.step ?? 1), count: 2 };
  const placing = constraints.find((constraint) => constraint.type === "translated" || constraint.type === "rotated");
  if (!placing) return null;
  const count = Math.max(...constraints.map((constraint) => constraint.step ?? 0)) + 1;
  return { id, kind: placing.type === "translated" ? "linear" : "circular", constraints, value: Number(placing.value) / (placing.step ?? 1), count };
}

/** The associative copy a curve, a point or a relation belongs to, as a copy or as an original. */
export function copySetOf(data: SketchData, id: number): CopySet | null {
  const tagged = data.constraints.find((constraint) => constraint.id === id && constraint.copy !== undefined);
  if (tagged) return copySet(data, tagged.copy!);
  const entity = entityOf(data, id);
  const ids = new Set([id, ...(entity ? pointsOf(entity) : [])]);
  const found = data.constraints.find((constraint) => constraint.copy !== undefined && constraint.refs.slice(0, 2).some((ref) => ids.has(ref)));
  return found ? copySet(data, found.copy!) : null;
}

/** Changes the distance of an associative offset, or the pitch and count of a pattern; the solver moves the copies. */
export function editCopies(draft: Draft, set: CopySet, value: number, count = set.count): string | null {
  if (set.kind === "offset") {
    if (!(value > 0)) return "The distance must be greater than 0";
    for (const constraint of set.constraints) {
      const signed = Math.sign(Number(constraint.value)) * (constraint.step ?? 1) * value;
      const base = draft.entity(constraint.refs[0]);
      const curve = base && curveOf(draft.data.entities, base);
      if (curve && curve.kind !== "line" && !(curve.radius + signed > 1e-9)) return "The distance is too large for one of the arcs";
    }
    for (const constraint of draft.data.constraints) if (constraint.copy === set.id) constraint.value = Math.sign(Number(constraint.value)) * (constraint.step ?? 1) * value;
    return null;
  }
  if (!Number.isInteger(count) || count < 2) return "The count must be a whole number, 2 or more";
  if (!Number.isFinite(value) || value === 0) return "The pitch must be a number other than 0";
  const placing = set.constraints.find((constraint) => constraint.type === "translated" || constraint.type === "rotated")!;
  const layout: PatternLayout = set.kind === "linear" ? { kind: "linear", line: placing.refs[2]!, pitch: value } : { kind: "circular", centre: placing.refs[2]!, pitch: value };
  const owner = (point: number) => ownerOf(draft.data, point) ?? draft.entity(point);
  const placings = set.constraints.filter((constraint) => constraint.type !== "equalRadius");
  const sources = [...new Set(placings.map((constraint) => owner(constraint.refs[0]!)))].filter((entity) => entity !== undefined);
  const extra = set.constraints.filter((constraint) => (constraint.step ?? 0) >= count && constraint.type !== "equalRadius");
  draft.remove(new Set(extra.flatMap((constraint) => owner(constraint.refs[1]!)?.id ?? [])));
  for (const constraint of draft.data.constraints) if (constraint.copy === set.id && constraint.type !== "equalRadius") constraint.value = (constraint.step ?? 1) * value;
  for (let k = set.count; k < count; k++) patternStep(draft, sources, k, layout, set.id);
  return null;
}

interface Oriented {
  entity: SketchEntity;
  /** Whether the chain runs through the curve from p1 to p2. */
  forward: boolean;
}

/** Orders curves end to end where coincident constraints join them; what does not join starts a new chain. */
function chains(data: SketchData, sources: SketchEntity[]): Oriented[][] {
  const left = new Set(sources.filter((entity) => entity.type === "line" || entity.type === "arc"));
  const result: Oriented[][] = sources.filter((entity) => entity.type === "circle").map((entity) => [{ entity, forward: true }]);
  const joins = (point: number, other: number) => coincidentWith(data, point).has(other);
  while (left.size > 0) {
    const seed = left.values().next().value!;
    left.delete(seed);
    const chain: Oriented[] = [{ entity: seed, forward: true }];
    for (const growAtEnd of [true, false]) {
      for (let grew = true; grew; ) {
        grew = false;
        const tip = growAtEnd ? chain.at(-1)! : chain[0]!;
        const open = growAtEnd === tip.forward ? tip.entity.p2! : tip.entity.p1!;
        for (const candidate of left) {
          const atP1 = joins(open, candidate.p1!);
          if (!atP1 && !joins(open, candidate.p2!)) continue;
          left.delete(candidate);
          const oriented = { entity: candidate, forward: growAtEnd ? atP1 : !atP1 };
          if (growAtEnd) chain.push(oriented);
          else chain.unshift(oriented);
          grew = true;
          break;
        }
      }
    }
    result.push(chain);
  }
  return result;
}

/**
 * Offset Curve: copies at a distance, on the side of `towards` for the first curve of each chain.
 * Offset curves that follow one another are joined at their corner. Associative copies are held at
 * the distance by an offset relation each, their free ends level with those of the originals;
 * others are plain curves, with a dimension of their distance when asked. With `copies`, copy k is
 * k distances away, each from the originals; `symmetric` makes as many on the other side.
 */
export function offset(draft: Draft, ids: number[], distanceApart: number, towards: Vec2, withDimension: boolean, associative = true, more: { copies?: number; symmetric?: boolean } = {}): string | null {
  const sources = copyable(draft.data, ids).filter((entity) => entity.type !== "point");
  if (sources.length === 0) return "Select the curves to offset";
  if (sources.some((entity) => entity.type === "spline")) return "Splines cannot be offset yet";
  if (!(distanceApart > 0)) return "The distance must be greater than 0";
  const copies = more.copies ?? 1;
  if (!Number.isInteger(copies) || copies < 1 || copies > 100) return "The number of copies must be a whole number from 1 to 100";
  const ovals = sources.filter((entity) => entity.type === "ellipse");
  const others = sources.filter((entity) => entity.type !== "ellipse");
  const set = associative && others.length > 0 ? draft.data.nextId++ : null;
  for (const flip of more.symmetric ? [1, -1] : [1])
    for (let step = 1; step <= copies; step++) {
      for (const oval of ovals) {
        const refused = offsetEllipse(draft, oval, distanceApart * step, towards, flip);
        if (refused) return refused;
      }
      const refused = others.length > 0 ? offsetPass(draft, others, distanceApart * step, towards, flip, associative || !withDimension, set, step) : null;
      if (refused) return refused;
    }
  return null;
}

/** How far the spline of the offset of an ellipse may stray from the true offset, in sketch units. */
export const ELLIPSE_OFFSET_TOLERANCE = 1e-3;

/**
 * The offset of an ellipse is not an ellipse: it is a spline through points of the true offset, as
 * few as keep it within `ELLIPSE_OFFSET_TOLERANCE`. No relation holds it to the ellipse, which the
 * solver could only do point by point. Inwards, from the smallest radius of curvature b² / a on, the
 * offset would fold on itself.
 */
function offsetEllipse(draft: Draft, entity: SketchEntity, gap: number, towards: Vec2, flip: number): string | null {
  const shape = ellipseOf(draft.data.entities, entity);
  const d = sub(towards, shape.centre);
  const inside = Math.hypot(dot(d, shape.u) / shape.a, dot(d, shape.v) / shape.b) < 1;
  const signed = gap * flip * (inside ? -1 : 1);
  const bend = Math.min(shape.a, shape.b) ** 2 / Math.max(shape.a, shape.b);
  if (signed <= -bend + 1e-9) return "The distance is too large for the ellipse: its offset inwards would fold on itself";
  const along = (t: number) => add(ellipsePoint(shape, t), scale(ellipseNormal(shape, t), signed));
  for (let count = 8; count <= 512; count *= 2) {
    const points = Array.from({ length: shape.whole ? count : count + 1 }, (_, k) => along(shape.start + (shape.sweep * k) / count));
    const spline = throughPoints(points, shape.whole);
    if (!spline) continue;
    const stray = Math.max(...samples(spline, 8).map((at) => Math.abs(nearestOnEllipse(shape, at).distance - Math.abs(signed))));
    if (stray > ELLIPSE_OFFSET_TOLERANCE && count < 512) continue;
    if (stray > ELLIPSE_OFFSET_TOLERANCE) return "The offset of this ellipse cannot be drawn within the tolerance";
    const made = draft.spline(points, { closed: shape.whole, poles: false, degree: 3 });
    if (entity.construction) made.construction = true;
    return null;
  }
  return "The offset of this ellipse cannot be drawn within the tolerance";
}

function offsetPass(draft: Draft, sources: SketchEntity[], gap: number, towards: Vec2, flip: number, undimensioned: boolean, set: number | null, step: number): string | null {
  const data = draft.data;
  let dimensioned = undimensioned;
  for (const chain of chains(data, sources)) {
    const head = chain[0]!;
    const headCurve = curveOf(data.entities, head.entity)!;
    let side: number;
    if (headCurve.kind === "line") side = cross(sub(headCurve.b, headCurve.a), sub(towards, headCurve.a)) >= 0 ? 1 : -1;
    else side = distance(towards, headCurve.centre) < headCurve.radius ? 1 : -1;
    side *= flip;
    if (!head.forward && headCurve.kind !== "circle") side = -side;
    const tail = chain.at(-1)!;
    const entryOf = (link: Oriented) => (link.forward ? link.entity.p1! : link.entity.p2!);
    const exitOf = (link: Oriented) => (link.forward ? link.entity.p2! : link.entity.p1!);
    const closed = chain.length > 1 && coincidentWith(data, exitOf(tail)).has(entryOf(head));

    const made: { source: Oriented; copy: SketchEntity; value: number; level: Set<"first" | "second"> }[] = [];
    for (const [index, link] of chain.entries()) {
      const curve = curveOf(data.entities, link.entity)!;
      // `side` is to the left of the direction of travel along the chain.
      const left = link.forward ? side : -side;
      let copy: SketchEntity;
      if (curve.kind === "line") {
        const shift = scale(perp(unit(sub(curve.b, curve.a))), gap * left);
        copy = draft.line(add(curve.a, shift), add(curve.b, shift), link.entity.construction);
        if (!dimensioned) {
          draft.dimension("pointLineDistance", [copy.p1!, link.entity.id], gap);
          dimensioned = true;
        }
      } else {
        const radius = curve.radius - gap * left;
        if (!(radius > 1e-9)) return "The distance is too large for one of the arcs";
        copy =
          curve.kind === "circle"
            ? draft.circle(curve.centre, radius, link.entity.construction)
            : draft.arc(curve.centre, polar(curve.centre, radius, angleOf(curve.centre, curve.a)), polar(curve.centre, radius, angleOf(curve.centre, curve.b)), link.entity.construction);
      }
      const level = new Set<"first" | "second">();
      if (curve.kind !== "circle" && !closed) {
        if (index === 0) level.add(link.forward ? "first" : "second");
        if (index === chain.length - 1) level.add(link.forward ? "second" : "first");
      }
      made.push({ source: link, copy, value: curve.kind === "line" ? gap * left : -gap * left, level });
    }
    const joins = made.map((link, k) => [link, made[k + 1]] as const).filter((pair) => pair[1] !== undefined) as [(typeof made)[number], (typeof made)[number]][];
    if (closed) joins.push([made.at(-1)!, made[0]!]);
    const tangentAt = (entity: SketchEntity, at: Vec2): Vec2 => {
      const curve = curveOf(draft.data.entities, entity)!;
      return curve.kind === "line" ? unit(sub(curve.b, curve.a)) : unit(perp(sub(at, curve.centre)));
    };
    for (const [before, after] of joins) {
      const exit = before.source.forward ? before.copy.p2! : before.copy.p1!;
      const entry = after.source.forward ? after.copy.p1! : after.copy.p2!;
      // Copies that meet tangentially would meet at a point the solver cannot pin down to first
      // order: each end is held level with its original instead of coincident with the other.
      const joint = draft.at(before.source.forward ? before.source.entity.p2 : before.source.entity.p1);
      if (set !== null && Math.abs(cross(tangentAt(before.source.entity, joint), tangentAt(after.source.entity, joint))) < 1e-6) {
        before.level.add(before.source.forward ? "second" : "first");
        after.level.add(after.source.forward ? "first" : "second");
        continue;
      }
      const [c1, c2] = [curveOf(draft.data.entities, before.copy)!, curveOf(draft.data.entities, after.copy)!];
      const corner = intersections(c1, c2, true, true).sort((p, q) => distance(p, draft.at(exit)) - distance(q, draft.at(exit)))[0];
      if (!corner) continue;
      draft.movePoint(exit, corner);
      draft.movePoint(entry, corner);
      draft.constrain("coincident", [exit, entry]);
    }
    for (const { source, copy, value, level } of set === null ? [] : made) {
      const ends = level.size === 2 ? "both" : level.size === 1 ? [...level][0] : undefined;
      // `step` divides the value back to the distance the dialog edits.
      draft.constrain("offset", [source.entity.id, copy.id], { value, copy: set!, ...(step > 1 ? { step } : {}), ...(ends ? { ends } : {}) });
    }
  }
  return null;
}
