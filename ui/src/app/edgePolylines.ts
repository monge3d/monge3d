// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vec3 } from "../engine/types";
import { circleOf, type Circle3 } from "./snapPoints";

/** The edge polylines of a display mesh: ranges of (edge id, first point, point count) over its points. */
export interface EdgeMesh {
  edgeRanges: ArrayLike<number>;
  edgePositions: ArrayLike<number>;
}

export interface EdgePolyline {
  points: readonly Vec3[];
  circle: Circle3 | null;
}

/**
 * Keyed by the mesh object: a new tessellation is a new mesh, so nothing outlives the geometry it was
 * read from, and the cursor's moves read an edge in constant time instead of scanning every range.
 */
const ranges = new WeakMap<EdgeMesh, Map<number, number>>();
const polylines = new WeakMap<EdgeMesh, Map<number, EdgePolyline | null>>();

function rangeOf(mesh: EdgeMesh, id: number): number | undefined {
  let index = ranges.get(mesh);
  if (!index) {
    index = new Map();
    for (let i = 0; i < mesh.edgeRanges.length; i += 3) if (!index.has(mesh.edgeRanges[i]!)) index.set(mesh.edgeRanges[i]!, i);
    ranges.set(mesh, index);
  }
  return index.get(id);
}

/** The polyline of an edge of a mesh, in the mesh's coordinates, with its circle when it lies on one; null for an edge it does not hold. */
export function edgePolyline(mesh: EdgeMesh, id: number): EdgePolyline | null {
  let known = polylines.get(mesh);
  if (!known) polylines.set(mesh, (known = new Map()));
  if (known.has(id)) return known.get(id)!;
  const at = rangeOf(mesh, id);
  let found: EdgePolyline | null = null;
  if (at !== undefined) {
    const [first, count] = [mesh.edgeRanges[at + 1]!, mesh.edgeRanges[at + 2]!];
    const p = mesh.edgePositions;
    const points = Array.from({ length: count }, (_, k): Vec3 => [p[(first + k) * 3]!, p[(first + k) * 3 + 1]!, p[(first + k) * 3 + 2]!]);
    found = { points, circle: circleOf(points) };
  }
  known.set(id, found);
  return found;
}

/** A polyline moved by a rigid matrix, column by column; its circle moves with it. */
export function placedPolyline(polyline: EdgePolyline, m: readonly number[]): EdgePolyline {
  const point = ([x, y, z]: Vec3): Vec3 => [0, 1, 2].map((a) => m[a]! * x + m[4 + a]! * y + m[8 + a]! * z + m[12 + a]!) as Vec3;
  const turn = ([x, y, z]: Vec3): Vec3 => [0, 1, 2].map((a) => m[a]! * x + m[4 + a]! * y + m[8 + a]! * z) as Vec3;
  const { circle } = polyline;
  return { points: polyline.points.map(point), circle: circle && { centre: point(circle.centre), normal: turn(circle.normal), radius: circle.radius } };
}
