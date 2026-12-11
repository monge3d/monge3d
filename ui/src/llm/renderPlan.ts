// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// What `render_view` draws, apart from the drawing: the camera of each standard view, the entities to
// highlight, and the labels read back from a buffer of the face seen at each pixel.
import type { EntityNames, Mesh, Vec3 } from "../engine/types";
import { VIEW_ORIENTATIONS } from "../viewport/views";
import type { RenderView } from "./tools";

export const RENDER_SIZE = { width: 768, height: 576 } as const;
export const LABEL_CAP = 40;
/** Pixels of a face that must be seen for it to be labelled. */
export const LABEL_MIN_PIXELS = 60;
/** The box a label takes, for keeping labels apart: pixels per character, padding and height. */
export const LABEL_BOX = { perChar: 7, padding: 8, height: 15 } as const;
const MARGIN = 1.08;

export interface ViewCamera {
  right: Vec3;
  up: Vec3;
  /** From the part towards the eye. */
  towards: Vec3;
  /** The point at the middle of the image. */
  centre: Vec3;
  halfWidth: number;
  halfHeight: number;
  /** Half the depth of the part along `towards`, at least 1. */
  halfDepth: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

/** The screen axes of a view; iso is the isometric view of the Orient View list. */
export function viewAxes(view: RenderView): { right: Vec3; up: Vec3; towards: Vec3 } {
  const given = VIEW_ORIENTATIONS[view === "iso" ? "isometric" : view];
  const right = unit(given.right);
  const towards = unit(cross(right, given.up));
  return { right, up: cross(towards, right), towards };
}

/** An orthographic camera along the view that frames every point given, in the shape `aspect` (width over height). */
export function fitCamera(positions: ArrayLike<number>, view: RenderView, aspect: number): ViewCamera {
  const { right, up, towards } = viewAxes(view);
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const p: Vec3 = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
    const along = [dot(p, right), dot(p, up), dot(p, towards)];
    for (let k = 0; k < 3; k++) [low[k], high[k]] = [Math.min(low[k]!, along[k]!), Math.max(high[k]!, along[k]!)];
  }
  if (!Number.isFinite(low[0])) [low[0], low[1], low[2], high[0], high[1], high[2]] = [-1, -1, -1, 1, 1, 1];
  const mid = [0, 1, 2].map((k) => (low[k]! + high[k]!) / 2);
  const centre: Vec3 = [0, 1, 2].map((k) => mid[0]! * right[k]! + mid[1]! * up[k]! + mid[2]! * towards[k]!) as Vec3;
  let halfWidth = Math.max((high[0]! - low[0]!) / 2, 1e-6) * MARGIN;
  let halfHeight = Math.max((high[1]! - low[1]!) / 2, 1e-6) * MARGIN;
  if (halfWidth / halfHeight < aspect) halfWidth = halfHeight * aspect;
  else halfHeight = halfWidth / aspect;
  return { right, up, towards, centre, halfWidth, halfHeight, halfDepth: Math.max((high[2]! - low[2]!) / 2, 1) };
}

/** Where a point falls in an image of `width` by `height` pixels, row 0 at the top. */
export function projectPoint(camera: ViewCamera, point: Vec3, width: number, height: number): [number, number] {
  const offset: Vec3 = [point[0] - camera.centre[0], point[1] - camera.centre[1], point[2] - camera.centre[2]];
  return [((dot(offset, camera.right) / camera.halfWidth + 1) / 2) * width, ((1 - dot(offset, camera.up) / camera.halfHeight) / 2) * height];
}

/** The face and edge ids named, and the names that are neither. */
export function highlightIds(names: EntityNames, highlight: readonly string[]): { faces: Set<number>; edges: Set<number>; unknown: string[] } {
  const faces = new Set<number>();
  const edges = new Set<number>();
  const unknown: string[] = [];
  for (const name of highlight) {
    const face = names.faces.indexOf(name);
    const edge = face < 0 ? names.edges.indexOf(name) : -1;
    if (face >= 0) faces.add(face + 1);
    else if (edge >= 0) edges.add(edge + 1);
    else unknown.push(name);
  }
  return { faces, edges, unknown };
}

/** The face id of each vertex of the mesh, 0 for a vertex no face range covers. */
export function vertexFaceIds(mesh: Pick<Mesh, "faceRanges" | "indices" | "positions">): Float32Array {
  const ids = new Float32Array(mesh.positions.length / 3);
  for (let i = 0; i + 2 < mesh.faceRanges.length; i += 3) {
    const [id, first, count] = [mesh.faceRanges[i]!, mesh.faceRanges[i + 1]!, mesh.faceRanges[i + 2]!];
    for (let k = first; k < first + count; k++) ids[mesh.indices[k]!] = id;
  }
  return ids;
}

/** Segment pairs of the edge polylines, split into those of the highlighted edges and the others. */
export function edgeSegments(mesh: Pick<Mesh, "edgeRanges" | "edgePositions">, highlighted: ReadonlySet<number>): { plain: number[]; marked: number[] } {
  const plain: number[] = [];
  const marked: number[] = [];
  for (let i = 0; i + 2 < mesh.edgeRanges.length; i += 3) {
    const [id, first, count] = [mesh.edgeRanges[i]!, mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!];
    const out = highlighted.has(id) ? marked : plain;
    for (let k = first; k + 1 < first + count; k++) for (const v of [k, k + 1]) out.push(mesh.edgePositions[3 * v]!, mesh.edgePositions[3 * v + 1]!, mesh.edgePositions[3 * v + 2]!);
  }
  return { plain, marked };
}

export interface ViewLabel {
  /** Written on the image. */
  tag: string;
  /** The persistent name of the face. */
  name: string;
  x: number;
  y: number;
}

/**
 * The labels of the faces seen, from the face id at each pixel (row 0 at the top, 0 for none): the faces
 * seen the most first, up to `cap`, each at its pixel nearest the middle of what is seen of it, a label
 * that would overlap one placed left out. Faces without a persistent name are not labelled.
 */
export function chooseLabels(ids: Uint32Array, width: number, height: number, names: readonly string[], cap = LABEL_CAP, prefix = "F"): ViewLabel[] {
  const seen = new Map<number, { count: number; x: number; y: number; best: number; bx: number; by: number }>();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const id = ids[y * width + x]!;
      if (id === 0) continue;
      const face = seen.get(id) ?? { count: 0, x: 0, y: 0, best: Infinity, bx: 0, by: 0 };
      face.count++;
      face.x += x;
      face.y += y;
      seen.set(id, face);
    }
  for (const face of seen.values()) [face.x, face.y] = [face.x / face.count, face.y / face.count];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const face = seen.get(ids[y * width + x]!);
      if (!face) continue;
      const distance = (x - face.x) ** 2 + (y - face.y) ** 2;
      if (distance < face.best) [face.best, face.bx, face.by] = [distance, x, y];
    }
  const order = [...seen].filter(([id, face]) => face.count >= LABEL_MIN_PIXELS && names[id - 1]).sort((a, b) => b[1].count - a[1].count || a[0] - b[0]);
  const placed: ViewLabel[] = [];
  const boxes: { left: number; right: number; top: number; bottom: number }[] = [];
  for (const [id, face] of order) {
    if (placed.length >= cap) break;
    const tag = `${prefix}${placed.length + 1}`;
    const half = (tag.length * LABEL_BOX.perChar + LABEL_BOX.padding) / 2;
    const box = { left: face.bx - half, right: face.bx + half, top: face.by - LABEL_BOX.height / 2, bottom: face.by + LABEL_BOX.height / 2 };
    if (boxes.some((other) => box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom)) continue;
    boxes.push(box);
    placed.push({ tag, name: names[id - 1]!, x: face.bx, y: face.by });
  }
  return placed;
}

/** The text that pairs the tags written on the image with the persistent names of their faces. */
export const legendText = (labels: readonly ViewLabel[]): string => (labels.length === 0 ? "no face labelled" : labels.map((each) => `${each.tag} ${each.name}`).join("\n"));

/** One occurrence of a part to draw: its mesh, where it stands, the bodies it shows (all when absent), its tag and colours. */
export interface PlacedOccurrence {
  mesh: Mesh;
  /** Sixteen numbers, column by column. */
  matrix: readonly number[];
  bodies?: readonly number[];
  /** Written for every vertex in `ids`, for the labels; above 0. */
  id: number;
  /** The colour of each body of the part, in the order of its `bodyRanges`; `colour` for a body without one. */
  bodyColours?: readonly (Vec3 | undefined)[];
  colour: Vec3;
  highlighted?: boolean;
}

/** The occurrences in one mesh in the frame of the assembly: a colour and an id for each vertex, the edge segments split as `edgeSegments` splits them. */
export function placedMeshes(occurrences: readonly PlacedOccurrence[]): { positions: Float32Array; normals: Float32Array; indices: Uint32Array; colours: Float32Array; ids: Float32Array; plain: number[]; marked: number[] } {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const colours: number[] = [];
  const ids: number[] = [];
  const plain: number[] = [];
  const marked: number[] = [];
  for (const each of occurrences) {
    const { mesh } = each;
    const m = each.matrix;
    const point = (x: number, y: number, z: number): Vec3 => [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
    const turn = (x: number, y: number, z: number): Vec3 => [m[0]! * x + m[4]! * y + m[8]! * z, m[1]! * x + m[5]! * y + m[9]! * z, m[2]! * x + m[6]! * y + m[10]! * z];
    const bodyRanges: { faces: [number, number]; edges: [number, number] }[] = [];
    for (let b = 0; b + 3 < mesh.bodyRanges.length; b += 4) bodyRanges.push({ faces: [mesh.bodyRanges[b]!, mesh.bodyRanges[b + 1]!], edges: [mesh.bodyRanges[b + 2]!, mesh.bodyRanges[b + 3]!] });
    const shown = each.bodies ? new Set(each.bodies) : null;
    const bodyOf = (id: number, kind: "faces" | "edges") => bodyRanges.findIndex((range) => id >= range[kind][0] && id < range[kind][0] + range[kind][1]);
    const base = positions.length / 3;
    for (let v = 0; v < mesh.positions.length / 3; v++) {
      positions.push(...point(mesh.positions[3 * v]!, mesh.positions[3 * v + 1]!, mesh.positions[3 * v + 2]!));
      normals.push(...turn(mesh.normals[3 * v]!, mesh.normals[3 * v + 1]!, mesh.normals[3 * v + 2]!));
      colours.push(...each.colour);
      ids.push(each.id);
    }
    for (let i = 0; i + 2 < mesh.faceRanges.length; i += 3) {
      const [face, first, count] = [mesh.faceRanges[i]!, mesh.faceRanges[i + 1]!, mesh.faceRanges[i + 2]!];
      const body = bodyOf(face, "faces");
      if (shown && !shown.has(body)) continue;
      const colour = each.bodyColours?.[body] ?? each.colour;
      for (let k = first; k < first + count; k++) {
        const vertex = mesh.indices[k]!;
        indices.push(base + vertex);
        for (let c = 0; c < 3; c++) colours[3 * (base + vertex) + c] = colour[c]!;
      }
    }
    for (let i = 0; i + 2 < mesh.edgeRanges.length; i += 3) {
      const [edge, first, count] = [mesh.edgeRanges[i]!, mesh.edgeRanges[i + 1]!, mesh.edgeRanges[i + 2]!];
      if (shown && !shown.has(bodyOf(edge, "edges"))) continue;
      const out = each.highlighted ? marked : plain;
      for (let k = first; k + 1 < first + count; k++) for (const v of [k, k + 1]) out.push(...point(mesh.edgePositions[3 * v]!, mesh.edgePositions[3 * v + 1]!, mesh.edgePositions[3 * v + 2]!));
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices), colours: new Float32Array(colours), ids: new Float32Array(ids), plain, marked };
}
