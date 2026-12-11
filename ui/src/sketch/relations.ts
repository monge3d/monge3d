// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchEntity, Vec2 } from "../engine/types";
import { cross, curveOf, distance, dot, lerp, midOf, norm, parameterOf, pointAt, sub, unit, withinCurve, type Curve } from "./geometry";
import { constraintLookup, isCsysEntity, pointsOf, type Constraint, type SketchData } from "./model";

/**
 * A relation the geometry shows and the solver honours during an edit, as found relations:
 * it is never stored, and is found again from the geometry before each edit.
 */
export interface FoundRelation {
  /** Stable while the geometry keeps the relation: what relaxing and converting refer to. */
  key: string;
  type: FoundType;
  refs: number[];
}

export type FoundType = "coincident" | "horizontal" | "vertical" | "parallel" | "perpendicular" | "collinear" | "pointOnLine" | "pointOnCircle" | "tangent" | "equalRadius" | "symmetricX" | "symmetricY";

/** The kinds of relation the finder may look for, as Relation Finder Settings offers them. */
export const FINDER_KINDS = ["coincident", "pointOnCurve", "horizontal", "vertical", "parallel", "perpendicular", "collinear", "tangent", "equalRadius", "symmetric"] as const;
export type FinderKind = (typeof FINDER_KINDS)[number];
export type RelationFinder = Record<FinderKind, boolean>;

export const FINDER_LABELS: Record<FinderKind, string> = {
  coincident: "Coincident",
  pointOnCurve: "Point on Curve",
  horizontal: "Horizontal",
  vertical: "Vertical",
  parallel: "Parallel",
  perpendicular: "Perpendicular",
  collinear: "Collinear",
  tangent: "Tangent",
  equalRadius: "Equal Radius",
  symmetric: "Symmetric about the Sketch Axes",
};

export const ALL_FOUND: RelationFinder = Object.fromEntries(FINDER_KINDS.map((kind) => [kind, true])) as RelationFinder;

const kindOfFound = (type: FoundType): FinderKind =>
  type === "pointOnLine" || type === "pointOnCircle" ? "pointOnCurve" : type === "symmetricX" || type === "symmetricY" ? "symmetric" : type;

/**
 * Ids given to found relations sent to the solver. They stay clear of the sketch's own counter and
 * within the engine's 32-bit constraint ids.
 */
export const FOUND_ID_BASE = 2_000_000_000;

export const isFoundId = (id: number): boolean => id >= FOUND_ID_BASE;

const LINEAR = 1e-6;
const ANGULAR = 1e-6;

/** How far the geometry may be from a relation for the finder to see it: a distance, and the sine of an angle. */
export interface Tolerance {
  linear: number;
  angular: number;
}

const EXACT: Tolerance = { linear: LINEAR, angular: ANGULAR };

const keyOf = (type: string, refs: number[]) => `${type}:${refs.join(",")}`;

/** An ignored relation matches a found one of its type between the same objects, in whichever order the finder lists them. */
export const ignoredKey = (relation: { type: string; refs: number[] }): string => keyOf(relation.type, [...relation.refs].sort((a, b) => a - b));

/** Union-find over ids, seeded with the pairs stored constraints already join, so that no found relation repeats them. */
class Classes {
  private readonly parent = new Map<number, number>();
  find(id: number): number {
    let root = id;
    while (this.parent.has(root) && this.parent.get(root) !== root) root = this.parent.get(root)!;
    this.parent.set(id, root);
    return root;
  }
  join(a: number, b: number): boolean {
    const [ra, rb] = [this.find(a), this.find(b)];
    if (ra === rb) return false;
    this.parent.set(ra, rb);
    return true;
  }
}

function ends(entity: SketchEntity): number[] {
  return entity.type === "line" || entity.type === "arc" ? [entity.p1!, entity.p2!] : [];
}

/**
 * The relations the geometry of a sketch shows that its stored constraints do not already say,
 * among the kinds `finder` lets it look for.
 */
export function findRelations(data: SketchData, finder: RelationFinder = ALL_FOUND, tolerance: Tolerance = EXACT): FoundRelation[] {
  if (data.mechanism) return [];
  const { linear, angular } = tolerance;
  const found: FoundRelation[] = [];
  // A gear is held whole by its values: a relation among its own curves or with the axes would only
  // repeat that, and the hundreds a pair of gears shows put every one of their points back into the solve.
  const geared = new Set((data.gears ?? []).flatMap((gear) => gear.entities));
  const ignored = new Set((data.ignored ?? []).map(ignoredKey));
  // An ignored pair is not joined either, so that what else ties its objects is still found.
  const ignores = (type: FoundType, refs: number[]) => ignored.size > 0 && ignored.has(ignoredKey({ type, refs }));
  const add = (type: FoundType, refs: number[]) => {
    if (ignores(type, refs)) return;
    if (geared.size > 0 && refs.every((ref) => geared.has(ref) || isCsysEntity(data, ref))) return;
    if (finder[kindOfFound(type)]) found.push({ key: keyOf(type, refs), type, refs });
  };
  const positions = new Map<number, Vec2>();
  for (const entity of data.entities) if (entity.type === "point") positions.set(entity.id, [entity.x ?? 0, entity.y ?? 0]);
  const at = (id: number): Vec2 => positions.get(id) ?? [0, 0];
  const exists = constraintLookup(data);
  const shapes = new Map<number, Curve | null>();
  const shapeOf = (entity: SketchEntity): Curve | null => {
    if (!shapes.has(entity.id)) shapes.set(entity.id, curveOf(data.entities, entity));
    return shapes.get(entity.id)!;
  };
  const radius = (entity: SketchEntity): number => {
    const shape = shapeOf(entity)!;
    return shape.kind === "line" ? 0 : shape.radius;
  };
  const csys = (id: number) => isCsysEntity(data, id);
  const points = data.entities.filter((entity) => entity.type === "point");
  const lines = data.entities.filter((entity) => entity.type === "line" && distance(at(entity.p1!), at(entity.p2!)) > linear);
  const rounds = data.entities.filter((entity) => entity.type === "circle" || entity.type === "arc");

  const together = new Classes();
  for (const constraint of data.constraints) if (constraint.type === "coincident") together.join(constraint.refs[0]!, constraint.refs[1]!);
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const [a, b] = [points[i]!.id, points[j]!.id];
      if (csys(a) && csys(b)) continue;
      if (distance(at(a), at(b)) <= linear && !ignores("coincident", [a, b]) && together.join(a, b)) add("coincident", [Math.min(a, b), Math.max(a, b)]);
    }
  }

  // Lines are grouped by direction, then by the infinite line they lie on. A line on the same
  // infinite line as the first of its row is collinear with it, which implies its direction, unless
  // the two touch: the connection then already puts it on that line and only the direction is new.
  const groups: { direction: Vec2; axis: "horizontal" | "vertical" | null; rows: { offset: number; lines: SketchEntity[] }[] }[] = [];
  for (const line of lines) {
    if (csys(line.id)) continue;
    const d = unit(sub(at(line.p2!), at(line.p1!)));
    const axis = Math.abs(d[1]) <= angular ? "horizontal" : Math.abs(d[0]) <= angular ? "vertical" : null;
    let group = groups.find((candidate) => (axis ? candidate.axis === axis : !candidate.axis && Math.abs(cross(candidate.direction, d)) <= angular));
    if (!group) groups.push((group = { direction: axis === "horizontal" ? [1, 0] : axis === "vertical" ? [0, 1] : d, axis, rows: [] }));
    const offset = cross(group.direction, at(line.p1!));
    const row = group.rows.find((candidate) => Math.abs(candidate.offset - offset) <= linear);
    if (row) row.lines.push(line);
    else group.rows.push({ offset, lines: [line] });
  }
  const onSegment = (p: Vec2, line: SketchEntity) => {
    const shape = shapeOf(line)!;
    return shape.kind === "line" && withinCurve(shape, parameterOf(shape, p), linear / norm(sub(shape.b, shape.a)));
  };
  const touching = (first: SketchEntity, second: SketchEntity) => ends(first).some((end) => onSegment(at(end), second)) || ends(second).some((end) => onSegment(at(end), first));
  const parallel = new Classes();
  for (const constraint of data.constraints) if (constraint.type === "parallel" || constraint.type === "collinear") parallel.join(constraint.refs[0]!, constraint.refs[1]!);
  const direction = (group: (typeof groups)[number], line: SketchEntity, lead?: SketchEntity) => {
    if (group.axis) {
      if (!exists(group.axis, [line.id])) add(group.axis, [line.id]);
    } else if (lead && !ignores("parallel", [lead.id, line.id]) && parallel.join(lead.id, line.id)) add("parallel", [Math.min(lead.id, line.id), Math.max(lead.id, line.id)]);
  };
  for (const group of groups) {
    let lead: SketchEntity | undefined;
    for (const row of group.rows) {
      const [first, ...others] = row.lines as [SketchEntity, ...SketchEntity[]];
      direction(group, first, lead);
      lead ??= first;
      for (const line of others) {
        if (exists("collinear", [first.id, line.id]) || exists("collinear", [line.id, first.id])) continue;
        if (touching(first, line) || (group.axis && exists(group.axis, [line.id])) || ignores("collinear", [first.id, line.id])) direction(group, line, lead);
        else if (group.axis || parallel.join(first.id, line.id)) add("collinear", [first.id, line.id]);
      }
    }
  }
  const leads = groups.filter((group) => !group.axis).map((group) => ({ direction: group.direction, lines: group.rows.flatMap((row) => row.lines.map((line) => line.id)) }));
  for (let i = 0; i < leads.length; i++) {
    for (let j = i + 1; j < leads.length; j++) {
      const [first, second] = [leads[i]!, leads[j]!];
      if (Math.abs(dot(first.direction, second.direction)) > angular) continue;
      const stored = data.constraints.some((constraint) => constraint.type === "perpendicular" && first.lines.includes(constraint.refs[0]!) !== first.lines.includes(constraint.refs[1]!) && [...first.lines, ...second.lines].includes(constraint.refs[0]!) && [...first.lines, ...second.lines].includes(constraint.refs[1]!));
      if (!stored) add("perpendicular", [first.lines[0]!, second.lines[0]!]);
    }
  }

  // A point lying on a curve away from its ends. The sketch axes count as whole lines.
  for (const point of points) {
    const p = at(point.id);
    for (const curve of [...lines, ...rounds]) {
      if (csys(point.id) && csys(curve.id)) continue;
      if (pointsOf(curve).includes(point.id)) continue;
      if (ends(curve).some((end) => distance(at(end), p) <= linear)) continue;
      const shape = shapeOf(curve)!;
      const type = curve.type === "line" ? "pointOnLine" : "pointOnCircle";
      if (exists(type, [point.id, curve.id]) || exists("midpoint", [point.id, curve.id])) continue;
      if (shape.kind === "line") {
        const d = unit(sub(shape.b, shape.a));
        if (Math.abs(cross(d, sub(p, shape.a))) > linear) continue;
        if (!csys(curve.id) && !withinCurve(shape, parameterOf(shape, p), linear / norm(sub(shape.b, shape.a)))) continue;
      } else {
        if (Math.abs(distance(p, shape.centre) - shape.radius) > linear) continue;
        if (shape.kind === "arc" && !withinCurve(shape, parameterOf(shape, p), linear / Math.max(shape.radius, linear))) continue;
      }
      add(type, [point.id, curve.id]);
    }
  }

  // Curves meeting end to end without a corner.
  const meeting = (first: SketchEntity, second: SketchEntity): Vec2 | null => {
    for (const a of ends(first)) for (const b of ends(second)) if (distance(at(a), at(b)) <= linear) return at(a);
    return null;
  };
  // Tangency elsewhere than at a shared end: the contact point must lie on both curves as drawn.
  const touches = (curve: SketchEntity, contact: Vec2) => {
    const shape = shapeOf(curve)!;
    if (shape.kind === "line") return withinCurve(shape, parameterOf(shape, contact), linear / norm(sub(shape.b, shape.a)));
    return shape.kind === "circle" || withinCurve(shape, parameterOf(shape, contact), linear / Math.max(shape.radius, linear));
  };
  for (const round of rounds) {
    const centre = at(round.center!);
    const r = radius(round);
    for (const line of lines) {
      if (csys(line.id) || exists("tangent", [line.id, round.id])) continue;
      const d = unit(sub(at(line.p2!), at(line.p1!)));
      const where = meeting(line, round);
      if (where) {
        if (Math.abs(dot(d, unit(sub(where, centre)))) <= angular) add("tangent", [line.id, round.id]);
        continue;
      }
      const offset = cross(d, sub(centre, at(line.p1!)));
      if (Math.abs(Math.abs(offset) - r) > linear) continue;
      const contact: Vec2 = [centre[0] + d[1] * offset, centre[1] - d[0] * offset];
      if (touches(line, contact) && touches(round, contact)) add("tangent", [line.id, round.id]);
    }
  }
  for (let i = 0; i < rounds.length; i++) {
    for (let j = i + 1; j < rounds.length; j++) {
      const [first, second] = [rounds[i]!, rounds[j]!];
      if (exists("tangent", [first.id, second.id])) continue;
      const [c1, c2] = [at(first.center!), at(second.center!)];
      const where = meeting(first, second);
      if (where) {
        if (Math.abs(cross(unit(sub(where, c1)), unit(sub(where, c2)))) <= angular) add("tangent", [first.id, second.id]);
        continue;
      }
      const [r1, r2] = [radius(first), radius(second)];
      const apart = distance(c1, c2);
      if (apart <= linear) continue;
      const toward = unit(sub(c2, c1));
      const outside = Math.abs(apart - r1 - r2) <= linear;
      const inside = Math.abs(apart - Math.abs(r1 - r2)) <= linear;
      if (!outside && !inside) continue;
      const contact: Vec2 = outside || r1 >= r2 ? [c1[0] + toward[0] * r1, c1[1] + toward[1] * r1] : [c1[0] - toward[0] * r1, c1[1] - toward[1] * r1];
      if (touches(first, contact) && touches(second, contact)) add("tangent", [first.id, second.id]);
    }
  }
  // Arcs and circles of the same radius, each tied to the first of its size.
  const sizes: SketchEntity[][] = [];
  for (const round of rounds) {
    const r = radius(round);
    const size = sizes.find((candidate) => Math.abs(radius(candidate[0]!) - r) <= linear);
    if (size) size.push(round);
    else sizes.push([round]);
  }
  const equal = new Classes();
  for (const constraint of data.constraints) if (constraint.type === "equalRadius") equal.join(constraint.refs[0]!, constraint.refs[1]!);
  for (const size of sizes) for (const round of size.slice(1)) if (!ignores("equalRadius", [size[0]!.id, round.id]) && equal.join(size[0]!.id, round.id)) add("equalRadius", [size[0]!.id, round.id]);

  // Two points mirrored across a sketch axis, off it. Across another line, symmetry is only stored.
  const stored = (type: string, a: number, b: number) => exists(type, [a, b]) || exists(type, [b, a]);
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const [a, b] = [points[i]!.id, points[j]!.id];
      if (csys(a) || csys(b)) continue;
      const [p, q] = [at(a), at(b)];
      if (Math.abs(p[0]) > linear && Math.abs(p[0] + q[0]) <= linear && Math.abs(p[1] - q[1]) <= linear && !stored("symmetricY", a, b)) add("symmetricY", [a, b]);
      if (Math.abs(p[1]) > linear && Math.abs(p[1] + q[1]) <= linear && Math.abs(p[0] - q[0]) <= linear && !stored("symmetricX", a, b)) add("symmetricX", [a, b]);
    }
  }
  return found;
}

/** What an edit of these objects bears on: the objects, their points, and the curves a point belongs to. */
export function involvedIn(data: SketchData, ids: number[]): Set<number> {
  const involved = new Set<number>();
  for (const id of ids) {
    involved.add(id);
    const entity = data.entities.find((candidate) => candidate.id === id);
    if (entity) for (const point of pointsOf(entity)) involved.add(point);
    for (const owner of data.entities) if (pointsOf(owner).includes(id)) involved.add(owner.id);
  }
  return involved;
}

/** The found relations an edit of these objects bears on. */
export function pertinentRelations(data: SketchData, found: FoundRelation[], ids: number[]): FoundRelation[] {
  const involved = involvedIn(data, ids);
  return found.filter((relation) => relation.refs.some((ref) => involved.has(ref)));
}

/**
 * The relations Relax Relations lets go of, and a click may relax: exactly those `stillHolds`
 * can check, so that one the drag broke is never kept to pull the geometry back. `fixed`,
 * `constantLength`, `constantAngle` and the copies (`offset`, `translated`, `rotated`) hold what
 * the user pinned on purpose and are never relaxed.
 */
export const RELAXABLE: ReadonlySet<string> = new Set([
  "coincident",
  "horizontal",
  "vertical",
  "parallel",
  "perpendicular",
  "equal",
  "equalRadius",
  "tangent",
  "pointOnLine",
  "pointOnCircle",
  "midpoint",
  "collinear",
  "concentric",
  "symmetric",
  "symmetricX",
  "symmetricY",
  "horizontalAlignment",
  "verticalAlignment",
]);

/** Whether the geometry still satisfies a stored relation, within ten times the solver's tolerance. */
export function stillHolds(data: SketchData, constraint: Constraint): boolean {
  if (!RELAXABLE.has(constraint.type)) return true;
  const { entities } = data;
  const extent = entities.reduce((most, entity) => Math.max(most, Math.abs(entity.x ?? 0), Math.abs(entity.y ?? 0), entity.radius ?? 0), 1);
  const near = (...values: number[]) => values.every((value) => Math.abs(value) <= 1e-5 * extent);
  const at = (id: number) => pointAt(entities, id);
  const entity = (id: number) => entities.find((candidate) => candidate.id === id);
  const curve = (id: number) => {
    const found = entity(id);
    return found ? curveOf(entities, found) : null;
  };
  const line = (id: number) => {
    const shape = curve(id);
    return shape?.kind === "line" ? shape : null;
  };
  const round = (id: number) => {
    const shape = curve(id);
    return shape && shape.kind !== "line" ? shape : null;
  };
  // The sine or cosine between two directions, as a length, as the solver measures it.
  const turned = (product: number, a: Vec2, b: Vec2) => (product / Math.max(norm(a) * norm(b), 1e-300)) * Math.max(norm(a), norm(b));
  const offLine = (p: Vec2, shape: { a: Vec2; b: Vec2 }) => cross(sub(shape.b, shape.a), sub(p, shape.a)) / Math.max(norm(sub(shape.b, shape.a)), 1e-300);
  const [a, b, c] = constraint.refs as [number, number, number];
  switch (constraint.type) {
    case "coincident":
      return near(...sub(at(a), at(b)));
    case "horizontal":
    case "vertical": {
      const shape = line(a);
      return !shape || near(sub(shape.b, shape.a)[constraint.type === "horizontal" ? 1 : 0]);
    }
    case "parallel":
    case "perpendicular": {
      const [first, second] = [line(a), line(b)];
      if (!first || !second) return true;
      const [d1, d2] = [sub(first.b, first.a), sub(second.b, second.a)];
      return near(turned(constraint.type === "parallel" ? cross(d1, d2) : dot(d1, d2), d1, d2));
    }
    case "equal": {
      const [first, second] = [line(a), line(b)];
      return !first || !second || near(distance(first.a, first.b) - distance(second.a, second.b));
    }
    case "equalRadius": {
      const [first, second] = [round(a), round(b)];
      return !first || !second || near(first.radius - second.radius);
    }
    case "concentric": {
      const [first, second] = [round(a), round(b)];
      return !first || !second || near(...sub(first.centre, second.centre));
    }
    case "tangent": {
      const [first, second] = [curve(a), curve(b)];
      if (!first || !second) return true;
      if (first.kind === "line" && second.kind === "line") return true;
      if (first.kind === "line" || second.kind === "line") {
        const [straight, circle] = (first.kind === "line" ? [first, second] : [second, first]) as [{ a: Vec2; b: Vec2 }, { centre: Vec2; radius: number }];
        return near(Math.abs(offLine(circle.centre, straight)) - circle.radius);
      }
      const [r1, r2] = [first as { centre: Vec2; radius: number }, second as { centre: Vec2; radius: number }];
      const apart = distance(r1.centre, r2.centre);
      return near(Math.min(Math.abs(apart - r1.radius - r2.radius), Math.abs(apart - Math.abs(r1.radius - r2.radius))));
    }
    case "pointOnLine": {
      const shape = line(b);
      return !shape || near(offLine(at(a), shape));
    }
    case "pointOnCircle": {
      const shape = round(b);
      return !shape || near(distance(at(a), shape.centre) - shape.radius);
    }
    case "midpoint": {
      const shape = curve(b);
      const middle = shape && midOf(shape);
      return !middle || near(...sub(at(a), middle));
    }
    case "collinear": {
      const [first, second] = [line(a), line(b)];
      return !first || !second || near(offLine(second.a, first), offLine(second.b, first));
    }
    case "symmetric": {
      const axis = line(c);
      if (!axis) return true;
      const [p, q] = [at(a), at(b)];
      const along = sub(axis.b, axis.a);
      return near(offLine(lerp(p, q, 0.5), axis), dot(sub(p, q), along) / Math.max(norm(along), 1e-300));
    }
    case "symmetricX":
      return near(at(a)[0] - at(b)[0], at(a)[1] + at(b)[1]);
    case "symmetricY":
      return near(at(a)[0] + at(b)[0], at(a)[1] - at(b)[1]);
    case "horizontalAlignment":
      return near(at(a)[1] - at(b)[1]);
    case "verticalAlignment":
      return near(at(a)[0] - at(b)[0]);
    default:
      return true;
  }
}

/** Found relations as constraints for the solver, under ids that cannot be mistaken for stored ones. */
export function asConstraints(found: FoundRelation[]): Constraint[] {
  return found.map((relation, index) => ({ id: FOUND_ID_BASE + index, type: relation.type, refs: relation.refs }));
}

/**
 * Auto Constrain: the relations of the kinds asked for that the geometry of `ids` shows within the
 * tolerance, between those objects only, as constraints to store.
 */
export function autoConstraints(data: SketchData, ids: number[], finder: RelationFinder, tolerance: Tolerance): FoundRelation[] {
  const involved = involvedIn(data, ids);
  const within = { ...data, mechanism: false, entities: data.entities.filter((entity) => involved.has(entity.id) || isCsysEntity(data, entity.id)) };
  return findRelations(within, finder, tolerance).filter((relation) => relation.refs.every((ref) => involved.has(ref) || isCsysEntity(data, ref)) && relation.refs.some((ref) => involved.has(ref)));
}
