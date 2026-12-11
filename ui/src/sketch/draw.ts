// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2 } from "../engine/types";
import { createArc, createCircle, createEllipse, createLine, createPoint, createPolygon, createRectangle, createSpline, type Placed } from "./create";
import { ellipseFrame, ellipseSpan } from "./ellipse";
import { byPoles, samples, throughPoints } from "./spline";
import { add, angleOf, arcPolyline, circleThrough, distance, dot, lerp, perp, polar, scale, sub, TAU, turn, unit } from "./geometry";
import type { Draft } from "./model";
import type { Inference } from "./snap";

export type PolygonSize = "inscribed" | "circumscribed" | "side";

export type DrawToolId = "line" | "arc" | "circle" | "rectangle" | "point" | "polygon" | "ellipse" | "spline";

export interface DrawOptions {
  /** What the on-screen boxes of a second point ask for: its coordinates, or a length and an angle. */
  inputMode: "coordinate" | "parameter";
  arcMethod: "threePoint" | "centre";
  circleMethod: "centre" | "threePoint";
  rectangleMethod: "twoPoint" | "threePoint" | "centre";
  polygonSides: number;
  /** What the second position of a polygon and its typed size give: the middle of a side and the inscribed radius, a corner and the circumscribed radius, or a corner and the side length. */
  polygonSize: PolygonSize;
  splineMethod: "through" | "poles";
  /** By poles only. */
  splineDegree: number;
  splineClosed: boolean;
  /** Off, the ellipse is the part from the start to the end angle of its parameter, in degrees as typed. */
  ellipseClosed: boolean;
  ellipseStart: string;
  ellipseEnd: string;
}

/** What a curve being created is made from so far. */
export interface DrawInput {
  options: DrawOptions;
  /** The origin of the sketch: XC and YC are counted from it. */
  origin: Vec2;
  placed: Placed[];
  /** Values typed in the on-screen boxes of each position, null where nothing was typed. */
  typed: (number | null)[][];
  /** How far the cursor has turned about the centre of an arc since its start, in radians. */
  sweep: number;
  /** The id of the X axis line, against which a typed angle is dimensioned. */
  xAxis: number;
}

export interface DrawTool {
  /** How many positions the curve takes. */
  count(options: DrawOptions): number;
  /** Labels of the on-screen boxes for position `n`. */
  fields(n: number, options: DrawOptions): string[];
  /** The start of the straight line being placed at position `n`, for direction inference. */
  from?(input: DrawInput, n: number): Vec2 | undefined;
  /** Applies the values typed for position `n` to what was inferred at the cursor. */
  lock(input: DrawInput, n: number, inferred: Inference, cursor: Vec2): Inference;
  /** The curve as it would be with its next position at `at`. */
  preview(input: DrawInput, at: Vec2): Vec2[][];
  /** Creates the curve; returns a sentence when it cannot exist. */
  create(draft: Draft, input: DrawInput, relation: Inference["relation"]): string | void;
}

const XY = ["XC", "YC"];
const free = (at: Vec2): Inference => ({ at, snap: null, relation: null, helpers: [] });
const degrees = (value: number) => (value * Math.PI) / 180;

function lockXY(input: DrawInput, n: number, inferred: Inference): Inference {
  const [x, y] = input.typed[n] ?? [];
  if (x == null && y == null) return inferred;
  return free([x != null ? input.origin[0] + x : inferred.at[0], y != null ? input.origin[1] + y : inferred.at[1]]);
}

/** A length and an angle from `from`; a box left empty follows the cursor. */
function lockPolar(input: DrawInput, n: number, from: Vec2, inferred: Inference, cursor: Vec2): Inference {
  const [length, angle] = input.typed[n] ?? [];
  if (length == null && angle == null) return inferred;
  const d: Vec2 = angle != null ? [Math.cos(degrees(angle)), Math.sin(degrees(angle))] : unit(sub(inferred.at, from));
  const reach = length ?? Math.max(dot(sub(cursor, from), d), 0);
  const quarter = angle != null ? turn(degrees(angle)) / (Math.PI / 2) : NaN;
  const relation: Inference["relation"] = angle == null ? inferred.relation : quarter % 2 === 0 ? { type: "horizontal" } : quarter % 2 === 1 ? { type: "vertical" } : null;
  return { at: add(from, scale(d, reach)), snap: null, relation, helpers: [] };
}

function lockRadius(radius: number | null | undefined, centre: Vec2, inferred: Inference): Inference {
  if (radius == null) return inferred;
  return free(add(centre, scale(unit(sub(inferred.at, centre)), radius)));
}

function typedDimensions(draft: Draft, input: DrawInput, n: number, line: number): void {
  const [length, angle] = input.typed[n] ?? [];
  if (input.options.inputMode !== "parameter") return;
  // A negative length only gives the direction: the dimension is the length itself.
  if (length != null && length !== 0) draft.dimension("length", [line], Math.abs(length));
  // The engine measures the angle between two lines from 0 to 180 degrees, so only such an angle can be kept.
  if (angle != null && angle > 0 && angle < 180 && angle !== 90) draft.dimension("angle", [input.xAxis, line], angle);
}

const line: DrawTool = {
  count: () => 2,
  fields: (n, options) => (n === 0 || options.inputMode === "coordinate" ? XY : ["Length", "Angle"]),
  from: (input, n) => (n === 1 ? input.placed[0]!.at : undefined),
  lock: (input, n, inferred, cursor) =>
    n === 0 || input.options.inputMode === "coordinate" ? lockXY(input, n, inferred) : lockPolar(input, n, input.placed[0]!.at, inferred, cursor),
  preview: (input, at) => (input.placed.length === 1 ? [[input.placed[0]!.at, at]] : []),
  create(draft, input, relation) {
    const [start, end] = input.placed as [Placed, Placed];
    if (distance(start.at, end.at) < 1e-9) return "A line needs two different points";
    typedDimensions(draft, input, 1, createLine(draft, start, end, relation).id);
  },
};

const point: DrawTool = {
  count: () => 1,
  fields: () => XY,
  lock: lockXY,
  preview: () => [],
  create: (draft, input) => void createPoint(draft, input.placed[0]!),
};

/** The arc from `start` to `end` through `on`: its centre and the angle it turns through, signed. */
export function arcThrough(start: Vec2, end: Vec2, on: Vec2): { centre: Vec2; sweep: number } | null {
  const circle = circleThrough(start, end, on);
  if (!circle) return null;
  const whole = turn(angleOf(circle.centre, end) - angleOf(circle.centre, start));
  const passes = turn(angleOf(circle.centre, on) - angleOf(circle.centre, start)) < whole;
  return { centre: circle.centre, sweep: passes ? whole : whole - TAU };
}

/** The arc of a given radius from `start` to `end` that bulges towards `side`. */
function arcOfRadius(start: Vec2, end: Vec2, radius: number, side: Vec2): { centre: Vec2; sweep: number } | null {
  const half = distance(start, end) / 2;
  if (half < 1e-9 || radius < half) return null;
  const normal = perp(unit(sub(end, start)));
  const towards = dot(sub(side, start), normal) >= 0 ? 1 : -1;
  const centre = add(lerp(start, end, 0.5), scale(normal, -towards * Math.sqrt(radius * radius - half * half)));
  return arcThrough(start, end, add(centre, scale(normal, towards * radius)));
}

function endOfSweep(input: DrawInput): Vec2 {
  const [centre, start] = [input.placed[0]!.at, input.placed[1]!.at];
  return polar(centre, distance(centre, start), angleOf(centre, start) + input.sweep);
}

const arc: DrawTool = {
  count: () => 3,
  fields: (n, options) => (options.arcMethod === "threePoint" ? (n === 2 ? ["Radius"] : XY) : n === 0 ? XY : n === 1 ? ["Radius"] : ["Sweep Angle"]),
  lock(input, n, inferred) {
    if (input.options.arcMethod === "threePoint") return n === 2 ? inferred : lockXY(input, n, inferred);
    if (n === 0) return lockXY(input, n, inferred);
    if (n === 1) return lockRadius(input.typed[1]?.[0], input.placed[0]!.at, inferred);
    return inferred;
  },
  preview(input, at) {
    const { placed } = input;
    if (placed.length === 0) return [];
    if (input.options.arcMethod === "threePoint") {
      if (placed.length === 1) return [[placed[0]!.at, at]];
      const radius = input.typed[2]?.[0];
      const found = radius != null ? arcOfRadius(placed[0]!.at, placed[1]!.at, radius, at) : arcThrough(placed[0]!.at, placed[1]!.at, at);
      return found ? [arcPolyline(found.centre, placed[0]!.at, found.sweep)] : [[placed[0]!.at, placed[1]!.at]];
    }
    if (placed.length === 1) return [[placed[0]!.at, at]];
    return [arcPolyline(placed[0]!.at, placed[1]!.at, input.sweep), [placed[0]!.at, endOfSweep(input)]];
  },
  create(draft, input) {
    const { placed } = input;
    if (input.options.arcMethod === "threePoint") {
      const radius = input.typed[2]?.[0];
      const found = radius != null ? arcOfRadius(placed[0]!.at, placed[1]!.at, radius, placed[2]!.at) : arcThrough(placed[0]!.at, placed[1]!.at, placed[2]!.at);
      if (!found) return radius != null ? "The radius is too small for these two points" : "The three points of an arc cannot be aligned";
      const created = createArc(draft, { at: found.centre, snap: null }, placed[0]!, placed[1]!, found.sweep > 0, radius != null ? [] : [placed[2]!.snap]);
      if (radius != null) draft.dimension("radius", [created.id], radius);
      return;
    }
    if (Math.abs(input.sweep) < 1e-6) return "An arc needs an angle to turn through";
    const [centre, start] = [placed[0]!, placed[1]!];
    if (distance(centre.at, start.at) < 1e-9) return "An arc needs a radius";
    const end = endOfSweep(input);
    // The end keeps what it was snapped to only if that lies on the arc.
    const snap = placed[2]!.snap && distance(placed[2]!.snap.at, end) < 1e-6 ? placed[2]!.snap : null;
    const created = createArc(draft, centre, start, { at: end, snap }, input.sweep > 0);
    const radius = input.typed[1]?.[0];
    if (radius != null) draft.dimension("radius", [created.id], radius);
  },
};

const circle: DrawTool = {
  count: (options) => (options.circleMethod === "centre" ? 2 : 3),
  fields: (n, options) => (options.circleMethod === "centre" && n === 1 ? ["Diameter"] : XY),
  lock(input, n, inferred) {
    if (input.options.circleMethod === "centre" && n === 1) {
      const diameter = input.typed[1]?.[0];
      return lockRadius(diameter == null ? null : diameter / 2, input.placed[0]!.at, inferred);
    }
    return lockXY(input, n, inferred);
  },
  preview(input, at) {
    const { placed } = input;
    if (placed.length === 0) return [];
    if (input.options.circleMethod === "centre") return [arcPolyline(placed[0]!.at, at, TAU)];
    if (placed.length === 1) return [[placed[0]!.at, at]];
    const found = circleThrough(placed[0]!.at, placed[1]!.at, at);
    return found ? [arcPolyline(found.centre, at, TAU)] : [[placed[0]!.at, placed[1]!.at]];
  },
  create(draft, input) {
    const { placed } = input;
    if (input.options.circleMethod === "centre") {
      const radius = distance(placed[0]!.at, placed[1]!.at);
      if (radius < 1e-9) return "A circle needs a diameter";
      const diameter = input.typed[1]?.[0];
      const created = createCircle(draft, placed[0]!, radius, diameter == null ? [placed[1]!.snap] : []);
      if (diameter != null) draft.dimension("diameter", [created.id], diameter);
      return;
    }
    const found = circleThrough(placed[0]!.at, placed[1]!.at, placed[2]!.at);
    if (!found) return "The three points of a circle cannot be aligned";
    createCircle(draft, { at: found.centre, snap: null }, found.radius, placed.map((position) => position.snap));
  },
};

function rectangleCorners(input: DrawInput, at: Vec2): [Vec2, Vec2, Vec2, Vec2] | null {
  const placed = [...input.placed.map((position) => position.at), at];
  const method = input.options.rectangleMethod;
  if (placed.length < 2) return null;
  if (method === "twoPoint") {
    const [a, c] = placed as [Vec2, Vec2];
    return [a, [c[0], a[1]], c, [a[0], c[1]]];
  }
  if (placed.length < 3) return null;
  const [a, b, c] = placed as [Vec2, Vec2, Vec2];
  if (distance(a, b) < 1e-9) return null;
  const normal = perp(unit(sub(b, a)));
  if (method === "threePoint") {
    const rise = scale(normal, dot(sub(c, b), normal));
    return [a, b, add(b, rise), add(a, rise)];
  }
  // From the centre: `b` is the middle of a side and `c` a corner on it.
  const half = sub(b, a);
  const rise = scale(normal, Math.abs(dot(sub(c, b), normal)));
  return [sub(sub(a, half), rise), sub(add(a, half), rise), add(add(a, half), rise), add(sub(a, half), rise)];
}

const rectangle: DrawTool = {
  count: (options) => (options.rectangleMethod === "twoPoint" ? 2 : 3),
  fields: (n, options) => (n === 0 ? XY : options.rectangleMethod === "twoPoint" ? ["Width", "Height"] : n === 1 ? ["Width", "Angle"] : ["Height"]),
  from: (input, n) => (n === 1 && input.options.rectangleMethod !== "twoPoint" ? input.placed[0]!.at : undefined),
  lock(input, n, inferred, cursor) {
    if (n === 0) return lockXY(input, n, inferred);
    const first = input.placed[0]!.at;
    const [a, b] = input.typed[n] ?? [];
    if (input.options.rectangleMethod === "twoPoint") {
      if (a == null && b == null) return inferred;
      const sign = (k: 0 | 1) => (cursor[k] < first[k] ? -1 : 1);
      return free([a != null ? first[0] + sign(0) * a : inferred.at[0], b != null ? first[1] + sign(1) * b : inferred.at[1]]);
    }
    const centred = input.options.rectangleMethod === "centre";
    if (n === 1) {
      const scaled: DrawInput = { ...input, typed: input.typed.map((values, k) => (k === 1 && centred && values[0] != null ? [values[0] / 2, values[1] ?? null] : values)) };
      return lockPolar(scaled, 1, first, inferred, cursor);
    }
    if (a == null) return inferred;
    const second = input.placed[1]!.at;
    const normal = perp(unit(sub(second, first)));
    const side = dot(sub(cursor, second), normal) < 0 ? -1 : 1;
    return free(add(second, scale(normal, side * (centred ? a / 2 : a))));
  },
  preview(input, at) {
    const corners = rectangleCorners(input, at);
    if (corners) return [[...corners, corners[0]]];
    return input.placed.length === 1 && input.options.rectangleMethod !== "twoPoint" ? [[input.placed[0]!.at, at]] : [];
  },
  create(draft, input) {
    const last = input.placed.at(-1)!;
    const corners = rectangleCorners({ ...input, placed: input.placed.slice(0, -1) }, last.at);
    if (!corners || distance(corners[0], corners[1]) < 1e-9 || distance(corners[1], corners[2]) < 1e-9) return "A rectangle needs a width and a height";
    const method = input.options.rectangleMethod;
    const snaps = method === "twoPoint" ? [input.placed[0]!.snap, null, last.snap, null] : method === "threePoint" ? [input.placed[0]!.snap, input.placed[1]!.snap, null, null] : [];
    const aligned = Math.abs(corners[0][1] - corners[1][1]) < 1e-9;
    const lines = createRectangle(draft, corners, snaps, aligned);
    const typedSize = method === "twoPoint" ? input.typed[1] : [input.typed[1]?.[0] ?? null, input.typed[2]?.[0] ?? null];
    if (typedSize?.[0] != null) draft.dimension("length", [lines[0]!.id], typedSize[0]);
    if (typedSize?.[1] != null) draft.dimension("length", [lines[1]!.id], typedSize[1]);
  },
};

/** The distance from the centre to the second position of a polygon of that size: a side's middle when inscribed, a corner otherwise. */
export function polygonReach(size: PolygonSize, sides: number, value: number): number {
  return size === "side" ? value / (2 * Math.sin(Math.PI / sides)) : value;
}

/** The size a polygon would have with its second position `reach` from the centre: the radius, or the length of a side. */
export function polygonValue(size: PolygonSize, sides: number, reach: number): number {
  return size === "side" ? 2 * reach * Math.sin(Math.PI / sides) : reach;
}

/** The first corner of a polygon whose second position is `at`. */
function polygonCorner(options: DrawOptions, centre: Vec2, at: Vec2): Vec2 {
  const half = Math.PI / options.polygonSides;
  return options.polygonSize === "inscribed" ? polar(centre, distance(centre, at) / Math.cos(half), angleOf(centre, at) - half) : at;
}

const polygon: DrawTool = {
  count: () => 2,
  fields: (n, options) => (n === 0 ? XY : [options.polygonSize === "side" ? "Side Length" : "Radius", "Rotation"]),
  from: (input, n) => (n === 1 ? input.placed[0]!.at : undefined),
  lock(input, n, inferred, cursor) {
    if (n === 0) return lockXY(input, n, inferred);
    const [size, angle] = input.typed[n] ?? [];
    const reach = size == null ? null : polygonReach(input.options.polygonSize, input.options.polygonSides, size);
    const typed = input.typed.slice();
    typed[n] = [reach, angle ?? null];
    const locked = lockPolar({ ...input, typed }, n, input.placed[0]!.at, inferred, cursor);
    return size == null && angle == null ? locked : { ...locked, relation: null };
  },
  preview(input, at) {
    if (input.placed.length === 0) return [];
    const centre = input.placed[0]!.at;
    const sides = input.options.polygonSides;
    const corner = polygonCorner(input.options, centre, at);
    const corners = Array.from({ length: sides + 1 }, (_, k) => polar(centre, distance(centre, corner), angleOf(centre, corner) + (k * TAU) / sides));
    return [corners];
  },
  create(draft, input) {
    const [centre, placed] = input.placed as [Placed, Placed];
    if (distance(centre.at, placed.at) < 1e-9) return "A polygon needs a radius";
    const { polygonSides: sides, polygonSize: size } = input.options;
    const [typedSize, typedAngle] = input.typed[1] ?? [];
    createPolygon(draft, centre, polygonCorner(input.options, centre.at, placed.at), sides, {
      ...(typedSize != null ? { size: { type: size, value: typedSize } } : {}),
      ...(typedAngle != null ? { rotation: typedAngle } : {}),
      xAxis: input.xAxis,
      inscribed: size === "inscribed",
    });
  },
};

/** The radii and rotation of the ellipse of a centre, an end of its major radius and a point at its minor radius. */
function ellipseOfClicks(centre: Vec2, major: Vec2, minor: Vec2): { a: number; b: number; rotation: number } {
  const a = distance(centre, major);
  const u = a > 1e-12 ? unit(sub(major, centre)) : ([1, 0] as Vec2);
  return { a, b: Math.abs(dot(sub(minor, centre), perp(u))), rotation: Math.atan2(u[1], u[0]) };
}

/**
 * The start and end parameters of a part of an ellipse, in radians, or null for a whole one. With
 * Closed unticked, the same start and end are refused in words: Closed asks for a whole ellipse.
 */
export function ellipseLimits(options: DrawOptions): [number, number] | null | string {
  if (options.ellipseClosed) return null;
  const [start, end] = [Number(options.ellipseStart), Number(options.ellipseEnd)];
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "Start Angle and End Angle: enter numbers";
  const sweep = turn(degrees(end - start));
  return sweep < 1e-9 ? "Start Angle and End Angle are the same: tick Closed for a whole ellipse" : [degrees(start), degrees(start) + sweep];
}

const ellipse: DrawTool = {
  count: () => 3,
  fields: (n) => (n === 0 ? XY : n === 1 ? ["Major Radius", "Rotation"] : ["Minor Radius"]),
  from: (input, n) => (n === 1 ? input.placed[0]!.at : undefined),
  lock(input, n, inferred, cursor) {
    if (n === 0) return lockXY(input, n, inferred);
    if (n === 1) return lockPolar(input, n, input.placed[0]!.at, inferred, cursor);
    const minor = input.typed[n]?.[0];
    if (minor == null) return inferred;
    const [centre, major] = [input.placed[0]!.at, input.placed[1]!.at];
    const across = perp(unit(sub(major, centre)));
    const side = dot(sub(cursor, centre), across) < 0 ? -1 : 1;
    return free(add(centre, scale(across, side * minor)));
  },
  preview(input, at) {
    if (input.placed.length === 0) return [];
    const centre = input.placed[0]!.at;
    if (input.placed.length === 1) return [[centre, at]];
    const { a, b, rotation } = ellipseOfClicks(centre, input.placed[1]!.at, at);
    const shape = ellipseFrame(centre, a, Math.max(b, 1e-9), rotation);
    const limits = ellipseLimits(input.options);
    const [from, to] = Array.isArray(limits) ? limits : [0, TAU];
    return [ellipseSpan(shape, from, to), [centre, input.placed[1]!.at]];
  },
  create(draft, input) {
    const [centre, major, minor] = input.placed as [Placed, Placed, Placed];
    const { a, b, rotation } = ellipseOfClicks(centre.at, major.at, minor.at);
    if (a < 1e-9 || b < 1e-9) return "An ellipse needs a major and a minor radius";
    const limits = ellipseLimits(input.options);
    if (typeof limits === "string") return limits;
    const created = createEllipse(draft, centre, a, b, (rotation * 180) / Math.PI, limits);
    const [typedMajor, typedAngle] = input.typed[1] ?? [];
    if (typedMajor != null) draft.dimension("majorRadius", [created.id], typedMajor);
    if (input.typed[2]?.[0] != null) draft.dimension("minorRadius", [created.id], input.typed[2][0]);
    if (typedAngle != null) draft.dimension("ellipseAngle", [created.id], typedAngle);
  },
};

/** The fewest points a spline takes. */
export const splineMinimum = (options: DrawOptions): number => (options.splineClosed ? 3 : 2);

// A spline takes points until it is finished: `count` never lets a click create it.
const spline: DrawTool = {
  count: () => Infinity,
  fields: () => XY,
  lock: (input, n, inferred) => lockXY(input, n, inferred),
  preview(input, at) {
    const at2 = [...input.placed.map((placed) => placed.at), at];
    const { splineMethod, splineClosed, splineDegree } = input.options;
    const shape = splineMethod === "poles" ? byPoles(at2, splineClosed, splineDegree) : throughPoints(at2, splineClosed);
    const curve = shape ? [samples(shape)] : at2.length > 1 ? [at2] : [];
    return splineMethod === "poles" ? [...curve, splineClosed ? [...at2, at2[0]!] : at2] : curve;
  },
  create(draft, input) {
    if (input.placed.length < splineMinimum(input.options)) return input.options.splineClosed ? "A closed spline needs three points at least" : "A spline needs two points at least";
    return createSpline(draft, input.placed, input.options);
  },
};

export const DRAW_TOOLS: Record<DrawToolId, DrawTool> = { line, arc, circle, rectangle, point, polygon, ellipse, spline };
