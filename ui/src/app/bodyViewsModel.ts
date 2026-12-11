// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Mesh } from "../engine/types";

/** One body of a side of a contact region, as its part meshes it, placed by `matrix` (column-major) when given. */
export interface BodyViewPiece {
  mesh: Mesh;
  /** The body's index in `mesh.bodyRanges`, null for every body of the mesh. */
  body: number | null;
  /** Face ids of the mesh drawn in the side's colour. */
  sides: ReadonlySet<number>;
  matrix?: readonly number[];
}

/** What a body view draws: the bodies alone, the side's faces as a subset of the triangles, the edges as segments. */
export interface BodyViewGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  sides: Uint32Array;
  edges: Float32Array;
}

function place(matrix: readonly number[] | undefined, x: number, y: number, z: number, w: number): [number, number, number] {
  if (!matrix) return [x, y, z];
  return [0, 1, 2].map((r) => matrix[r]! * x + matrix[4 + r]! * y + matrix[8 + r]! * z + w * matrix[12 + r]!) as [number, number, number];
}

/** The bodies of `pieces` in one geometry, keeping only the vertices their faces use. */
export function bodyViewGeometry(pieces: readonly BodyViewPiece[]): BodyViewGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const sides: number[] = [];
  const edges: number[] = [];
  for (const { mesh, body, sides: wanted, matrix } of pieces) {
    const range = body === null ? null : [0, 1, 2, 3].map((k) => mesh.bodyRanges[4 * body + k]!);
    const facesIn = (face: number) => !range || (face >= range[0]! && face < range[0]! + range[1]!);
    const edgesIn = (edge: number) => !range || (edge >= range[2]! && edge < range[2]! + range[3]!);
    const renumbered = new Map<number, number>();
    const vertex = (old: number): number => {
      let found = renumbered.get(old);
      if (found === undefined) {
        renumbered.set(old, (found = positions.length / 3));
        positions.push(...place(matrix, mesh.positions[3 * old]!, mesh.positions[3 * old + 1]!, mesh.positions[3 * old + 2]!, 1));
        const n = place(matrix, mesh.normals[3 * old] ?? 0, mesh.normals[3 * old + 1] ?? 0, mesh.normals[3 * old + 2] ?? 1, 0);
        const length = Math.hypot(...n) || 1;
        normals.push(n[0] / length, n[1] / length, n[2] / length);
      }
      return found;
    };
    for (let r = 0; r + 2 < mesh.faceRanges.length; r += 3) {
      const face = mesh.faceRanges[r]!;
      if (!facesIn(face)) continue;
      const [first, count] = [mesh.faceRanges[r + 1]!, mesh.faceRanges[r + 2]!];
      const into = wanted.has(face) ? sides : null;
      for (let k = first; k < first + count; k++) {
        const index = vertex(mesh.indices[k]!);
        indices.push(index);
        into?.push(index);
      }
    }
    for (let r = 0; r + 2 < mesh.edgeRanges.length; r += 3) {
      if (!edgesIn(mesh.edgeRanges[r]!)) continue;
      const [first, count] = [mesh.edgeRanges[r + 1]!, mesh.edgeRanges[r + 2]!];
      const at = (k: number) => place(matrix, mesh.edgePositions[3 * k]!, mesh.edgePositions[3 * k + 1]!, mesh.edgePositions[3 * k + 2]!, 1);
      for (let k = first; k + 1 < first + count; k++) edges.push(...at(k), ...at(k + 1));
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices), sides: new Uint32Array(sides), edges: new Float32Array(edges) };
}

/** The sphere a body view frames: the middle of the box round `positions` and half its diagonal. */
export function bodyViewBounds(positions: Float32Array): { centre: [number, number, number]; radius: number } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k + 2 < positions.length; k += 3) {
    for (let a = 0; a < 3; a++) [lo[a], hi[a]] = [Math.min(lo[a]!, positions[k + a]!), Math.max(hi[a]!, positions[k + a]!)];
  }
  if (lo[0] === Infinity) return { centre: [0, 0, 0], radius: 1 };
  const centre = [0, 1, 2].map((a) => (lo[a]! + hi[a]!) / 2) as [number, number, number];
  return { centre, radius: Math.max(Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2, 1e-6) };
}
