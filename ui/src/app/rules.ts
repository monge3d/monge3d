// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EntityNames, Mesh, SketchEntity, Vec3 } from "../engine/types";

// What a rule of Selection Intent comes to on the part shown, worked out here while a dialog is open:
// the engine resolves a rule only when it replays the feature, and the dialog has to highlight and
// count what a pick takes before that. The engine's resolution, once there is one, replaces this.

/** The two faces an edge separates, read in its name `edge(<a>|<b>)...`. */
export function facesOfEdge(name: string): string {
  let depth = 0;
  for (let k = 4; k < name.length; k++) {
    if (name[k] === "(") depth++;
    if (name[k] === ")" && --depth === 0) return name.slice(5, k);
  }
  return "";
}

/** The two faces of an edge: names can hold `|` inside parentheses, so the split is at depth 0. */
function sides(between: string): [string, string] | null {
  let depth = 0;
  for (let k = 0; k < between.length; k++) {
    if (between[k] === "(") depth++;
    else if (between[k] === ")") depth--;
    else if (between[k] === "|" && depth === 0) return [between.slice(0, k), between.slice(k + 1)];
  }
  return null;
}

interface Topology {
  /** For each edge id: the ids of its two faces, in the same body. */
  faces: Map<number, [number, number]>;
  /** For each face id: its edges. */
  edges: Map<number, number[]>;
}

const topologies = new WeakMap<EntityNames, Topology>();

/** Which faces each edge separates, read in the names; seams and poles are left out, as the engine leaves them. */
export function topology(names: EntityNames): Topology {
  const known = topologies.get(names);
  if (known) return known;
  const result: Topology = { faces: new Map(), edges: new Map() };
  for (const body of names.bodies) {
    const byName = new Map<string, number>();
    for (let id = body.firstFace; id < body.firstFace + body.faceCount; id++) byName.set(names.faces[id - 1] ?? "", id);
    for (let id = body.firstEdge; id < body.firstEdge + body.edgeCount; id++) {
      const pair = sides(facesOfEdge(names.edges[id - 1] ?? ""));
      const [a, b] = pair ? [byName.get(pair[0]), byName.get(pair[1])] : [undefined, undefined];
      if (a === undefined || b === undefined || a === b) continue;
      result.faces.set(id, [a, b]);
      for (const face of [a, b]) result.edges.set(face, [...(result.edges.get(face) ?? []), id]);
    }
  }
  topologies.set(names, result);
  return result;
}

export function bodyRangeOf(names: EntityNames, kind: "face" | "edge", id: number) {
  return names.bodies.find((body) => (kind === "face" ? id >= body.firstFace && id < body.firstFace + body.faceCount : id >= body.firstEdge && id < body.firstEdge + body.edgeCount));
}

/** The polyline of an edge of the mesh. */
function polyline(mesh: Mesh, edge: number): Vec3[] {
  for (let i = 0; i < mesh.edgeRanges.length; i += 3) {
    if (mesh.edgeRanges[i] !== edge) continue;
    const first = mesh.edgeRanges[i + 1]!;
    const count = mesh.edgeRanges[i + 2]!;
    return Array.from({ length: count }, (_, k): Vec3 => [mesh.edgePositions[(first + k) * 3]!, mesh.edgePositions[(first + k) * 3 + 1]!, mesh.edgePositions[(first + k) * 3 + 2]!]);
  }
  return [];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec3): number => Math.sqrt(dot(a, a));
const unit = (a: Vec3): Vec3 => {
  const l = length(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * The direction a polyline leaves its first point in. Through three points, `a/|a|² - b/|b|²` is
 * parallel to the tangent of the circle through them at the first: exact on lines and arcs, where
 * the first chord alone is off by half the angle it spans.
 */
export function startTangent(points: Vec3[]): Vec3 | null {
  if (points.length < 2) return null;
  const a = sub(points[1]!, points[0]!);
  if (points.length === 2) return unit(a);
  const b = sub(points[2]!, points[0]!);
  const [la, lb] = [dot(a, a), dot(b, b)];
  if (la === 0 || lb === 0) return unit(a);
  const t: Vec3 = [a[0] / la - b[0] / lb, a[1] / la - b[1] / lb, a[2] / la - b[2] / lb];
  const tangent = length(t) < 1e-12 ? unit(a) : unit(t);
  return dot(tangent, a) < 0 ? [-tangent[0], -tangent[1], -tangent[2]] : tangent;
}

const SAME_POINT = 1e-4;
const SMOOTH = Math.cos((3 * Math.PI) / 180);

/** The edges that continue an edge of a body without a corner, the edge included: Tangent Curves. */
export function tangentEdges(names: EntityNames, mesh: Mesh, seed: number): number[] {
  const body = bodyRangeOf(names, "edge", seed);
  if (!body) return [seed];
  const ends = new Map<number, { at: Vec3; out: Vec3 }[]>();
  for (let id = body.firstEdge; id < body.firstEdge + body.edgeCount; id++) {
    const line = polyline(mesh, id);
    const [start, end] = [startTangent(line), startTangent([...line].reverse())];
    if (start && end) ends.set(id, [{ at: line[0]!, out: start }, { at: line[line.length - 1]!, out: end }]);
  }
  const chain = new Set([seed]);
  const queue = [seed];
  while (queue.length > 0) {
    const current = ends.get(queue.pop()!) ?? [];
    for (const [other, its] of ends) {
      if (chain.has(other)) continue;
      // Two edges continue one another where an end of each meets and they leave it in opposite directions.
      const joined = current.some((mine) => its.some((theirs) => length(sub(mine.at, theirs.at)) < SAME_POINT && dot(mine.out, theirs.out) < -SMOOTH));
      if (!joined) continue;
      chain.add(other);
      queue.push(other);
    }
  }
  return [...chain];
}

/** The normal of the mesh of a face at its vertex nearest to a point. */
function normalNear(mesh: Mesh, face: number, at: Vec3): Vec3 | null {
  let best: Vec3 | null = null;
  let distance = Infinity;
  for (let i = 0; i < mesh.faceRanges.length; i += 3) {
    if (mesh.faceRanges[i] !== face) continue;
    const [first, count] = [mesh.faceRanges[i + 1]!, mesh.faceRanges[i + 2]!];
    for (let k = first; k < first + count; k++) {
      const v = mesh.indices[k]!;
      const d = Math.hypot(mesh.positions[v * 3]! - at[0], mesh.positions[v * 3 + 1]! - at[1], mesh.positions[v * 3 + 2]! - at[2]);
      if (d < distance) {
        distance = d;
        best = [mesh.normals[v * 3]!, mesh.normals[v * 3 + 1]!, mesh.normals[v * 3 + 2]!];
      }
    }
  }
  return best;
}

/** Whether the two faces of an edge meet without a corner, judged by their normals at its middle. */
function smoothEdge(mesh: Mesh, edge: number, faces: [number, number]): boolean {
  const line = polyline(mesh, edge);
  if (line.length === 0) return false;
  const middle = line[Math.floor(line.length / 2)]!;
  const [a, b] = [normalNear(mesh, faces[0], middle), normalNear(mesh, faces[1], middle)];
  return a !== null && b !== null && dot(unit(a), unit(b)) > SMOOTH;
}

/** The faces reached from a face across edges that `cross` lets through, the face included. */
function spread(names: EntityNames, seed: number, cross: (edge: number, to: number) => boolean): number[] {
  const { faces, edges } = topology(names);
  const reached = new Set([seed]);
  const queue = [seed];
  while (queue.length > 0) {
    const face = queue.pop()!;
    for (const edge of edges.get(face) ?? []) {
      const pair = faces.get(edge)!;
      const other = pair[0] === face ? pair[1] : pair[0];
      if (reached.has(other) || !cross(edge, other)) continue;
      reached.add(other);
      queue.push(other);
    }
  }
  return [...reached];
}

export const tangentFaces = (names: EntityNames, mesh: Mesh, seed: number): number[] => spread(names, seed, (edge) => smoothEdge(mesh, edge, topology(names).faces.get(edge)!));

export function regionFaces(names: EntityNames, seed: number, boundary: number[]): number[] {
  const stop = new Set(boundary);
  return spread(names, seed, (_, to) => !stop.has(to)).filter((face) => !stop.has(face));
}

/** The faces that share an edge with a face, not the face itself. */
export function adjacentFaces(names: EntityNames, face: number): number[] {
  const { faces, edges } = topology(names);
  return [...new Set((edges.get(face) ?? []).map((edge) => faces.get(edge)!).flat())].filter((other) => other !== face);
}

export const edgesOfFace = (names: EntityNames, face: number): number[] => topology(names).edges.get(face) ?? [];

/** The edges that end at a point. */
export function edgesAt(names: EntityNames, mesh: Mesh, at: Vec3, body?: string): number[] {
  const found: number[] = [];
  for (const range of names.bodies) {
    if (body !== undefined && range.name !== body) continue;
    for (let id = range.firstEdge; id < range.firstEdge + range.edgeCount; id++) {
      const line = polyline(mesh, id);
      if (line.length > 0 && (length(sub(line[0]!, at)) < SAME_POINT || length(sub(line[line.length - 1]!, at)) < SAME_POINT)) found.push(id);
    }
  }
  return found;
}

/** The ids of the free points of a sketch, in the order of their ids: what `sketchPoints` takes. */
export function freePoints(entities: SketchEntity[]): number[] {
  const used = new Set(entities.flatMap((entity) => [entity.p1, entity.p2, entity.center, ...(entity.points ?? [])].filter((id): id is number => id !== undefined)));
  return entities.filter((entity) => entity.type === "point" && !entity.construction && !used.has(entity.id)).map((entity) => entity.id).sort((a, b) => a - b);
}

/** Whether a point of a sketch picked under All Points of Sketch stands for them all: only one of them does, any other point is taken alone. */
export function seedsSketchPoints(entities: SketchEntity[], entity: number): boolean {
  return freePoints(entities).includes(entity);
}

/**
 * The ends of curves of a sketch that no other curve continues: where its profile is open. Points
 * made coincident are one point. `curves` limits the profile to some curves; construction curves
 * are never part of it.
 */
export function openEnds(entities: SketchEntity[], constraints: { type: string; refs: number[] }[], curves?: number[]): number[] {
  const parent = new Map<number, number>();
  const root = (id: number): number => {
    let at = id;
    while (parent.has(at) && parent.get(at) !== at) at = parent.get(at)!;
    return at;
  };
  for (const constraint of constraints) {
    if (constraint.type !== "coincident" || constraint.refs.length < 2) continue;
    const isPoint = (id: number) => entities.some((entity) => entity.id === id && entity.type === "point");
    if (!constraint.refs.every(isPoint)) continue;
    const [first, ...rest] = constraint.refs.map(root);
    for (const other of rest) if (other !== first) parent.set(other, first!);
  }
  const ends = new Map<number, number[]>();
  for (const entity of entities) {
    if ((entity.type !== "line" && entity.type !== "arc") || entity.construction || (curves && !curves.includes(entity.id))) continue;
    for (const end of [entity.p1, entity.p2]) if (end !== undefined) ends.set(root(end), [...(ends.get(root(end)) ?? []), end]);
  }
  return [...ends.values()].filter((list) => list.length === 1).map((list) => list[0]!);
}
