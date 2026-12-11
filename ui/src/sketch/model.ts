// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SketchConstraint, SketchEntity, SketchParams, Vec2 } from "../engine/types";
import type { GearGroup } from "./gear";
import { pointAt } from "./geometry";

/** A constraint as the interface stores it: a driving dimension with a name is an expression of the part. */
export type Constraint = SketchConstraint & { name?: string };

/**
 * The coordinate system of a sketch, made of ordinary entities so that anything can be constrained
 * to it: a fixed origin point, and two reference lines from it to two fixed points.
 */
export interface Csys {
  origin: number;
  xEnd: number;
  yEnd: number;
  x: number;
  y: number;
}

export interface SketchData {
  entities: SketchEntity[];
  constraints: Constraint[];
  /** Reference dimensions: displayed, never sent to the solver. */
  references: Constraint[];
  /**
   * The next identifier to give, to entities and constraints alike. It only grows: a feature
   * downstream names sketch entities by id, and a reused id would silently attach it to another curve.
   */
  nextId: number;
  csys: Csys;
  gears?: GearGroup[];
  /** Ignore Relation: found relations the finder no longer finds, until deleted. */
  ignored?: IgnoredRelation[];
  /** Mechanism Mode: no relation is found, every relation is stored. */
  mechanism?: boolean;
  /** Hide: curves, points and dimensions not drawn nor picked until Show All; a profile still uses them. */
  hidden?: number[];
}

export interface IgnoredRelation {
  type: string;
  refs: number[];
}

/** A sketch as stored in the history; the engine keeps the fields it does not know. */
export type StoredSketch = SketchParams & Partial<Pick<SketchData, "references" | "nextId" | "csys" | "gears" | "ignored" | "mechanism" | "hidden">> & { name?: string };

/** How far from the origin the fixed end of each axis sits. Their display length is another matter. */
const AXIS_REACH = 100;

export const isRound = (entity: SketchEntity | undefined): boolean => entity?.type === "circle" || entity?.type === "arc";
export const isCurve = (entity: SketchEntity | undefined): boolean => entity !== undefined && entity.type !== "point";

export function entityOf(data: Pick<SketchData, "entities">, id: number | undefined): SketchEntity | undefined {
  return data.entities.find((entity) => entity.id === id);
}

export function usesPoint(entity: SketchEntity, point: number): boolean {
  if (entity.type === "point") return false;
  if (entity.type === "line") return entity.p1 === point || entity.p2 === point;
  if (entity.type === "circle") return entity.center === point;
  if (entity.type === "spline") return entity.points?.includes(point) ?? false;
  return entity.center === point || entity.p1 === point || entity.p2 === point;
}

export function pointsOf(entity: SketchEntity): number[] {
  if (entity.type === "line") return [entity.p1!, entity.p2!];
  if (entity.type === "circle") return [entity.center!];
  if (entity.type === "arc") return [entity.center!, entity.p1!, entity.p2!];
  if (entity.type === "ellipse") return entity.p1 !== undefined ? [entity.center!, entity.p1, entity.p2!] : [entity.center!];
  if (entity.type === "spline") return [...(entity.points ?? [])];
  return [];
}

/** The curve a point defines, if any. */
export function ownerOf(data: Pick<SketchData, "entities">, point: number): SketchEntity | undefined {
  return data.entities.find((entity) => usesPoint(entity, point));
}

export function isCsysEntity(data: Pick<SketchData, "csys">, id: number): boolean {
  const { origin, xEnd, yEnd, x, y } = data.csys;
  return id === origin || id === xEnd || id === yEnd || id === x || id === y;
}

/** Whether a finished sketch shows this entity: reference curves and the coordinate system appear only while it is edited. */
export function shownFinished(data: Partial<Pick<SketchData, "csys">>, entity: Pick<SketchEntity, "id" | "construction">): boolean {
  return !entity.construction && (!data.csys || !isCsysEntity({ csys: data.csys }, entity.id));
}

export function axisOf(data: Pick<SketchData, "csys">, id: number): "x" | "y" | null {
  return id === data.csys.x ? "x" : id === data.csys.y ? "y" : null;
}

export function originOf(data: Pick<SketchData, "entities" | "csys">): Vec2 {
  return pointAt(data.entities, data.csys.origin);
}

/** The entities the user drew: everything but the coordinate system. */
export function drawnEntities(data: Pick<SketchData, "entities" | "csys">): SketchEntity[] {
  return data.entities.filter((entity) => !isCsysEntity(data, entity.id));
}

/** Builds on a copy of a sketch; ids come from its counter. */
export class Draft {
  readonly data: SketchData;

  constructor(source: SketchData) {
    this.data = structuredClone(source);
  }

  private id(): number {
    return this.data.nextId++;
  }

  point(at: Vec2): number {
    const id = this.id();
    this.data.entities.push({ id, type: "point", x: at[0], y: at[1] });
    return id;
  }

  line(a: Vec2, b: Vec2, construction = false): SketchEntity {
    const entity: SketchEntity = { id: 0, type: "line", p1: this.point(a), p2: this.point(b), ...(construction ? { construction } : {}) };
    entity.id = this.id();
    this.data.entities.push(entity);
    return entity;
  }

  circle(centre: Vec2, radius: number, construction = false): SketchEntity {
    const entity: SketchEntity = { id: 0, type: "circle", center: this.point(centre), radius, ...(construction ? { construction } : {}) };
    entity.id = this.id();
    this.data.entities.push(entity);
    return entity;
  }

  /** An arc turning counter-clockwise from `start` to `end`. */
  arc(centre: Vec2, start: Vec2, end: Vec2, construction = false): SketchEntity {
    const entity: SketchEntity = { id: 0, type: "arc", center: this.point(centre), p1: this.point(start), p2: this.point(end), ...(construction ? { construction } : {}) };
    entity.id = this.id();
    this.data.entities.push(entity);
    return entity;
  }

  /** An ellipse; with ends, the part from `ends[0]` counter-clockwise to `ends[1]`. `rotation` in degrees. */
  ellipse(centre: Vec2, radius: number, minorRadius: number, rotation: number, ends?: [Vec2, Vec2]): SketchEntity {
    const entity: SketchEntity = { id: 0, type: "ellipse", center: this.point(centre), radius, minorRadius, rotation, ...(ends ? { p1: this.point(ends[0]), p2: this.point(ends[1]) } : {}) };
    entity.id = this.id();
    this.data.entities.push(entity);
    return entity;
  }

  /** A spline through points, or by poles with a degree. */
  spline(at: Vec2[], options: { closed: boolean; poles: boolean; degree: number; knots?: number[] }): SketchEntity {
    const points = at.map((position) => this.point(position));
    const byPoles = { poles: true, degree: options.degree, ...(options.knots ? { knots: options.knots } : {}) };
    const entity: SketchEntity = { id: this.id(), type: "spline", points, ...(options.closed ? { closed: true } : {}), ...(options.poles ? byPoles : {}) };
    this.data.entities.push(entity);
    return entity;
  }

  /** Adds a constraint unless the same one is already there. Returns its id, or 0. */
  constrain(type: string, refs: number[], extra: Partial<Constraint> = {}): number {
    if (extra.value === undefined && constraintExists(this.data, type, refs)) return 0;
    const id = this.id();
    this.data.constraints.push({ id, type, refs, ...extra });
    return id;
  }

  /** Adds a driving dimension. It is no expression of the part until it is given a name. */
  dimension(type: string, refs: number[], value: number, label?: Vec2, sector?: SketchConstraint["sector"]): number {
    const id = this.id();
    this.data.constraints.push({ id, type, refs, value, ...(label ? { label } : {}), ...(sector ? { sector } : {}) });
    return id;
  }

  entity(id: number | undefined): SketchEntity | undefined {
    return entityOf(this.data, id);
  }

  at(point: number | undefined): Vec2 {
    return pointAt(this.data.entities, point);
  }

  movePoint(point: number, at: Vec2): void {
    const entity = this.entity(point);
    if (entity?.type === "point") [entity.x, entity.y] = at;
  }

  /** Removes curves with the points that define them, and free points; the coordinate system stays. */
  remove(ids: Iterable<number>): void {
    const removed = new Set<number>();
    const asked = new Set(ids);
    // A gear goes whole: its curves are made and held by its values only.
    const gears = (this.data.gears ?? []).filter((gear) => gear.entities.some((id) => asked.has(id)));
    for (const gear of gears) for (const id of gear.entities) asked.add(id);
    if (gears.length > 0) this.data.gears = this.data.gears!.filter((gear) => !gears.includes(gear));
    for (const id of asked) {
      const entity = this.entity(id);
      if (!entity || isCsysEntity(this.data, id)) continue;
      if (entity.type === "point" && ownerOf(this.data, id)) continue;
      removed.add(id);
      for (const point of pointsOf(entity)) removed.add(point);
    }
    this.data.entities = this.data.entities.filter((entity) => !removed.has(entity.id));
    const kept = (constraint: Constraint) => !constraint.refs.some((ref) => removed.has(ref));
    this.data.constraints = this.data.constraints.filter(kept);
    this.data.references = this.data.references.filter(kept);
    if (this.data.ignored) this.data.ignored = this.data.ignored.filter((relation) => !relation.refs.some((ref) => removed.has(ref)));
  }

  removeConstraints(ids: Iterable<number>): void {
    const removed = new Set(ids);
    this.data.constraints = this.data.constraints.filter((constraint) => !removed.has(constraint.id));
    this.data.references = this.data.references.filter((constraint) => !removed.has(constraint.id));
  }
}

const UNORDERED = new Set(["coincident", "parallel", "perpendicular", "equal", "collinear", "equalRadius", "concentric", "tangent", "symmetricX", "symmetricY"]);

function constraintKey(type: string, refs: number[]): string {
  if (UNORDERED.has(type)) return `${refs.length}:${[...refs].sort().join()}`;
  if (type === "symmetric") return `${refs.length}:${refs[2]}:${[refs[0], refs[1]].sort().join()}`;
  return `${refs.length}:${refs.join()}`;
}

/** An index of the stored constraints for many `constraintExists` questions on one sketch: each is then a lookup, not a scan. */
export function constraintLookup(data: Pick<SketchData, "constraints">): (type: string, refs: number[]) => boolean {
  const keys = new Set(data.constraints.map((constraint) => `${constraint.type}|${constraintKey(constraint.type, constraint.refs)}`));
  return (type, refs) => keys.has(`${type}|${constraintKey(type, refs)}`);
}

export function constraintExists(data: Pick<SketchData, "constraints">, type: string, refs: number[]): boolean {
  const key = constraintKey(type, refs);
  return data.constraints.some((constraint) => constraint.type === type && constraintKey(type, constraint.refs) === key);
}

/**
 * Opens a stored sketch for editing. A sketch stored without a coordinate system, or a new one,
 * gets it at `origin`, in the coordinates of its plane.
 */
export function openSketch(stored: StoredSketch | undefined, origin: Vec2 = [0, 0]): SketchData {
  const data: SketchData = {
    entities: structuredClone(stored?.entities ?? []),
    constraints: structuredClone(stored?.constraints ?? []),
    references: structuredClone(stored?.references ?? []),
    nextId: 1,
    csys: stored?.csys ?? { origin: 0, xEnd: 0, yEnd: 0, x: 0, y: 0 },
    ...(stored?.gears?.length ? { gears: structuredClone(stored.gears) } : {}),
    ...(stored?.ignored?.length ? { ignored: structuredClone(stored.ignored) } : {}),
    ...(stored?.mechanism ? { mechanism: true } : {}),
    ...(stored?.hidden?.length ? { hidden: [...stored.hidden] } : {}),
  };
  const highest = [...data.entities, ...data.constraints, ...data.references].reduce((max, item) => Math.max(max, item.id), 0);
  data.nextId = Math.max(stored?.nextId ?? 1, highest + 1);
  const whole = Object.values(data.csys).every((id) => id > 0 && data.entities.some((entity) => entity.id === id));
  if (whole) return data;
  const draft = new Draft(data);
  const o = draft.point(origin);
  const xEnd = draft.point([origin[0] + AXIS_REACH, origin[1]]);
  const yEnd = draft.point([origin[0], origin[1] + AXIS_REACH]);
  const x = draft.data.nextId++;
  const y = draft.data.nextId++;
  draft.data.entities.push({ id: x, type: "line", p1: o, p2: xEnd, construction: true }, { id: y, type: "line", p1: o, p2: yEnd, construction: true });
  for (const point of [o, xEnd, yEnd]) draft.constrain("fixed", [point]);
  draft.data.csys = { origin: o, xEnd, yEnd, x, y };
  return draft.data;
}

export function storeSketch(data: SketchData): Omit<StoredSketch, "plane"> {
  return { entities: data.entities, constraints: data.constraints, references: data.references, nextId: data.nextId, csys: data.csys, ...(data.gears?.length ? { gears: data.gears } : {}), ...(data.ignored?.length ? { ignored: data.ignored } : {}), ...(data.mechanism ? { mechanism: true } : {}), ...(data.hidden?.length ? { hidden: data.hidden } : {}) };
}

/** The points held together with one another by coincident constraints, the given one included. */
export function coincidentWith(data: Pick<SketchData, "constraints">, point: number): Set<number> {
  const group = new Set([point]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const constraint of data.constraints) {
      if (constraint.type !== "coincident") continue;
      const [a, b] = constraint.refs as [number, number];
      if (group.has(a) !== group.has(b)) {
        group.add(a).add(b);
        grew = true;
      }
    }
  }
  return group;
}

/**
 * A sketch draft kept by the browser before dimensions were expressions only once named, when every
 * dimension carried a name `p<id>`: a dimension given as a number loses it, one given as a formula
 * keeps it as an expression, renamed the first free p<n> where it clashes with `taken` (the names
 * of the part other than this sketch's) or an earlier dimension; reference dimensions lose theirs.
 */
export function migrateDraft<T extends { constraints: Constraint[]; references?: Constraint[] }>(sketch: T, taken: readonly string[]): T {
  const used = new Set(taken.map((name) => name.toLowerCase()));
  let next = 0;
  const constraints = sketch.constraints.map((constraint) => {
    if (constraint.name === undefined) return constraint;
    const { name, ...rest } = constraint;
    if (typeof constraint.value !== "string") return rest;
    let kept = name;
    while (!/^[A-Za-z][A-Za-z0-9_]*$/.test(kept) || used.has(kept.toLowerCase())) kept = `p${next++}`;
    used.add(kept.toLowerCase());
    return { ...rest, name: kept };
  });
  const references = sketch.references?.map((constraint) => {
    const copy = { ...constraint };
    delete copy.name;
    return copy;
  });
  return { ...sketch, constraints, ...(references ? { references } : {}) } as T;
}

/** Whether an object is hidden, a point with the curve it belongs to, a relation with what it relates. */
export function isHidden(data: SketchData, id: number): boolean {
  const hidden = data.hidden;
  if (!hidden?.length) return false;
  if (hidden.includes(id)) return true;
  const owner = ownerOf(data, id);
  if (owner && hidden.includes(owner.id)) return true;
  const constraint = data.constraints.find((other) => other.id === id) ?? data.references.find((other) => other.id === id);
  return constraint !== undefined && constraint.refs.some((ref) => hidden.includes(ref) || (ownerOf(data, ref) !== undefined && hidden.includes(ownerOf(data, ref)!.id)));
}
