// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, Vec2 } from "../engine/types";
import { curveOf, distance, distanceToEntity, dot, midOf, pointAt, polar, polylineOf, sub, unit } from "./geometry";
import { constraintExists, entityOf, isCsysEntity, isRound, type Constraint, type SketchData } from "./model";
import { tangentSense } from "./spline";

/** The geometric constraints offered to the user, in the order of Geometric Constraints dialog. */
export const CONSTRAINT_KINDS = [
  "coincident",
  "pointOnCurve",
  "tangent",
  "parallel",
  "perpendicular",
  "horizontal",
  "vertical",
  "horizontalAlignment",
  "verticalAlignment",
  "midpoint",
  "collinear",
  "concentric",
  "equalLength",
  "equalRadius",
  "symmetric",
  "fixed",
  "constantLength",
  "constantAngle",
  "rigidSet",
] as const;
export type ConstraintKind = (typeof CONSTRAINT_KINDS)[number];

export const CONSTRAINT_LABELS: Record<ConstraintKind, string> = {
  coincident: "Coincident",
  pointOnCurve: "Point on Curve",
  tangent: "Tangent",
  parallel: "Parallel",
  perpendicular: "Perpendicular",
  horizontal: "Horizontal",
  vertical: "Vertical",
  horizontalAlignment: "Horizontal Alignment",
  verticalAlignment: "Vertical Alignment",
  midpoint: "Midpoint",
  collinear: "Collinear",
  concentric: "Concentric",
  equalLength: "Equal Length",
  equalRadius: "Equal Radius",
  symmetric: "Make Symmetric",
  fixed: "Fixed",
  constantLength: "Constant Length",
  constantAngle: "Constant Angle",
  rigidSet: "Rigid Set",
};

/** Kinds that need no second object: one selection step in the dialog. */
export const SINGLE_STEP: ReadonlySet<ConstraintKind> = new Set(["horizontal", "vertical", "fixed", "constantLength", "constantAngle", "rigidSet"]);

/** The kind under which a stored constraint is shown. */
export function kindOf(type: string): ConstraintKind | null {
  if (type === "pointOnLine" || type === "pointOnCircle") return "pointOnCurve";
  if (type === "equal") return "equalLength";
  if (type === "splineTangent") return "tangent";
  if (type === "symmetricX" || type === "symmetricY") return "symmetric";
  return (CONSTRAINT_KINDS as readonly string[]).includes(type) ? (type as ConstraintKind) : null;
}

type Planned = { type: string; refs: number[]; ends?: "start" | "end"; sector?: [1 | -1, 1 | -1] };

/**
 * The constraints of one kind that a set of objects calls for. Where several objects are
 * constrained to one, the one is the last of the list's "object to constrain to".
 * Returns what is missing, as a sentence, when the objects do not suit the kind.
 */
export function planConstraints(data: SketchData, kind: ConstraintKind, ids: number[]): Planned[] | string {
  const entities = ids.flatMap((id) => entityOf(data, id) ?? []);
  const points = entities.filter((entity) => entity.type === "point");
  const lines = entities.filter((entity) => entity.type === "line");
  const rounds = entities.filter(isRound);
  const curves = entities.filter((entity) => entity.type !== "point");
  const toLast = (list: SketchEntity[], type: string): Planned[] => list.slice(0, -1).map((entity) => ({ type, refs: [entity.id, list.at(-1)!.id] }));
  const only = (count: number) => entities.length === count;

  switch (kind) {
    case "coincident":
      return points.length >= 2 && only(points.length) ? toLast(points, "coincident") : "Select two points";
    case "pointOnCurve":
      if (points.length < 1 || curves.length !== 1 || curves[0]!.type === "spline") return "Select a point and a line, an arc, a circle or an ellipse";
      return points.map((point) => ({ type: curves[0]!.type === "line" ? "pointOnLine" : "pointOnCircle", refs: [point.id, curves[0]!.id] }));
    case "tangent": {
      const spline = curves.find((curve) => curve.type === "spline");
      if (spline && only(2) && curves.length === 2) {
        const other = curves.find((curve) => curve !== spline)!;
        if (other.type === "spline") return "Select a spline and a line, an arc or a circle";
        if (spline.poles || spline.closed) return "Only an open spline through points takes an end tangent";
        const ends = spline.points ?? [];
        const gap = (id: number | undefined) => distanceToEntity(data.entities, other, pointAt(data.entities, id), data.constraints);
        const atStart = gap(ends[0]) <= gap(ends.at(-1));
        return [{ type: "splineTangent", refs: [spline.id, other.id], ends: atStart ? "start" : "end", sector: [tangentSense(data.entities, spline, other, atStart), 1] }];
      }
      const oval = curves.find((curve) => curve.type === "ellipse");
      if (oval && only(2) && curves.length === 2) {
        const other = curves.find((curve) => curve !== oval)!;
        return other.type === "spline" ? "An ellipse can be made tangent to a line, an arc, a circle or an ellipse" : [{ type: "tangent", refs: [other.id, oval.id] }];
      }
      if (!only(2) || curves.length !== 2 || rounds.length === 0) return "Select a line and an arc or circle, or two arcs or circles";
      return [{ type: "tangent", refs: [curves[0]!.id, curves[1]!.id] }];
    }
    case "parallel":
    case "perpendicular":
    case "collinear":
      return lines.length >= 2 && only(lines.length) ? toLast(lines, kind) : "Select two lines";
    case "equalLength":
      return lines.length >= 2 && only(lines.length) ? toLast(lines, "equal") : "Select two lines";
    case "horizontal":
    case "vertical":
      return lines.length >= 1 && only(lines.length) ? lines.map((line) => ({ type: kind, refs: [line.id] })) : "Select one or more lines";
    case "horizontalAlignment":
    case "verticalAlignment":
      return points.length >= 2 && only(points.length) ? toLast(points, kind) : "Select two points";
    case "constantLength":
    case "constantAngle":
      return lines.length >= 1 && only(lines.length) ? lines.map((line) => ({ type: kind, refs: [line.id] })) : "Select one or more lines";
    case "midpoint": {
      const curve = curves[0];
      const takes = curve?.type === "line" || curve?.type === "arc";
      return points.length === 1 && curves.length === 1 && takes && only(2) ? [{ type: "midpoint", refs: [points[0]!.id, curve.id] }] : "Select a point and a line or an arc";
    }
    case "concentric": {
      const centred = entities.filter((entity) => isRound(entity) || entity.type === "ellipse");
      return centred.length >= 2 && only(centred.length) ? toLast(centred, kind) : "Select two arcs, circles or ellipses";
    }
    case "equalRadius": {
      // An ellipse is equal to another by both its radii.
      const ovals = entities.filter((entity) => entity.type === "ellipse");
      if (ovals.length > 0) return ovals.length >= 2 && only(ovals.length) ? toLast(ovals, kind) : "An ellipse can be made equal only to another ellipse";
      return rounds.length >= 2 && only(rounds.length) ? toLast(rounds, kind) : "Select two arcs or circles, or two ellipses";
    }
    case "symmetric":
      return planSymmetric(data, entities);
    case "fixed": {
      if (entities.length === 0) return "Select points, lines, arcs or circles";
      const fixed = new Set<number>();
      // An ellipse is held whole, by itself: its centre alone would leave it free to turn and to grow.
      for (const entity of entities) {
        if (entity.type === "point") fixed.add(entity.id);
        else if (entity.type === "line") fixed.add(entity.p1!).add(entity.p2!);
        else if (entity.type === "spline") for (const point of entity.points ?? []) fixed.add(point);
        else if (entity.type === "ellipse") fixed.add(entity.id);
        else fixed.add(entity.center!);
      }
      return [...fixed].map((point) => ({ type: "fixed", refs: [point] }));
    }
    case "rigidSet": {
      const held = entities.filter((entity) => entity.type !== "ellipse");
      const enough = held.length === entities.length && (curves.length > 0 || points.length >= 2);
      return enough ? [{ type: "rigidSet", refs: held.map((entity) => entity.id) }] : "Select points, lines, arcs, circles or splines";
    }
  }
}

/**
 * Whether an object may be picked at a step of Geometric Constraints for a kind: the type filter of
 * the step, so that a point lying on a line does not stand in the way of the line. `first` is the
 * object picked at the first step.
 */
export function stepAccepts(kind: ConstraintKind, step: number, entity: SketchEntity, first?: SketchEntity): boolean {
  const point = entity.type === "point";
  switch (kind) {
    case "coincident":
    case "horizontalAlignment":
    case "verticalAlignment":
      return point;
    // Either order: the point then the curve, or the curve then the point.
    case "pointOnCurve":
      return step === 0 || !first ? true : first.type === "point" ? !point : point;
    case "midpoint": {
      const halved = entity.type === "line" || entity.type === "arc";
      return step === 0 || !first ? point || halved : first.type === "point" ? halved : point;
    }
    case "tangent":
      return !point;
    case "parallel":
    case "perpendicular":
    case "collinear":
    case "equalLength":
    case "horizontal":
    case "vertical":
    case "constantLength":
    case "constantAngle":
      return entity.type === "line";
    case "concentric":
      return isRound(entity) || entity.type === "ellipse";
    case "equalRadius":
      return step > 0 && first ? (first.type === "ellipse") === (entity.type === "ellipse") && (isRound(entity) || entity.type === "ellipse") : isRound(entity) || entity.type === "ellipse";
    case "symmetric":
      if (step === 2) return entity.type === "line";
      if (step === 1 && first) return isRound(first) ? isRound(entity) : entity.type === first.type;
      return true;
    case "fixed":
      return true;
    case "rigidSet":
      return entity.type !== "ellipse";
  }
}

/** Primary object, secondary object, then the centerline. */
function planSymmetric(data: SketchData, entities: SketchEntity[]): Planned[] | string {
  const needs = "Select two points, two lines or two arcs or circles, then the centerline";
  if (entities.length !== 3) return needs;
  const [first, second, axis] = entities as [SketchEntity, SketchEntity, SketchEntity];
  if (axis.type !== "line" || first.type !== second.type || first.type === "spline") return needs;
  const pair = (a: number, b: number): Planned => ({ type: "symmetric", refs: [a, b, axis.id] });
  if (first.type === "point") return [pair(first.id, second.id)];
  if (isRound(first)) {
    const plan = [pair(first.center!, second.center!)];
    if (first.type === "circle" || second.type === "circle") plan.push({ type: "equalRadius", refs: [first.id, second.id] });
    else plan.push(pair(first.p1!, second.p2!), pair(first.p2!, second.p1!));
    return plan;
  }
  // Each end of the first line goes with the end of the second that is nearest to its mirror image.
  const a = pointAt(data.entities, axis.p1);
  const d = unit(sub(pointAt(data.entities, axis.p2), a));
  const mirrored = (at: Vec2): Vec2 => {
    const along = dot(sub(at, a), d);
    return [2 * (a[0] + d[0] * along) - at[0], 2 * (a[1] + d[1] * along) - at[1]];
  };
  const image = mirrored(pointAt(data.entities, first.p1));
  const straight = distance(image, pointAt(data.entities, second.p1)) <= distance(image, pointAt(data.entities, second.p2));
  return straight ? [pair(first.p1!, second.p1!), pair(first.p2!, second.p2!)] : [pair(first.p1!, second.p2!), pair(first.p2!, second.p1!)];
}

export interface Offer {
  kind: ConstraintKind;
  /** The selection is already constrained this way: shown greyed. */
  exists: boolean;
}

/** Relations that cannot hold together on the same objects: one stored, the other is not offered. */
const OPPOSITES: Readonly<Record<string, string>> = { horizontal: "vertical", vertical: "horizontal", parallel: "perpendicular", perpendicular: "parallel" };

const sameRefs = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((ref) => b.includes(ref));

/** The constraints a selection can receive, for the shortcut toolbar. */
export function offersFor(data: SketchData, ids: number[]): Offer[] {
  return CONSTRAINT_KINDS.flatMap((kind) => {
    const plan = planConstraints(data, kind, ids);
    if (typeof plan === "string" || plan.length === 0) return [];
    const contradicted = plan.some((planned) => OPPOSITES[planned.type] !== undefined && data.constraints.some((stored) => stored.type === OPPOSITES[planned.type] && sameRefs(stored.refs, planned.refs)));
    if (contradicted) return [];
    return [{ kind, exists: plan.every((planned) => constraintExists(data, planned.type, planned.refs)) }];
  });
}

/** Constraint kinds whose symbol stays visible when "Display Sketch Constraints" is off. */
const ALWAYS_SHOWN: ReadonlySet<ConstraintKind> = new Set(["coincident", "pointOnCurve", "midpoint", "tangent", "concentric"]);

export interface Glyph {
  constraint: number;
  kind: ConstraintKind;
  /** Where the symbol is attached, in sketch coordinates. */
  at: Vec2;
  /** Rank among the symbols attached at the same place, which are laid out side by side. */
  slot: number;
  /** Drawn on the point itself rather than beside it. */
  onPoint: boolean;
}

function anchorOf(data: SketchData, entity: SketchEntity): Vec2 {
  if (entity.type === "point") return pointAt(data.entities, entity.id);
  const curve = curveOf(data.entities, entity);
  if (!curve) {
    const polyline = polylineOf(data.entities, entity, data.constraints);
    return polyline[Math.floor(polyline.length / 2)] ?? [0, 0];
  }
  return midOf(curve) ?? (curve.kind === "circle" ? polar(curve.centre, curve.radius, Math.PI / 4) : [0, 0]);
}

function junctionOf(data: SketchData, refs: readonly number[]): Vec2 | null {
  const ends = refs.map((ref) => {
    const entity = entityOf(data, ref);
    return entity && entity.type !== "point" ? [entity.p1, entity.p2].flatMap((point) => (point === undefined ? [] : [pointAt(data.entities, point)])) : [];
  });
  if (ends.length !== 2) return null;
  for (const a of ends[0]!) for (const b of ends[1]!) if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) return a;
  return null;
}

/**
 * The symbols of the geometric constraints: one per constrained object, beside it. The `found`
 * relations shown are laid out after the stored ones, whatever `all` says.
 */
export function glyphsOf(data: SketchData, all: boolean, found: Constraint[] = []): Glyph[] {
  const glyphs: Glyph[] = [];
  const used = new Map<string, number>();
  const shown = data.constraints.filter((constraint) => {
    const kind = kindOf(constraint.type);
    return kind !== null && (all || ALWAYS_SHOWN.has(kind));
  });
  for (const constraint of [...shown, ...found]) {
    const kind = kindOf(constraint.type);
    if (!kind) continue;
    if (kind === "fixed" && isCsysEntity(data, constraint.refs[0]!)) continue;
    if (constraint.gear !== undefined) continue;
    const onPoint = kind === "coincident" || kind === "pointOnCurve" || kind === "midpoint";
    // A constraint between a point and something else is marked at the point only.
    const targets = onPoint ? constraint.refs.slice(0, 1) : kind === "symmetric" ? constraint.refs.slice(0, 2) : constraint.refs;
    // A tangency where two curves meet is marked once, at that point, not in the middle of a long side.
    const junction = kind === "tangent" ? junctionOf(data, constraint.refs) : null;
    for (const ref of junction ? targets.slice(0, 1) : targets) {
      const entity = entityOf(data, ref);
      if (!entity) continue;
      const at = junction ?? anchorOf(data, entity);
      const key = onPoint ? "" : `${at[0].toFixed(6)},${at[1].toFixed(6)}`;
      const slot = onPoint ? 0 : (used.get(key) ?? 0);
      if (!onPoint) used.set(key, slot + 1);
      glyphs.push({ constraint: constraint.id, kind, at, slot, onPoint });
    }
  }
  return glyphs;
}

/** What a constraint says, for the relations list of an object. */
export function describeConstraint(data: SketchData, constraint: Constraint, labelOf: (entity: SketchEntity) => string): string {
  const kind = kindOf(constraint.type);
  const names = constraint.refs.flatMap((ref) => {
    const entity = entityOf(data, ref);
    return entity ? [labelOf(entity)] : [];
  });
  return `${kind ? CONSTRAINT_LABELS[kind].replace("Make ", "") : constraint.type}: ${names.join(", ")}`;
}
