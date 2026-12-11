// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { ShapeUtils, Vector2 } from "three";
import type { Frame, SketchConstraint, SketchEntity, Vec2 } from "../engine/types";
import { theme, type Rgb, type Theme } from "../theme";
import { dimensionShape, isDimension } from "./dimensions";
import { AXIS_PX, relaxedIn, type SketchItem, type SketchSession } from "./editor";
import { add, arcPolyline, perp, pointAt, polylineOf, scale, sub, TAU, toWorld, unit } from "./geometry";
import { drawnEntities, isCsysEntity, isHidden, originOf, ownerOf, pointsOf, type Constraint } from "./model";
import { closedRegions } from "./regions";
import { definitionStates, type DefinitionState } from "./states";

/** Half the length of the infinite sketch axes on screen: past the edge of any viewport. */
const AXIS_SPAN_PX = 20000;

/** Line segments of one width and one line font. Positions are world xyz pairs, colours rgb in 0..1. */
export interface StrokeBatch {
  width: number;
  dashed: boolean;
  /** Drawn under the other strokes: a dark border that keeps curves readable over a light face. */
  halo?: boolean;
  positions: Float32Array;
  colours: Float32Array;
}

/** Filled triangles of one opacity. */
export interface FillBatch {
  opacity: number;
  positions: Float32Array;
  colours: Float32Array;
}

/** What the sketch being edited looks like right now. */
export interface SketchDrawing {
  strokes: StrokeBatch[];
  fills: FillBatch[];
  points: { positions: Float32Array; colours: Float32Array };
  /** How many closed regions are shaded, and how many curves are drawn in each state: what tests read. */
  regions?: number;
  curveStates?: Partial<Record<DefinitionState, number>>;
}

/** The opacity of the shading of closed regions: enough to see a loop is closed, not enough to hide the model. */
const REGION_OPACITY = 0.16;

/** The colour a curve or a point takes from its state, before preselection and selection. */
export function stateColour(state: DefinitionState | undefined, plain: Rgb, colours = theme().graphics): Rgb {
  if (state === "conflicting") return colours.curveConflicting;
  if (state === "over") return colours.curveOverConstrained;
  if (state === "full") return colours.curveFullyConstrained;
  return plain;
}

let regionCache: { key: string; triangles: Vec2[]; count: number } | null = null;

/**
 * The triangles of the closed regions of the curves. Hover and selection redraw the sketch without
 * changing its geometry: the last result is kept for as long as the curves are where they were.
 */
function regionTriangles(curves: SketchEntity[], entities: SketchEntity[], constraints: SketchConstraint[]): { triangles: Vec2[]; count: number } {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const key = curves
    .map((curve) => [curve.id, curve.type, curve.radius ?? "", ...pointsOf(curve).flatMap((id) => [byId.get(id)?.x, byId.get(id)?.y])].join(","))
    .join(";")
    .concat(JSON.stringify(constraints.filter((constraint) => constraint.type === "splineTangent")));
  if (regionCache?.key === key) return regionCache;
  const regions = closedRegions(curves, entities, constraints);
  const triangles: Vec2[] = [];
  const usable = (loop: Vec2[]) => loop.length >= 3 && loop.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  let count = 0;
  for (const region of regions) {
    if (!usable(region.outer)) continue;
    const contour = region.outer.map(([x, y]) => new Vector2(x, y));
    const holes = region.holes.filter(usable).map((hole) => hole.map(([x, y]) => new Vector2(x, y)));
    try {
      const faces = ShapeUtils.triangulateShape(contour, holes);
      // `triangulateShape` drops a repeated end point from the arrays it is given: the indices it
      // returns count from them as they are after the call.
      const all = [...contour, ...holes.flat()];
      const own: Vec2[] = [];
      for (const triangle of faces) for (const index of triangle) own.push([all[index]!.x, all[index]!.y]);
      triangles.push(...own);
      count++;
    } catch {
      continue;
    }
  }
  regionCache = { key, triangles, count };
  return regionCache;
}

class Batches {
  private readonly strokes = new Map<string, { width: number; dashed: boolean; halo?: boolean; positions: number[]; colours: number[] }>();
  private readonly fills = new Map<number, { positions: number[]; colours: number[] }>();
  private readonly points = { positions: [] as number[], colours: [] as number[] };

  constructor(private readonly frame: Frame) {}

  polyline(points: Vec2[], colour: Rgb, width: number, dashed = false, halo = false): void {
    const key = `${width}|${dashed}|${halo}`;
    let batch = this.strokes.get(key);
    if (!batch) this.strokes.set(key, (batch = { width, dashed, ...(halo ? { halo } : {}), positions: [], colours: [] }));
    const rgb = colour.map((channel) => channel / 255);
    for (let k = 0; k + 1 < points.length; k++) {
      batch.positions.push(...toWorld(this.frame, points[k]!), ...toWorld(this.frame, points[k + 1]!));
      batch.colours.push(...rgb, ...rgb);
    }
  }

  triangle(a: Vec2, b: Vec2, c: Vec2, colour: Rgb, opacity = 1): void {
    let batch = this.fills.get(opacity);
    if (!batch) this.fills.set(opacity, (batch = { positions: [], colours: [] }));
    const rgb = colour.map((channel) => channel / 255);
    for (const corner of [a, b, c]) {
      batch.positions.push(...toWorld(this.frame, corner));
      batch.colours.push(...rgb);
    }
  }

  point(at: Vec2, colour: Rgb): void {
    this.points.positions.push(...toWorld(this.frame, at));
    this.points.colours.push(...colour.map((channel) => channel / 255));
  }

  build(): SketchDrawing {
    return {
      strokes: [...this.strokes.values()].map((batch) => ({ ...batch, positions: new Float32Array(batch.positions), colours: new Float32Array(batch.colours) })),
      fills: [...this.fills.entries()].map(([opacity, batch]) => ({ opacity, positions: new Float32Array(batch.positions), colours: new Float32Array(batch.colours) })),
      points: { positions: new Float32Array(this.points.positions), colours: new Float32Array(this.points.colours) },
    };
  }
}

/** The coordinate system a sketch would get on a plane: shown while the plane is being chosen. */
export function buildFramePreview(frame: Frame, origin: Vec2, unitsPerPixel: number): SketchDrawing {
  const out = new Batches(frame);
  const colours = theme().graphics;
  const px = unitsPerPixel;
  const patch = 46 * px;
  const corners: Vec2[] = [add(origin, [-patch, -patch]), add(origin, [patch, -patch]), add(origin, [patch, patch]), add(origin, [-patch, patch])];
  out.triangle(corners[0]!, corners[1]!, corners[2]!, colours.sketchPlane, 0.22);
  out.triangle(corners[0]!, corners[2]!, corners[3]!, colours.sketchPlane, 0.22);
  const axes: [Vec2, Rgb][] = [[[1, 0], colours.axisX], [[0, 1], colours.axisY]];
  for (const [direction, colour] of axes) {
    const tip = add(origin, scale(direction, AXIS_PX * px));
    const back = add(tip, scale(direction, -12 * px));
    const side = scale(perp(direction), 4 * px);
    out.polyline([origin, back], colour, 2);
    out.triangle(tip, add(back, side), add(back, scale(side, -1)), colour);
  }
  out.point(origin, colours.sketchPoint);
  return out.build();
}

/**
 * What a sketch being edited looks like, in conventions: each class of object has its
 * colour and its line font, the state of the constraints shows on the curves, and the two
 * reserved colours mark what is under the cursor and what is selected.
 *
 * @param unitsPerPixel sketch units covered by a pixel: arrowheads, axes and gaps have a size on screen
 * @param colours those of the theme, or those for the white paper of a drawing sheet
 */
export function buildDrawing(session: SketchSession, unitsPerPixel: number, colours: Theme["graphics"] = theme().graphics): SketchDrawing {
  const out = new Batches(session.frame);
  const { data } = session;
  const { entities } = data;
  const px = unitsPerPixel;

  // A constraint under the cursor lights what it relates; a rectangle being dragged, what it would take.
  const hoveredConstraint = session.hover?.kind === "constraint" ? data.constraints.find((constraint) => constraint.id === session.hover!.id) : undefined;
  const lit = new Set<number>(hoveredConstraint && !isDimension(hoveredConstraint) ? hoveredConstraint.refs : []);
  const marked = (item: SketchItem): Rgb | null => {
    if (session.selection.some((other) => other.kind === item.kind && other.id === item.id)) return colours.selection;
    if (session.hover?.kind === item.kind && session.hover.id === item.id) return colours.preselection;
    if (item.kind === "entity" && lit.has(item.id)) return colours.preselection;
    return session.boxed.some((other) => other.kind === item.kind && other.id === item.id) ? colours.preselection : null;
  };
  const involved = (constraintIds: number[]): Set<number> => {
    const ids = new Set<number>();
    for (const constraint of data.constraints) {
      if (!constraintIds.includes(constraint.id)) continue;
      for (const ref of constraint.refs) ids.add(ref).add(ownerOf(data, ref)?.id ?? ref);
    }
    return ids;
  };
  const conflicting = involved(session.failed);
  const redundant = involved(session.redundant);
  const axisColour = (id: number, plain: Rgb): Rgb => (conflicting.has(id) ? colours.curveConflicting : redundant.has(id) ? colours.curveOverConstrained : plain);
  const arrowhead = (tip: Vec2, direction: Vec2, colour: Rgb, length = 11, half = 3.2) => {
    const back = add(tip, scale(unit(direction), -length * px));
    const side = scale(perp(unit(direction)), half * px);
    out.triangle(tip, add(back, side), add(back, scale(side, -1)), colour);
  };

  // The sketch coordinate system: a patch of the plane, the two axes, the origin.
  const origin = originOf(data);
  const patch = 46 * px;
  const corners: Vec2[] = [add(origin, [-patch, -patch]), add(origin, [patch, -patch]), add(origin, [patch, patch]), add(origin, [-patch, patch])];
  out.triangle(corners[0]!, corners[1]!, corners[2]!, colours.sketchPlane, 0.22);
  out.triangle(corners[0]!, corners[2]!, corners[3]!, colours.sketchPlane, 0.22);
  const axes: [number, Vec2, Rgb][] = [[data.csys.x, [1, 0], colours.axisX], [data.csys.y, [0, 1], colours.axisY]];
  for (const [axis, direction, plain] of axes) {
    const mark = marked({ kind: "entity", id: axis });
    // Faded into the background: the infinite axes are references, and must not read as curves.
    const half = (k: 0 | 1 | 2) => Math.round((plain[k] + colours.sketchBackground[k]) / 2);
    const faded: Rgb = [half(0), half(1), half(2)];
    out.polyline([add(origin, scale(direction, -AXIS_SPAN_PX * px)), add(origin, scale(direction, AXIS_SPAN_PX * px))], mark ?? axisColour(axis, faded), mark ? 2 : 1);
    const colour = mark ?? axisColour(axis, plain);
    const tip = add(origin, scale(direction, AXIS_PX * px));
    out.polyline([origin, add(tip, scale(direction, -8 * px))], colour, 2);
    arrowhead(tip, direction, colour, 12, 4);
  }

  const dimension = (constraint: Constraint, plain: Rgb, dashed = false) => {
    if (isHidden(data, constraint.id)) return;
    const shape = dimensionShape(entities, constraint, 3 * px);
    if (!shape) return;
    const colour = marked({ kind: "constraint", id: constraint.id }) ?? (session.failed.includes(constraint.id) ? colours.curveConflicting : session.redundant.includes(constraint.id) ? colours.curveOverConstrained : plain);
    for (const line of shape.lines) out.polyline(line, colour, 1, dashed);
    for (const arrow of shape.arrows) arrowhead(arrow.tip, arrow.direction, colour);
  };
  const relaxed = relaxedIn(session).constraints;
  for (const constraint of data.constraints) dimension(constraint, relaxed.has(constraint.id) ? colours.relaxedRelation : colours.dimension);
  for (const constraint of data.references) dimension(constraint, colours.referenceDimension);
  if (session.placing) dimension(session.placing, colours.dimension);
  // A proposal is not a dimension yet: dashed, as a preview is.
  if (session.proposed) dimension(session.proposed, colours.rubber, true);

  // Under the curves, the closed regions: profile curves only, reference curves bound nothing.
  const profile = drawnEntities(data).filter((entity) => entity.type !== "point" && !entity.construction);
  const regions = regionTriangles(profile, entities, data.constraints);
  for (let k = 0; k + 2 < regions.triangles.length; k += 3) out.triangle(regions.triangles[k]!, regions.triangles[k + 1]!, regions.triangles[k + 2]!, colours.sketchRegion, REGION_OPACITY);

  const states = definitionStates(session);
  const lost = new Set(session.lost ?? []);
  const curveStates: Partial<Record<DefinitionState, number>> = {};
  for (const entity of entities) {
    if (isCsysEntity(data, entity.id) && entity.id !== data.csys.origin) continue;
    if (isHidden(data, entity.id)) continue;
    const mark = marked({ kind: "entity", id: entity.id });
    const state = states.get(entity.id);
    if (entity.type === "point") {
      const at = pointAt(entities, entity.id);
      const owner = ownerOf(data, entity.id);
      const ownerMark = owner && marked({ kind: "entity", id: owner.id });
      const colour = mark ?? ownerMark ?? stateColour(state, colours.sketchPoint, colours);
      if (owner || entity.id === data.csys.origin) {
        out.point(at, colour);
        // A point drawn alone is no bigger than a curve's width: a square around it tells it is the one taken.
        if (mark && owner) {
          const half = 5 * px;
          out.polyline([add(at, [-half, -half]), add(at, [half, -half]), add(at, [half, half]), add(at, [-half, half]), add(at, [-half, -half])], mark, 2);
        }
      } else {
        // A point object is shown as a cross, the marker Monge3D gives points by default.
        const arm = 5 * px;
        out.polyline([add(at, [-arm, 0]), add(at, [arm, 0])], colour, mark ? 3 : 2);
        out.polyline([add(at, [0, -arm]), add(at, [0, arm])], colour, mark ? 3 : 2);
      }
      continue;
    }
    if (state) curveStates[state] = (curveStates[state] ?? 0) + 1;
    // A reference curve keeps its own colour while it is merely under constrained.
    const calm = state !== "conflicting" && state !== "over";
    const colour = mark ?? (lost.has(entity.id) ? colours.lostProjection : entity.projected && calm ? colours.projectedCurve : entity.construction && calm ? colours.referenceCurve : stateColour(state, colours.curve, colours));
    const points = polylineOf(entities, entity, data.constraints);
    out.polyline(points, colours.sketchBackground, (mark ? 3 : 2) + 3, false, true);
    out.polyline(points, colour, mark ? 3 : 2, Boolean(entity.construction));
    if (mark) for (const point of pointsOf(entity)) out.point(pointAt(entities, point), mark);
  }

  // The degree-of-freedom arrows: on every point while constraints or dimensions are being given, and
  // otherwise on the points of the curves under the cursor or selected, so that the free end of a
  // curve shows where it can still go.
  if (session.solved) {
    const everywhere = session.tool === "constraint" || session.tool === "dimension";
    const pointed = new Set<number>();
    for (const item of [...session.selection, ...(session.hover ? [session.hover] : [])]) {
      if (item.kind !== "entity") continue;
      const entity = entities.find((candidate) => candidate.id === item.id);
      if (!entity) continue;
      if (entity.type === "point") pointed.add(entity.id);
      else for (const point of pointsOf(entity)) pointed.add(point);
    }
    // With the found relations honoured: a point a drag keeps on its found relations has no arrow across them.
    for (const point of (session.withFound ?? session).status?.points ?? []) {
      if (point.dof === 0 || isCsysEntity(data, point.id) || !(everywhere || pointed.has(point.id)) || !entities.some((entity) => entity.id === point.id)) continue;
      const at = pointAt(entities, point.id);
      const along: Vec2[] = point.dof === 1 && point.direction ? [unit(point.direction)] : [[1, 0], [0, 1]];
      for (const direction of along) {
        for (const sense of [1, -1]) {
          const way = scale(direction, sense);
          const tip = add(at, scale(way, 26 * px));
          out.polyline([add(at, scale(way, 5 * px)), add(tip, scale(way, -7 * px))], colours.handle, 2);
          arrowhead(tip, way, colours.handle, 9, 3.4);
        }
      }
    }
  }

  for (const line of session.rubber) {
    out.polyline(line, colours.sketchBackground, 5, false, true);
    out.polyline(line, colours.rubber, 2);
  }
  for (const line of session.helpers) out.polyline(line, colours.helper, 1, true);
  for (const line of session.highlight) out.polyline(line, colours.preselection, 3);
  if (session.symbol) {
    // The boundaries between the quadrants run at 45 degrees to the previous curve.
    const { at, along } = session.symbol;
    const radius = 16 * px;
    const [a, b] = [scale(unit(add(along, perp(along))), radius), scale(unit(add(along, scale(perp(along), -1))), radius)];
    for (const line of [arcPolyline(at, add(at, [radius, 0]), TAU), [add(at, scale(a, -1)), add(at, a)], [add(at, scale(b, -1)), add(at, b)]]) {
      out.polyline(line, colours.sketchBackground, 4, false, true);
      out.polyline(line, colours.helper, 1);
    }
    // The quadrant the cursor left by, which decides how the arc leaves.
    const { leaving } = session.symbol;
    if (leaving) out.polyline(arcPolyline(at, add(at, scale(unit(sub(leaving, perp(leaving))), radius)), Math.PI / 2), colours.preselection, 3);
  }
  return { ...out.build(), regions: regions.count, curveStates };
}
