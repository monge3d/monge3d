// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Mesh } from "../engine/types";

/** Millimetres kept when two faces are compared: finer than any edit the dialogs make. */
const RESOLUTION = 1e-3;

/** What a face is for comparison: its index count, its box and the middle of its vertices. */
function signature(mesh: Mesh, first: number, count: number): string {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const sum = [0, 0, 0];
  for (let k = first; k < first + count; k++) {
    const vertex = mesh.indices[k]! * 3;
    for (let axis = 0; axis < 3; axis++) {
      const value = mesh.positions[vertex + axis]!;
      lo[axis] = Math.min(lo[axis]!, value);
      hi[axis] = Math.max(hi[axis]!, value);
      sum[axis]! += value;
    }
  }
  const round = (value: number): number => Math.round(value / RESOLUTION) + 0;
  return [count, ...lo.map(round), ...hi.map(round), ...sum.map((value) => round(value / count))].join(",");
}

/** The ids of the faces of `after` that `before` has no identical face for: the faces an edit changed. */
export function changedFaces(before: Mesh, after: Mesh): Set<number> {
  const known = new Set<string>();
  for (let i = 0; i < before.faceRanges.length; i += 3) known.add(signature(before, before.faceRanges[i + 1]!, before.faceRanges[i + 2]!));
  const changed = new Set<number>();
  for (let i = 0; i < after.faceRanges.length; i += 3) {
    if (!known.has(signature(after, after.faceRanges[i + 1]!, after.faceRanges[i + 2]!))) changed.add(after.faceRanges[i]!);
  }
  return changed;
}
