// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec2, Vec3 } from "../engine/types";
import type { Pick } from "../viewport/picking";
import { lengthLabel, toUnits, type Units } from "./units";

/** A point Measure took where the snap put it, or on the face under the cursor, as coordinates. */
export interface MeasuredPoint {
  kind: "location";
  at: Vec3;
  label: string;
}

/** The axis of a face of revolution or of a circular edge; a sphere gives its centre, without a direction. */
export interface MeasuredAxis {
  kind: "inferredAxis";
  of: Pick;
  label: string;
  point: Vec3;
  direction?: Vec3;
  span: [Vec3, Vec3] | null;
}

/** A solid or sheet body of the part, measured whole. */
export interface MeasuredBody {
  kind: "body";
  name: string;
  label: string;
}

/** What a set holds: objects, points or bodies, never axes. */
export type SetMember = Pick | MeasuredPoint | MeasuredBody;

/** Several objects, or several points, measured together as one item. */
export interface MeasuredSet {
  kind: "set";
  points: boolean;
  members: SetMember[];
}

/** An item of the List of Measure: an object, a point, a body, the axis of an object, or a set. */
export type MeasureItem = Pick | MeasuredPoint | MeasuredAxis | MeasuredBody | MeasuredSet;

/** Measure What: what the next click takes into the List. */
export type MeasureWhat = "object" | "point" | "vector" | "vectorPoints" | "objectSet" | "pointSet";
/** Which items of the List are measured against which. */
export type MeasureMethod = "free" | "pairs" | "chain" | "reference";
/** The kinds of results the Results Filter shows or hides. */
export type MeasureFilter = "distance" | "edge" | "angle" | "face" | "body";
export const MEASURE_FILTERS: [MeasureFilter, string][] = [
  ["distance", "Distance"],
  ["edge", "Curve/Edge"],
  ["angle", "Angle"],
  ["face", "Face"],
  ["body", "Body"],
];

export const isMeasuredPoint = (item: MeasureItem): item is MeasuredPoint => item.kind === "location";
export const isMeasuredAxis = (item: MeasureItem): item is MeasuredAxis => item.kind === "inferredAxis";
export const isMeasuredBody = (item: MeasureItem): item is MeasuredBody => item.kind === "body";
export const isMeasuredSet = (item: MeasureItem): item is MeasuredSet => item.kind === "set";
export const isPickItem = (item: MeasureItem): item is Pick => !isMeasuredPoint(item) && !isMeasuredAxis(item) && !isMeasuredBody(item) && !isMeasuredSet(item);

const sameItem = (a: MeasureItem, b: MeasureItem): boolean => {
  if (isMeasuredAxis(a) && isMeasuredAxis(b)) return a.of.kind === b.of.kind && a.of.id === b.of.id;
  if (isMeasuredBody(a) && isMeasuredBody(b)) return a.name === b.name;
  return isPickItem(a) && isPickItem(b) && a.kind === b.kind && a.id === b.id;
};

/** How many items a method other than Free keeps; a click beyond is refused. */
export const MEASURE_LIST_LIMIT = 10;

/**
 * The List after a click: an object already listed leaves it. With Free a third item starts the
 * List again; the other methods measure along the List, which grows.
 */
export function withMeasured(list: readonly MeasureItem[], item: MeasureItem, method: MeasureMethod = "free"): MeasureItem[] {
  if (list.some((other) => sameItem(other, item))) return list.filter((other) => !sameItem(other, item));
  if (method === "free") return list.length >= 2 ? [item] : [...list, item];
  return list.length >= MEASURE_LIST_LIMIT ? [...list] : [...list, item];
}

/** The List with the item at `index` one place up; the first stays first. */
export function movedUp<T>(list: readonly T[], index: number): T[] {
  if (index <= 0 || index >= list.length) return [...list];
  const moved = [...list];
  [moved[index - 1], moved[index]] = [moved[index]!, moved[index - 1]!];
  return moved;
}

/** Measure Body: a body added at the end, or taken out when it is held already or `remove` says so. */
export function withBody(bodies: readonly string[], name: string, remove: boolean): string[] {
  return bodies.includes(name) || remove ? bodies.filter((body) => body !== name) : [...bodies, name];
}

/** A click on a body in Measure Body: the body taken by itself when the dialog opened stays taken on a plain click. */
export function takeBody(bodies: readonly string[], name: string, remove: boolean, implicit: string | null | undefined): string[] {
  if (!remove && implicit === name && bodies.length === 1 && bodies[0] === name) return [...bodies];
  return withBody(bodies, name, remove);
}

/** Measure Body holds a body of a component as `@<path>#<body>`, beside the names of the part's own bodies. */
export const componentBodyKey = (path: readonly number[], body: string): string => `@${path.join(".")}#${body}`;

export function componentBodyOfKey(key: string): { path: number[]; body: string } | null {
  const at = key.indexOf("#");
  if (!key.startsWith("@") || at < 0) return null;
  return { path: key.slice(1, at).split(".").filter(Boolean).map(Number), body: key.slice(at + 1) };
}

/** What `measure.body` takes for the bodies held: their names, or every one as an occurrence once a component's is among them. */
export function bodiesToMeasure(keys: readonly string[]): { bodies: string[] } | { occurrences: { occurrence: number[]; body: string }[] } {
  if (!keys.some((key) => componentBodyOfKey(key))) return { bodies: [...keys] };
  return { occurrences: keys.map((key) => { const found = componentBodyOfKey(key); return found ? { occurrence: found.path, body: found.body } : { occurrence: [], body: key }; }) };
}

/** The keys Measure Body holds for what `bodiesToMeasure` gave: a centroid point reopened on its bodies. */
export function keysOfMeasured(given: { targets?: readonly string[]; occurrences?: readonly { occurrence: readonly number[]; body: string }[] }): string[] {
  return given.occurrences ? given.occurrences.map((each) => (each.occurrence.length === 0 ? each.body : componentBodyKey(each.occurrence, each.body))) : [...(given.targets ?? [])];
}

/**
 * A member clicked while Measure takes sets: into the set the List ends with while it is open,
 * where a member already in it leaves it; otherwise a new set, as `withMeasured` adds an item.
 */
export function withSetMember(list: readonly MeasureItem[], member: SetMember, points: boolean, open: boolean, method: MeasureMethod): MeasureItem[] {
  const last = list[list.length - 1];
  if (open && last && isMeasuredSet(last) && last.points === points) {
    const known = last.members.some((other) => sameItem(other, member) && !isMeasuredPoint(member));
    const members = known ? last.members.filter((other) => !sameItem(other, member)) : [...last.members, member];
    return members.length === 0 ? list.slice(0, -1) : [...list.slice(0, -1), { ...last, members }];
  }
  const set: MeasuredSet = { kind: "set", points, members: [member] };
  if (method === "free") return list.length >= 2 ? [set] : [...list, set];
  return list.length >= MEASURE_LIST_LIMIT ? [...list] : [...list, set];
}

/** The pairs of items of the List a method measures, by index: Free takes the two it holds. */
export function measuredPairs(count: number, method: MeasureMethod): [number, number][] {
  const pairs: [number, number][] = [];
  if (method === "free") return count === 2 ? [[0, 1]] : [];
  if (method === "pairs") for (let i = 0; i + 1 < count; i += 2) pairs.push([i, i + 1]);
  if (method === "chain") for (let i = 0; i + 1 < count; i++) pairs.push([i, i + 1]);
  if (method === "reference") for (let j = 1; j < count; j++) pairs.push([0, j]);
  return pairs;
}

/** The components of a vector along the axes of a frame, as the WCS reads it. */
export function inFrame(vector: Vec3, frame: { x: Vec3; y: Vec3; normal: Vec3 } | null | undefined): Vec3 {
  if (!frame) return vector;
  const dot = (axis: Vec3) => vector[0] * axis[0] + vector[1] * axis[1] + vector[2] * axis[2];
  return [dot(frame.x), dot(frame.y), dot(frame.normal)];
}

/** As the other results of Measure show a length: four decimals at most. */
const round = (value: number): string => String(Number(value.toFixed(4)) + 0);
export const coordinates = (at: Vec3, units?: Units): string => at.map((value) => round(toUnits(value, units))).join(", ");

/** What Measure gives for one point, or between two points, with the points and the line it draws. */
export function pointMeasures(first: Vec3, second?: Vec3, units?: Units, frame?: { x: Vec3; y: Vec3; normal: Vec3 } | null): { results: { label: string; value: string }[]; at: Vec3; points: number[]; lines: number[] } {
  if (!second) return { results: [{ label: "Point", value: `${coordinates(first, units)} ${lengthLabel(units)}` }], at: first, points: [...first], lines: [] };
  const delta = second.map((value, axis) => value - first[axis]!) as Vec3;
  return {
    results: [
      { label: "Distance", value: `${round(toUnits(Math.hypot(...delta), units))} ${lengthLabel(units)}` },
      { label: "Delta X, Y, Z", value: `${coordinates(inFrame(delta, frame), units)} ${lengthLabel(units)}` },
    ],
    at: first.map((value, axis) => (value + second[axis]!) / 2) as Vec3,
    points: [...first, ...second],
    lines: [...first, ...second],
  };
}

/** How near the drawn axis, in pixels, the cursor takes the axis rather than the face. */
export const AXIS_REACH = 8;

/** The vertices the mesh draws for a face or an edge, three numbers each. */
export function verticesOf(mesh: { faceRanges: Uint32Array; edgeRanges: Uint32Array; positions: Float32Array; indices: Uint32Array; edgePositions: Float32Array }, pick: Pick): number[] {
  const found: number[] = [];
  const ranges = pick.kind === "face" ? mesh.faceRanges : mesh.edgeRanges;
  for (let i = 0; i < ranges.length; i += 3) {
    if (ranges[i] !== pick.id) continue;
    const [first, count] = [ranges[i + 1]!, ranges[i + 2]!];
    for (let k = first; k < first + count; k++) {
      const vertex = pick.kind === "face" ? mesh.indices[k]! : k;
      const from = pick.kind === "face" ? mesh.positions : mesh.edgePositions;
      found.push(from[3 * vertex]!, from[3 * vertex + 1]!, from[3 * vertex + 2]!);
    }
  }
  return found;
}

/** The stretch of an axis that the object spans, a little longer on both ends; null without vertices. */
export function axisSpan(vertices: readonly number[], point: Vec3, direction: Vec3): [Vec3, Vec3] | null {
  if (vertices.length < 3) return null;
  let low = Infinity;
  let high = -Infinity;
  for (let k = 0; k + 2 < vertices.length; k += 3) {
    const along = (vertices[k]! - point[0]) * direction[0] + (vertices[k + 1]! - point[1]) * direction[1] + (vertices[k + 2]! - point[2]) * direction[2];
    low = Math.min(low, along);
    high = Math.max(high, along);
  }
  const margin = Math.max(0.2 * (high - low), 2);
  const at = (t: number) => point.map((value, axis) => value + direction[axis]! * t) as Vec3;
  return [at(low - margin), at(high + margin)];
}

/** The distance on screen from `p` to the segment from `a` to `b`. */
export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Whether the cursor at `pointer` takes the axis: near its drawn stretch, or near the centre of a sphere. */
export function nearAxis(axis: { point: Vec3; direction?: Vec3; span: [Vec3, Vec3] | null }, pointer: Vec2, project: (at: Vec3) => Vec2 | null): boolean {
  if (!axis.direction || !axis.span) {
    const centre = project(axis.point);
    return centre !== null && Math.hypot(pointer[0] - centre[0], pointer[1] - centre[1]) <= AXIS_REACH;
  }
  const [a, b] = [project(axis.span[0]), project(axis.span[1])];
  return a !== null && b !== null && distanceToSegment(pointer, a, b) <= AXIS_REACH;
}

/** Whether every vertex lies on the line: a straight edge, which is its own axis and offers none. */
export function liesOn(vertices: readonly number[], point: Vec3, direction: Vec3, tolerance = 1e-4): boolean {
  for (let k = 0; k + 2 < vertices.length; k += 3) {
    const offset = [vertices[k]! - point[0], vertices[k + 1]! - point[1], vertices[k + 2]! - point[2]];
    const along = offset[0]! * direction[0] + offset[1]! * direction[1] + offset[2]! * direction[2];
    if (Math.hypot(offset[0]! - along * direction[0], offset[1]! - along * direction[1], offset[2]! - along * direction[2]) > tolerance) return false;
  }
  return true;
}
