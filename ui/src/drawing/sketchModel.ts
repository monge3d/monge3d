// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { DimensionReference, DrawingCurve, DrawingSketchConstraint, DrawingSketchEntity, DrawingSketchKept, LaidDrawingSketch, SketchConstraint, SketchEntity, SolveResult, Vec2 } from "../engine/types";
import type { StoredSketch } from "../sketch/model";

/** The sketch of a sheet or view as the part sketcher opens it; undefined when there is none yet. */
export function openedSketch(laid: LaidDrawingSketch | undefined): Omit<StoredSketch, "plane"> | undefined {
  if (!laid) return undefined;
  return {
    entities: structuredClone(laid.entities),
    constraints: structuredClone(laid.constraints),
    ...(laid.csys ? { csys: { ...laid.csys } } : {}),
    ...(laid.references ? { references: structuredClone(laid.references) } : {}),
    ...(laid.nextId !== undefined ? { nextId: laid.nextId } : {}),
  };
}

type SketchToStore = { entities: DrawingSketchEntity[]; constraints: DrawingSketchConstraint[]; kept: DrawingSketchKept };

/** What `drawingSketch.set` takes to store a laid sketch as it is. */
export function storedFrom(laid: LaidDrawingSketch): SketchToStore {
  return {
    entities: structuredClone(laid.entities),
    constraints: structuredClone(laid.constraints),
    kept: {
      ...(laid.csys ? { csys: { ...laid.csys } } : {}),
      ...(laid.references ? { references: structuredClone(laid.references) } : {}),
      ...(laid.nextId !== undefined ? { nextId: laid.nextId } : {}),
      ...(laid.constraintSymbols ? { constraintSymbols: true } : {}),
    },
  };
}

/** The sketch with the text of dimension `constraint` moved by `delta` mm of the sheet; null when it shows no such dimension. */
export function movedLabel(laid: LaidDrawingSketch, constraint: number, delta: Vec2): SketchToStore | null {
  const shown = laid.dimensions.find((one) => one.constraint === constraint);
  if (!shown) return null;
  const label: Vec2 = [shown.label[0] + delta[0] / laid.scale, shown.label[1] + delta[1] / laid.scale];
  const stored = storedFrom(laid);
  const place = (list: DrawingSketchConstraint[]) => list.map((one) => (one.id === constraint ? { ...one, label } : one));
  return { ...stored, constraints: place(stored.constraints), kept: { ...stored.kept, ...(stored.kept.references ? { references: place(stored.kept.references) } : {}) } };
}

export function withConstraintSymbols(laid: LaidDrawingSketch, on: boolean): SketchToStore {
  const stored = storedFrom(laid);
  const kept = { ...stored.kept };
  delete kept.constraintSymbols;
  return { ...stored, kept: on ? { ...kept, constraintSymbols: true } : kept };
}

const numbered = (constraint: SketchConstraint): DrawingSketchConstraint | string => {
  if (constraint.value === undefined) return constraint as DrawingSketchConstraint;
  const value = typeof constraint.value === "number" ? constraint.value : Number(constraint.value);
  return Number.isFinite(value) ? { ...constraint, value } : `A dimension of a drawing sketch is a number, not "${String(constraint.value)}"`;
};

/**
 * What the drawing keeps of the sketch the sketcher leaves: everything it holds, coordinate system
 * included, or nothing at all when nothing is drawn, which takes the sketch away. A string says why
 * it cannot be kept.
 */
export function keptSketch(stored: Omit<StoredSketch, "plane">, empty: boolean): { entities: DrawingSketchEntity[]; constraints: DrawingSketchConstraint[]; kept: DrawingSketchKept } | string {
  if (empty) return { entities: [], constraints: [], kept: {} };
  const constraints: DrawingSketchConstraint[] = [];
  const references: DrawingSketchConstraint[] = [];
  for (const [from, into] of [
    [stored.constraints, constraints],
    [stored.references ?? [], references],
  ] as const) {
    for (const constraint of from) {
      const kept = numbered(constraint);
      if (typeof kept === "string") return kept;
      into.push(kept);
    }
  }
  return {
    // A sheet offers no spline or ellipse command: its sketch holds only the kinds a drawing sketch takes.
    entities: structuredClone(stored.entities) as DrawingSketchEntity[],
    constraints,
    kept: { ...(stored.csys ? { csys: stored.csys } : {}), ...(references.length > 0 ? { references } : {}), ...(stored.nextId !== undefined ? { nextId: stored.nextId } : {}) },
  };
}

/**
 * The constraints that hold every point of a referenced edge where it is, and the radius of a
 * referenced circle, as the engine adds them when it lays the sketch out: the edges of a view are
 * not the sketch's to move. Their ids follow every id of the sketch.
 */
export function heldReferences(entities: readonly SketchEntity[], constraints: readonly SketchConstraint[]): SketchConstraint[] {
  let next = [...entities, ...constraints].reduce((most, each) => Math.max(most, each.id), 0) + 1;
  const held: SketchConstraint[] = [];
  for (const entity of entities as readonly DrawingSketchEntity[]) {
    if (!entity.reference) continue;
    if (entity.type === "point") held.push({ id: next++, type: "fixed", refs: [entity.id] });
    for (const point of [entity.p1, entity.p2, entity.center]) if (point !== undefined) held.push({ id: next++, type: "fixed", refs: [point] });
    if (entity.type === "circle") held.push({ id: next++, type: "radius", refs: [entity.id], value: entity.radius ?? 0 });
  }
  return held;
}

/** Solves through `solve` with the references held; what comes back names only the sketch's own constraints. */
export async function solveHeld(solve: (sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] }) => Promise<SolveResult>, sketch: { entities: SketchEntity[]; constraints: SketchConstraint[] }): Promise<SolveResult> {
  const held = heldReferences(sketch.entities, sketch.constraints);
  if (held.length === 0) return solve(sketch);
  const added = new Set(held.map((constraint) => constraint.id));
  const result = await solve({ entities: sketch.entities, constraints: [...sketch.constraints, ...held] });
  const own = (ids: number[]) => ids.filter((id) => !added.has(id));
  return { ...result, sketch: { ...result.sketch, constraints: result.sketch.constraints.filter((constraint) => !added.has(constraint.id)) }, failed: own(result.failed), redundant: own(result.redundant) };
}

const sameSource = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The entity of the sketch that references the curve, if any. */
export function referenceEntity(entities: readonly SketchEntity[], source: unknown): DrawingSketchEntity | undefined {
  return (entities as readonly DrawingSketchEntity[]).find((each) => each.reference && each.type !== "point" && sameSource(each.reference.source, source));
}

/**
 * The entities that reference a curve of the view, the curve itself last, numbered from 1 and placed
 * where the curve is in millimetres of the view at full scale (`toView` maps the sheet into them);
 * null for a curve a sketch cannot reference (an ellipse or a polyline).
 */
export function referenceEntities(curve: DrawingCurve, reference: DimensionReference, toView: (at: Vec2) => Vec2, scale: number): DrawingSketchEntity[] | null {
  const ref: DimensionReference = { source: reference.source, ...(reference.near ? { near: reference.near } : {}) };
  const point = (id: number, at: Vec2): DrawingSketchEntity => {
    const [x, y] = toView(at);
    return { id, type: "point", x, y };
  };
  if (curve.type === "line") return [point(1, curve.start), point(2, curve.end), { id: 3, type: "line", p1: 1, p2: 2, reference: ref }];
  if (curve.type !== "circle") return null;
  if (curve.endAngle - curve.startAngle >= 360 - 1e-6) return [point(1, curve.center), { id: 2, type: "circle", center: 1, radius: curve.radius / scale, reference: ref }];
  const on = (degrees: number): Vec2 => [curve.center[0] + curve.radius * Math.cos((degrees * Math.PI) / 180), curve.center[1] + curve.radius * Math.sin((degrees * Math.PI) / 180)];
  return [point(1, curve.center), point(2, on(curve.startAngle)), point(3, on(curve.endAngle)), { id: 4, type: "arc", center: 1, p1: 2, p2: 3, reference: ref }];
}

/** The ends of the curves of a view, and the middles of its lines, in millimetres of the view: Snap Point reaches them. */
export function viewSnapPoints(curves: readonly DrawingCurve[], toView: (at: Vec2) => Vec2, most = 4000): { type: "end" | "mid"; at: Vec2 }[] {
  const points: { type: "end" | "mid"; at: Vec2 }[] = [];
  for (const curve of curves) {
    if (points.length >= most) break;
    const closed = Math.hypot(curve.end[0] - curve.start[0], curve.end[1] - curve.start[1]) < 1e-9;
    if (!closed) points.push({ type: "end", at: toView(curve.start) }, { type: "end", at: toView(curve.end) });
    if (curve.type === "line") points.push({ type: "mid", at: toView([(curve.start[0] + curve.end[0]) / 2, (curve.start[1] + curve.end[1]) / 2]) });
  }
  return points;
}

/** The curves a laid sketch draws, as curves of its view on the sheet named `{sketch: id}`: a crosshatch is bounded by them. */
export function sketchCurves(laid: LaidDrawingSketch): DrawingCurve[] {
  const curves: DrawingCurve[] = [];
  for (const item of laid.items) {
    const entity = (item as { entity?: number }).entity;
    if (entity === undefined) continue;
    const source = { sketch: entity };
    if (item.kind === "arc") {
      const at = (degrees: number): Vec2 => [item.center[0] + item.radius * Math.cos((degrees * Math.PI) / 180), item.center[1] + item.radius * Math.sin((degrees * Math.PI) / 180)];
      const length = (item.radius * (item.endAngle - item.startAngle) * Math.PI) / 180;
      curves.push({ type: "circle", center: item.center, radius: item.radius, startAngle: item.startAngle, endAngle: item.endAngle, start: at(item.startAngle), end: at(item.endAngle), length, source });
    } else if (item.kind === "line" || item.kind === "polyline") {
      const points = item.points;
      const start = points[0];
      const end = points[points.length - 1];
      if (!start || !end) continue;
      let length = 0;
      for (let k = 1; k < points.length; k++) length += Math.hypot(points[k]![0] - points[k - 1]![0], points[k]![1] - points[k - 1]![1]);
      curves.push(points.length === 2 ? { type: "line", start, end, length, source } : { type: "polyline", points, start, end, length, source });
    }
  }
  return curves;
}

/** Whether the point of the sheet lies within the box of the curves a laid sketch draws. */
export function withinSketch(laid: LaidDrawingSketch, at: Vec2): boolean {
  const curves = sketchCurves(laid);
  if (curves.length === 0) return false;
  const reach = (curve: DrawingCurve): [Vec2, Vec2] =>
    curve.type === "circle"
      ? [
          [curve.center[0] - curve.radius, curve.center[1] - curve.radius],
          [curve.center[0] + curve.radius, curve.center[1] + curve.radius],
        ]
      : [
          [Math.min(curve.start[0], curve.end[0], ...(curve.type === "polyline" ? curve.points.map((p) => p[0]) : [])), Math.min(curve.start[1], curve.end[1], ...(curve.type === "polyline" ? curve.points.map((p) => p[1]) : []))],
          [Math.max(curve.start[0], curve.end[0], ...(curve.type === "polyline" ? curve.points.map((p) => p[0]) : [])), Math.max(curve.start[1], curve.end[1], ...(curve.type === "polyline" ? curve.points.map((p) => p[1]) : []))],
        ];
  const boxes = curves.map(reach);
  const low = [Math.min(...boxes.map((b) => b[0][0])), Math.min(...boxes.map((b) => b[0][1]))];
  const high = [Math.max(...boxes.map((b) => b[1][0])), Math.max(...boxes.map((b) => b[1][1]))];
  return at[0] >= low[0]! && at[0] <= high[0]! && at[1] >= low[1]! && at[1] <= high[1]!;
}

const CHAIN_GAP = 1e-4;

/**
 * The closed loop of curves of the sketch through `picked`, joined end to end where their ends meet:
 * the ids in the order of the loop and its outline in millimetres of the view, arcs as chords. A
 * circle is a loop alone. Null when `picked` closes no loop or the loop forks.
 */
export function sketchLoop(entities: readonly DrawingSketchEntity[], picked: number): { ids: number[]; points: Vec2[] } | null {
  const byId = new Map(entities.map((each) => [each.id, each]));
  const at = (id: number | undefined): Vec2 | null => {
    const found = id === undefined ? undefined : byId.get(id);
    return found?.x !== undefined && found.y !== undefined ? [found.x, found.y] : null;
  };
  const arc = (center: Vec2, radius: number, from: number, sweep: number): Vec2[] => {
    const steps = Math.max(2, Math.ceil(sweep / (Math.PI / 24) - 1e-9));
    return Array.from({ length: steps + 1 }, (_, i) => [center[0] + radius * Math.cos(from + (sweep * i) / steps), center[1] + radius * Math.sin(from + (sweep * i) / steps)] as Vec2);
  };
  const pathOf = (entity: DrawingSketchEntity): Vec2[] | null => {
    if (entity.construction || entity.reference) return null;
    if (entity.type === "line") {
      const [a, b] = [at(entity.p1), at(entity.p2)];
      return a && b ? [a, b] : null;
    }
    if (entity.type !== "arc") return null;
    const [center, a, b] = [at(entity.center), at(entity.p1), at(entity.p2)];
    if (!center || !a || !b) return null;
    const from = Math.atan2(a[1] - center[1], a[0] - center[0]);
    let sweep = Math.atan2(b[1] - center[1], b[0] - center[0]) - from;
    if (sweep <= 0) sweep += 2 * Math.PI;
    return arc(center, Math.hypot(a[0] - center[0], a[1] - center[1]), from, sweep);
  };
  const first = byId.get(picked);
  if (!first) return null;
  if (first.type === "circle") {
    const center = at(first.center);
    if (!center || first.construction || first.reference) return null;
    return { ids: [picked], points: arc(center, first.radius ?? 0, 0, 2 * Math.PI).slice(0, -1) };
  }
  const start = pathOf(first);
  if (!start) return null;
  const paths = new Map<number, Vec2[]>();
  for (const each of entities) {
    const path = each.id === picked ? null : pathOf(each);
    if (path) paths.set(each.id, path);
  }
  const near = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < CHAIN_GAP;
  const ids = [picked];
  const points = [...start];
  for (;;) {
    const end = points[points.length - 1]!;
    if (ids.length > 1 && near(end, points[0]!)) break;
    const next = [...paths].filter(([, path]) => near(path[0]!, end) || near(path[path.length - 1]!, end));
    if (next.length !== 1) return null;
    const [id, path] = next[0]!;
    paths.delete(id);
    ids.push(id);
    points.push(...(near(path[0]!, end) ? path : [...path].reverse()).slice(1));
  }
  points.pop();
  return points.length >= 3 ? { ids, points } : null;
}
