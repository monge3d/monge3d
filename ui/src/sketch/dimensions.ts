// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { fromUnits, toUnits, typedFormula, type Units } from "../app/units";
import type { SketchEntity, Vec2 } from "../engine/types";
import { add, angleOf, arcPolyline, closestOn, cross, curveOf, distance, dot, intersections, norm, perp, pointAt, polar, radiusOf, scale, sub, turn, unit } from "./geometry";
import { ellipseOf, ellipseParameter } from "./ellipse";
import { constraintExists, entityOf, isRound, type Constraint, type SketchData } from "./model";

export const DIMENSION_TYPES = new Set(["distance", "length", "hdistance", "vdistance", "pointLineDistance", "diameter", "radius", "angle", "majorRadius", "minorRadius", "ellipseAngle"]);

/** Dimensions measured in degrees, never converted to the units of the part. */
export const isAngular = (type: string): boolean => type === "angle" || type === "ellipseAngle";

/**
 * The value a new dimension is given: `value` rounded to the power of ten nearest to a hundredth
 * of it, 1007.55 to 1010 and 5.25 to 5.3; for an angle, never to a step over one degree.
 */
export function roundedDimension(value: number, angular = false): number {
  if (!Number.isFinite(value) || value === 0) return value;
  const size = Math.abs(value);
  const exponent = Math.min(Math.round(Math.log10(size / 100)), angular ? 0 : Infinity);
  // Dividing by a negative power of ten is not exact (53 * 0.1 is 5.300000000000001): scale by its inverse instead.
  const scaled = exponent < 0 ? size * 10 ** -exponent : size / 10 ** exponent;
  const steps = Math.round(Number(scaled.toPrecision(12)));
  const rounded = exponent < 0 ? Number((steps / 10 ** -exponent).toFixed(-exponent)) : steps * 10 ** exponent;
  return Math.sign(value) * rounded;
}

/** The rotation of an ellipse in degrees, in (-90, 90]: an ellipse turned half round is the same. */
function ellipseRotation(entity: SketchEntity): number {
  let rotation = entity.rotation ?? 0;
  while (rotation > 90) rotation -= 180;
  while (rotation <= -90) rotation += 180;
  return rotation;
}

export function isDimension(constraint: { type: string }): boolean {
  return DIMENSION_TYPES.has(constraint.type);
}

/** The measurement methods of dimension commands. */
export type DimensionMethod = "inferred" | "horizontal" | "vertical" | "pointToPoint" | "perpendicular" | "angular" | "radial" | "diametral";

export const METHODS: Record<"rapid" | "linear" | "radial" | "angular", DimensionMethod[]> = {
  rapid: ["inferred", "horizontal", "vertical", "pointToPoint", "perpendicular", "angular", "radial", "diametral"],
  linear: ["inferred", "horizontal", "vertical", "pointToPoint", "perpendicular"],
  radial: ["inferred", "radial", "diametral"],
  angular: ["angular"],
};

export const METHOD_LABELS: Record<DimensionMethod, string> = {
  inferred: "Inferred",
  horizontal: "Horizontal",
  vertical: "Vertical",
  pointToPoint: "Point-to-Point",
  perpendicular: "Perpendicular",
  angular: "Angular",
  radial: "Radial",
  diametral: "Diametral",
};

type Entities = SketchEntity[];

/** The two positions a linear dimension measures between, if it is one. */
function measuredPoints(entities: Entities, constraint: Pick<Constraint, "type" | "refs">): [Vec2, Vec2] | null {
  if (constraint.type === "length") {
    const line = entities.find((entity) => entity.id === constraint.refs[0]);
    return line ? [pointAt(entities, line.p1), pointAt(entities, line.p2)] : null;
  }
  if (constraint.type === "distance" || constraint.type === "hdistance" || constraint.type === "vdistance") {
    return [pointAt(entities, constraint.refs[0]), pointAt(entities, constraint.refs[1])];
  }
  if (constraint.type === "pointLineDistance") {
    const line = entities.find((entity) => entity.id === constraint.refs[1]);
    if (!line) return null;
    const p = pointAt(entities, constraint.refs[0]);
    return [p, closestOn({ kind: "line", a: pointAt(entities, line.p1), b: pointAt(entities, line.p2) }, p, true)];
  }
  return null;
}

function directionOf(entities: Entities, line: SketchEntity): Vec2 {
  return unit(sub(pointAt(entities, line.p2), pointAt(entities, line.p1)));
}

export type Sector = [1 | -1, 1 | -1];

/**
 * The sector of two lines, taken whole, that holds `at`: the signs of `at` written from their
 * crossing along the direction of each. Opposite sectors measure the same angle, so the first sign
 * is always 1; null when the lines are parallel.
 */
export function sectorAt(entities: Entities, refs: number[], at: Vec2): Sector | null {
  const [first, second] = refs.map((id) => entities.find((entity) => entity.id === id));
  const [c1, c2] = [first && curveOf(entities, first), second && curveOf(entities, second)];
  if (!first || !second || c1?.kind !== "line" || c2?.kind !== "line") return null;
  const vertex = intersections(c1, c2, true, true)[0];
  const [d1, d2] = [directionOf(entities, first), directionOf(entities, second)];
  const across = cross(d1, d2);
  if (!vertex || Math.abs(across) < 1e-12) return null;
  const w = sub(at, vertex);
  const u = cross(w, d2) / across;
  const v = cross(d1, w) / across;
  return u < 0 === v < 0 ? [1, 1] : [1, -1];
}

/** What a constraint stores for a sector: nothing for the default one. */
export function sectorField(sector: Sector | null | undefined): { sector?: Sector } {
  return sector && sector[0] * sector[1] < 0 ? { sector: [1, -1] } : {};
}

/** The rays an angle runs between: the direction of each line, turned round by its sign. */
function angleRays(entities: Entities, first: SketchEntity, second: SketchEntity, sector: Sector | undefined): [Vec2, Vec2] {
  const [s1, s2] = sector ?? [1, 1];
  return [scale(directionOf(entities, first), s1), scale(directionOf(entities, second), s2)];
}

/** The current measure of what a dimension between the given entities constrains. */
export function measure(entities: Entities, type: string, refs: number[], sector?: Sector): number {
  const first = entities.find((entity) => entity.id === refs[0]);
  const points = measuredPoints(entities, { type, refs });
  switch (type) {
    case "length":
    case "distance":
    case "pointLineDistance":
      return points ? distance(points[0], points[1]) : 0;
    case "hdistance":
      return points ? Math.abs(points[1][0] - points[0][0]) : 0;
    case "vdistance":
      return points ? Math.abs(points[1][1] - points[0][1]) : 0;
    case "diameter":
      return first ? 2 * radiusOf(entities, first) : 0;
    case "radius":
      return first ? radiusOf(entities, first) : 0;
    case "majorRadius":
      return first?.radius ?? 0;
    case "minorRadius":
      return first?.minorRadius ?? 0;
    case "ellipseAngle":
      return first ? ellipseRotation(first) : 0;
    case "angle": {
      const second = entities.find((entity) => entity.id === refs[1]);
      if (!first || !second) return 0;
      const cosine = dot(...angleRays(entities, first, second, sector));
      return (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI;
    }
    default:
      return 0;
  }
}

/**
 * Which linear dimension two positions get from where its text is placed: above or below the
 * span gives a horizontal one, beside it a vertical one, anywhere else the straight distance.
 */
export function inferLinear(a: Vec2, b: Vec2, label: Vec2): "distance" | "hdistance" | "vdistance" {
  const insideX = label[0] > Math.min(a[0], b[0]) && label[0] < Math.max(a[0], b[0]);
  const insideY = label[1] > Math.min(a[1], b[1]) && label[1] < Math.max(a[1], b[1]);
  if (insideX && !insideY && Math.abs(a[0] - b[0]) > 1e-9) return "hdistance";
  if (insideY && !insideX && Math.abs(a[1] - b[1]) > 1e-9) return "vdistance";
  return "distance";
}

export interface DimensionPick {
  id: number;
  /** Where the object was picked: tells which end of a line is meant. */
  at: Vec2;
}

export interface PlannedDimension {
  type: string;
  refs: number[];
  /** `angle`: the sector that holds the text. */
  sector?: Sector;
}

/**
 * The dimension Rapid Dimension would create for one or two picked objects, the text being
 * placed at `label`. Returns a sentence when the objects cannot be dimensioned this way.
 */
export function inferDimension(data: SketchData, picks: DimensionPick[], label: Vec2, method: DimensionMethod): PlannedDimension | string {
  const { entities } = data;
  const [a, b] = picks.map((pick) => entityOf(data, pick.id));
  if (!a) return "Select an object to dimension";
  const centreOrPoint = (entity: SketchEntity) => (entity.type === "point" ? entity.id : isRound(entity) || entity.type === "ellipse" ? entity.center! : null);
  const linear = (p: number, q: number): { type: string; refs: number[] } => {
    const type =
      method === "horizontal" ? "hdistance" : method === "vertical" ? "vdistance" : method === "pointToPoint" ? "distance" : inferLinear(pointAt(entities, p), pointAt(entities, q), label);
    return { type, refs: [p, q] };
  };
  const nearEnd = (line: SketchEntity, at: Vec2) => (distance(at, pointAt(entities, line.p1)) <= distance(at, pointAt(entities, line.p2)) ? line.p1! : line.p2!);

  if (!b && a.type === "ellipse") {
    if (method === "angular") return { type: "ellipseAngle", refs: [a.id] };
    if (method !== "inferred" && method !== "radial") return "An ellipse takes its radii, or its angle by Angular Dimension";
    // The radius whose end the pick is nearer.
    const t = ellipseParameter(ellipseOf(entities, a), picks[0]!.at);
    return { type: Math.abs(Math.cos(t)) >= Math.abs(Math.sin(t)) ? "majorRadius" : "minorRadius", refs: [a.id] };
  }
  if (!b) {
    if (isRound(a)) {
      if (method === "radial") return { type: "radius", refs: [a.id] };
      if (method === "diametral") return { type: "diameter", refs: [a.id] };
      if (method !== "inferred") return "Select a second object for this measurement method";
      return { type: a.type === "circle" ? "diameter" : "radius", refs: [a.id] };
    }
    if (a.type !== "line") return "Select a second object to dimension to";
    if (method === "radial" || method === "diametral" || method === "angular" || method === "perpendicular") return "Select a second object for this measurement method";
    if (method === "inferred") {
      // Beside the line, nearer its normal than the vertical or the horizontal, the text gives its true length.
      const [p, q] = [pointAt(entities, a.p1), pointAt(entities, a.p2)];
      const along = dot(sub(label, p), sub(q, p)) / Math.max(dot(sub(q, p), sub(q, p)), 1e-18);
      const offset = sub(label, scale(add(p, q), 0.5));
      const size = Math.hypot(offset[0], offset[1]);
      const normal = size > 1e-12 ? Math.abs(dot(offset, perp(unit(sub(q, p))))) / size : 0;
      if (along > 0 && along < 1 && normal > Math.max(Math.abs(offset[0]), Math.abs(offset[1])) / size) return { type: "length", refs: [a.id] };
    }
    const span = linear(a.p1!, a.p2!);
    return span.type === "distance" ? { type: "length", refs: [a.id] } : span;
  }

  if (method === "radial" || method === "diametral") return "A radial dimension takes one arc or circle";
  if (a.type === "line" && b.type === "line") {
    const parallel = Math.abs(cross(directionOf(entities, a), directionOf(entities, b))) < 1e-6;
    if (method === "angular" || (method === "inferred" && !parallel)) {
      return parallel ? "Parallel lines have no angle to dimension" : { type: "angle", refs: [a.id, b.id], ...sectorField(sectorAt(entities, [a.id, b.id], label)) };
    }
    if (method === "inferred" || method === "perpendicular") {
      return parallel ? { type: "pointLineDistance", refs: [nearEnd(b, picks[1]!.at), a.id] } : "Perpendicular needs a point and a line, or two parallel lines";
    }
    // The ends nearest to where each line was picked: two lines picked near their tops give the distance between the tops.
    return linear(nearEnd(a, picks[0]!.at), nearEnd(b, picks[1]!.at));
  }
  if (method === "angular") return "An angular dimension takes two lines";
  const line = a.type === "line" ? a : b.type === "line" ? b : null;
  const other = line === a ? b : a;
  if (line) {
    const point = centreOrPoint(other);
    if (point === null) return "These two objects cannot be dimensioned together";
    if (method === "inferred" || method === "perpendicular") return { type: "pointLineDistance", refs: [point, line.id] };
    return linear(point, nearEnd(line, picks[line === a ? 0 : 1]!.at));
  }
  if (method === "perpendicular") return "Perpendicular needs a point and a line";
  const [p, q] = [centreOrPoint(a), centreOrPoint(b)];
  if (p === null || q === null || p === q) return "These two objects cannot be dimensioned together";
  return linear(p, q);
}

/**
 * The dimension offered for a selection of one or two objects, as sketcher shows candidate
 * dimensions when curves are selected: null when nothing would be measured or it is already dimensioned.
 */
export function proposeDimension(data: SketchData, ids: number[]): PlannedDimension | null {
  if (ids.length === 0 || ids.length > 2) return null;
  const { entities } = data;
  const placeOf = (id: number): Vec2 | null => {
    const entity = entityOf(data, id);
    if (!entity) return null;
    if (entity.type === "point") return pointAt(entities, id);
    if (entity.type === "line") return scale(add(pointAt(entities, entity.p1), pointAt(entities, entity.p2)), 0.5);
    return isRound(entity) || (entity.type === "ellipse" && ids.length === 2) ? pointAt(entities, entity.center) : null;
  };
  const places = ids.map(placeOf);
  if (places.some((place) => place === null)) return null;
  const picks = ids.map((id, k) => ({ id, at: places[k]! }));
  // A label far off one line gives its true length; between two objects, their straight distance.
  const label = picks.length === 1 ? add(picks[0]!.at, [1e9, 1e9]) : scale(add(picks[0]!.at, picks[1]!.at), 0.5);
  const planned = inferDimension(data, picks, label, "inferred");
  if (typeof planned === "string") return null;
  if (constraintExists(data, planned.type, planned.refs) || constraintExists({ constraints: data.references }, planned.type, planned.refs)) return null;
  const line = picks.length === 1 ? entityOf(data, ids[0]) : undefined;
  if (line?.type === "line") {
    // Its length given otherwise, between its ends, is the same value a second time.
    const ends = [line.p1, line.p2];
    const length = measure(entities, planned.type, planned.refs, planned.sector);
    const spans = (constraint: Constraint) =>
      ["distance", "hdistance", "vdistance"].includes(constraint.type) && ends.every((end) => constraint.refs.includes(end!)) && Math.abs(measure(entities, constraint.type, constraint.refs) - length) < 1e-6;
    if ([...data.constraints, ...data.references].some(spans)) return null;
  }
  return measure(entities, planned.type, planned.refs, planned.sector) > 1e-9 ? planned : null;
}

/**
 * The proposal for one line once its text is dragged to `label`: its true length, its horizontal or
 * its vertical extent, as a dimension placed there by Rapid Dimension would be.
 */
export function proposalAt(data: SketchData, proposed: PlannedDimension, label: Vec2): PlannedDimension {
  const line =
    proposed.type === "length"
      ? entityOf(data, proposed.refs[0]!)
      : (proposed.type === "hdistance" || proposed.type === "vdistance") && proposed.refs.length === 2
        ? data.entities.find((entity) => entity.type === "line" && entity.p1 === proposed.refs[0] && entity.p2 === proposed.refs[1])
        : undefined;
  if (line?.type !== "line") return proposed;
  const middle = scale(add(pointAt(data.entities, line.p1), pointAt(data.entities, line.p2)), 0.5);
  const planned = inferDimension(data, [{ id: line.id, at: middle }], label, "inferred");
  if (typeof planned === "string" || constraintExists(data, planned.type, planned.refs) || !(measure(data.entities, planned.type, planned.refs) > 1e-9)) return proposed;
  return planned;
}

/** Where a dimension's text sits when the user has not placed it. */
export function defaultLabel(entities: Entities, constraint: Pick<Constraint, "type" | "refs" | "sector">): Vec2 {
  const points = measuredPoints(entities, constraint);
  if (points) {
    const [a, b] = points;
    const length = distance(a, b) || 1;
    const offset = Math.max(length * 0.25, 4);
    return add(scale(add(a, b), 0.5), scale(perp(unit(sub(b, a))), -offset));
  }
  const target = entities.find((entity) => entity.id === constraint.refs[0]);
  if (constraint.type === "angle") {
    // Inside the angle, on its bisector, at a distance in keeping with the shorter line.
    const second = entities.find((entity) => entity.id === constraint.refs[1]);
    const [c1, c2] = [target && curveOf(entities, target), second && curveOf(entities, second)];
    if (target && second && c1?.kind === "line" && c2?.kind === "line") {
      const vertex = intersections(c1, c2, true, true)[0];
      const bisector = add(...angleRays(entities, target, second, constraint.sector));
      if (vertex && norm(bisector) > 1e-9) return add(vertex, scale(unit(bisector), Math.max(Math.min(distance(c1.a, c1.b), distance(c2.a, c2.b)) * 0.5, 8)));
    }
  }
  if (target && isRound(target)) return polar(pointAt(entities, target.center), radiusOf(entities, target) * 1.5, Math.PI / 4);
  if (target?.type === "ellipse") {
    const shape = ellipseOf(entities, target);
    if (constraint.type === "minorRadius") return add(shape.centre, scale(shape.v, shape.b * 1.4));
    if (constraint.type === "ellipseAngle") return polar(shape.centre, shape.a * 0.6, (ellipseRotation(target) * Math.PI) / 360);
    return add(shape.centre, scale(shape.u, shape.a * 1.3));
  }
  if (target?.type === "line") return add(pointAt(entities, target.p2), [6, 6]);
  return [0, 0];
}

export function labelOf(entities: Entities, constraint: Constraint): Vec2 {
  return constraint.label ?? defaultLabel(entities, constraint);
}

export type DimensionLabelMode = "expression" | "name" | "value";

/** A measured value is shown to this many decimals; a typed one as typed, up to `TYPED_DECIMALS`. */
export const SHOWN_DECIMALS = 3;
export const TYPED_DECIMALS = 6;

export function formatNumber(value: number, decimals = SHOWN_DECIMALS): string {
  return String(Number(value.toFixed(decimals)));
}

/** A value an on-screen box reads while the cursor moves: always the same number of decimals. */
export function liveNumber(value: number): string {
  return value.toFixed(SHOWN_DECIMALS);
}

/** What a dimension shows: the value stored in it as typed, a measured one rounded to `SHOWN_DECIMALS`. */
export function shownDecimals(constraint: Pick<Constraint, "value">, value: number): number {
  return typeof constraint.value === "number" && value === constraint.value ? TYPED_DECIMALS : SHOWN_DECIMALS;
}

/** The value a click on a proposed dimension creates, as `roundedDimension` gives it in the units shown. */
export function proposedValue(type: string, measured: number, units?: Units): number {
  const length = isAngular(type) ? undefined : units;
  return fromUnits(roundedDimension(toUnits(measured, length), isAngular(type)), length);
}

/** `units`: those of the part, in which a length is shown; the sketch itself is in millimetres. */
export function formatDimension(constraint: Constraint, value: number, mode: DimensionLabelMode, units?: Units): string {
  const length = isAngular(constraint.type) ? undefined : units;
  const number = formatNumber(toUnits(value, length), shownDecimals(constraint, value));
  const radial = constraint.type === "radius" || constraint.type === "majorRadius" || constraint.type === "minorRadius";
  const text = constraint.type === "diameter" ? `Ø${number}` : radial ? `R${number}` : isAngular(constraint.type) ? `${number}°` : number;
  if (!constraint.name || mode === "value") return text;
  if (mode === "name") return constraint.name;
  // A dimension driven by a formula shows it: p3=width/2.
  return `${constraint.name}=${typeof constraint.value === "string" ? typedFormula(constraint.value, length) : text}`;
}

export interface DimensionShape {
  /** Extension lines and the dimension line, as polylines in sketch coordinates. */
  lines: Vec2[][];
  /** Arrowheads: the tip, and the direction the arrow points in. */
  arrows: { tip: Vec2; direction: Vec2 }[];
  /** Angle of the text, in radians, readable from the bottom or the right. */
  textAngle: number;
}

function readable(angle: number): number {
  const wrapped = turn(angle);
  return wrapped > Math.PI / 2 + 1e-9 && wrapped <= (3 * Math.PI) / 2 + 1e-9 ? wrapped - Math.PI : wrapped;
}

/**
 * How a dimension is drawn: extension lines leaving a gap at the object and passing the dimension
 * line, a dimension line with an arrowhead at each end, an arc for an angle, a leader for a radius.
 *
 * @param gap sketch units for the gap and overshoot of extension lines
 */
export function dimensionShape(entities: Entities, constraint: Constraint, gap: number): DimensionShape | null {
  const label = labelOf(entities, constraint);
  const points = measuredPoints(entities, constraint);
  if (points) {
    const [a, b] = points;
    let direction = sub(b, a);
    if (constraint.type === "hdistance") direction = [1, 0];
    if (constraint.type === "vdistance") direction = [0, 1];
    if (norm(direction) < 1e-12) direction = [1, 0];
    const u = unit(direction);
    const foot = (p: Vec2): Vec2 => add(label, scale(u, dot(sub(p, label), u)));
    let [fa, fb] = [foot(a), foot(b)];
    if (dot(sub(fb, fa), u) < 0) [fa, fb] = [fb, fa];
    const extension = (from: Vec2, to: Vec2): Vec2[] => {
      const length = distance(from, to);
      if (length < 1e-9) return [];
      const along = unit(sub(to, from));
      return [add(from, scale(along, Math.min(gap, length / 2))), add(to, scale(along, gap))];
    };
    const span = distance(fa, fb);
    const along = dot(sub(label, fa), u);
    // Text outside the span: the dimension line runs on to it.
    const line: Vec2[] = along < 0 ? [label, fb] : along > span ? [fa, label] : [fa, fb];
    return {
      lines: [extension(points[0], foot(points[0])), extension(points[1], foot(points[1])), line].filter((polyline) => polyline.length > 0),
      arrows: [
        { tip: fa, direction: scale(u, -1) },
        { tip: fb, direction: u },
      ],
      textAngle: readable(Math.atan2(u[1], u[0])),
    };
  }
  const target = entities.find((entity) => entity.id === constraint.refs[0]);
  if (target?.type === "ellipse" && (constraint.type === "majorRadius" || constraint.type === "minorRadius")) {
    const shape = ellipseOf(entities, target);
    const major = constraint.type === "majorRadius";
    const axis = major ? shape.u : shape.v;
    const sign = dot(sub(label, shape.centre), axis) < 0 ? -1 : 1;
    const tip = add(shape.centre, scale(axis, sign * (major ? shape.a : shape.b)));
    return { lines: [[shape.centre, tip], [tip, label]], arrows: [{ tip, direction: scale(axis, sign) }], textAngle: readable(angleOf(shape.centre, tip)) };
  }
  if (target?.type === "ellipse" && constraint.type === "ellipseAngle") {
    // From the x direction round to the major axis, about the centre.
    const centre = pointAt(entities, target.center);
    const radius = Math.max(distance(label, centre), gap * 4);
    const sweep = (ellipseRotation(target) * Math.PI) / 180;
    const arc = arcPolyline(centre, polar(centre, radius, 0), sweep);
    const end = arc.at(-1)!;
    return {
      lines: [[centre, polar(centre, radius + gap, 0)], [centre, polar(centre, radius + gap, sweep)], arc],
      arrows: Math.abs(sweep) > 1e-9 ? [{ tip: end, direction: scale(perp(unit(sub(end, centre))), sweep > 0 ? 1 : -1) }] : [],
      textAngle: 0,
    };
  }
  if (target && isRound(target) && (constraint.type === "radius" || constraint.type === "diameter")) {
    const centre = pointAt(entities, target.center);
    const radius = radiusOf(entities, target);
    const outward = distance(label, centre) < 1e-9 ? ([1, 0] as Vec2) : unit(sub(label, centre));
    const rim = add(centre, scale(outward, radius));
    const inside = distance(label, centre) < radius;
    if (constraint.type === "radius") {
      return { lines: [[centre, inside ? rim : label]], arrows: [{ tip: rim, direction: inside ? outward : scale(outward, -1) }], textAngle: readable(angleOf(centre, rim)) };
    }
    const opposite = add(centre, scale(outward, -radius));
    return {
      lines: [[opposite, inside ? rim : label]],
      arrows: inside
        ? [{ tip: rim, direction: outward }, { tip: opposite, direction: scale(outward, -1) }]
        : [{ tip: rim, direction: scale(outward, -1) }, { tip: opposite, direction: outward }],
      textAngle: readable(angleOf(centre, rim)),
    };
  }
  if (constraint.type === "angle") {
    const [first, second] = [target, entities.find((entity) => entity.id === constraint.refs[1])];
    const [c1, c2] = [first && curveOf(entities, first), second && curveOf(entities, second)];
    if (!first || !second || c1?.kind !== "line" || c2?.kind !== "line") return null;
    const vertex = intersections(c1, c2, true, true)[0];
    if (!vertex) return null;
    const radius = Math.max(distance(label, vertex), gap * 4);
    const [r1, r2] = angleRays(entities, first, second, constraint.sector);
    // The arc lies in the stored sector or the one opposite, on the side nearer its text.
    const across = dot(sub(label, vertex), add(r1, r2)) < 0;
    const from = Math.atan2(r1[1], r1[0]) + (across ? Math.PI : 0);
    let sweep = turn(Math.atan2(r2[1], r2[0]) - Math.atan2(r1[1], r1[0]));
    if (sweep > Math.PI) sweep -= 2 * Math.PI;
    const start = polar(vertex, radius, from);
    const end = polar(vertex, radius, from + sweep);
    const sign = Math.sign(sweep) || 1;
    // Text beside the drawn sector, as in a constraint stored before sectors: the arc goes on past the nearer ray to it.
    const past = turn(sign * (Math.atan2(label[1] - vertex[1], label[0] - vertex[0]) - from));
    const beyondEnd = past - Math.abs(sweep);
    const beyondStart = 2 * Math.PI - past;
    const extension =
      past <= Math.abs(sweep) || distance(label, vertex) < 1e-9
        ? []
        : beyondEnd <= beyondStart
          ? arcPolyline(vertex, end, sign * beyondEnd)
          : arcPolyline(vertex, polar(vertex, radius, from - sign * beyondStart), sign * beyondStart);
    // Each line is carried on to the arc where it stops short of it.
    const reach = (line: { a: Vec2; b: Vec2 }, to: Vec2): Vec2[] => {
      const near = distance(line.a, to) < distance(line.b, to) ? line.a : line.b;
      const onLine = dot(sub(to, line.a), sub(line.b, line.a)) >= 0 && dot(sub(to, line.b), sub(line.a, line.b)) >= 0;
      return onLine ? [] : [near, add(to, scale(unit(sub(to, near)), gap))];
    };
    return {
      lines: [arcPolyline(vertex, start, sweep), extension, reach(c1, start), reach(c2, end)].filter((polyline) => polyline.length > 0),
      arrows: [
        { tip: start, direction: scale(perp(unit(sub(start, vertex))), -sign) },
        { tip: end, direction: scale(perp(unit(sub(end, vertex))), sign) },
      ],
      textAngle: 0,
    };
  }
  return null;
}

/** An arrowhead of a dimension, dragged to change its value: dragging along `grows` increases it. */
export interface DimensionHandle {
  tip: Vec2;
  grows: Vec2;
  /** How much the value changes for each unit the arrowhead moves: a diameter has two rims. */
  factor: number;
  /** The vertex an angle turns about. */
  pivot?: Vec2;
}

/** The arrowheads of a dimension that can be dragged; a formula is never replaced by a drag. */
export function dimensionHandles(entities: Entities, constraint: Constraint, gap: number): DimensionHandle[] {
  if (typeof constraint.value !== "number" || !DIMENSION_TYPES.has(constraint.type)) return [];
  const shape = dimensionShape(entities, constraint, gap);
  if (!shape) return [];
  const target = entities.find((entity) => entity.id === constraint.refs[0]);
  if ((constraint.type === "radius" || constraint.type === "diameter") && target && isRound(target)) {
    const centre = pointAt(entities, target.center);
    return shape.arrows.map(({ tip }) => ({ tip, grows: unit(sub(tip, centre)), factor: constraint.type === "diameter" ? 2 : 1 }));
  }
  if (constraint.type === "angle") {
    const [c1, c2] = [target, entities.find((entity) => entity.id === constraint.refs[1])].map((entity) => entity && curveOf(entities, entity));
    const pivot = c1?.kind === "line" && c2?.kind === "line" ? intersections(c1, c2, true, true)[0] : undefined;
    if (!pivot || shape.arrows.length < 2) return [];
    return shape.arrows.map(({ tip, direction }) => ({ tip, grows: direction, factor: 1, pivot }));
  }
  return shape.arrows.map(({ tip, direction }) => ({ tip, grows: direction, factor: 1 }));
}

/**
 * The value a dimension takes while one of its arrowheads is dragged from `from` to `to`: a whole
 * millimetre, or a whole degree strictly between 0 and 180.
 */
export function draggedValue(handle: DimensionHandle, start: number, from: Vec2, to: Vec2): number {
  if (handle.pivot) {
    const [a, b] = [sub(from, handle.pivot), sub(to, handle.pivot)];
    if (norm(a) < 1e-9 || norm(b) < 1e-9) return start;
    const side = Math.sign(cross(a, handle.grows)) || 1;
    const turned = (Math.atan2(cross(a, b), dot(a, b)) * 180) / Math.PI;
    return Math.min(179, Math.max(1, Math.round(start + handle.factor * side * turned)));
  }
  return Math.max(1, Math.round(start + handle.factor * dot(sub(to, from), handle.grows)));
}
