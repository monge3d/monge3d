// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Mesh } from "../engine/types";

/** The faces the engine could not triangulate: listed in `faceRanges` with no index. */
export function undrawnFaces(mesh: Mesh): number {
  let count = 0;
  for (let k = 2; k < mesh.faceRanges.length; k += 3) if (mesh.faceRanges[k] === 0) count++;
  return count;
}

/** The status line for the meshes of a view, null when every face is drawn. */
export function undrawnStatus(meshes: readonly (Mesh | null | undefined)[]): string | null {
  const counts = meshes.map((mesh) => (mesh ? undrawnFaces(mesh) : 0)).filter((count) => count > 0);
  const faces = counts.reduce((sum, count) => sum + count, 0);
  if (faces === 0) return null;
  if (faces === 1) return "A face could not be triangulated: it is not drawn";
  if (counts.length === 1) return `${faces} faces could not be triangulated: they are not drawn`;
  return `${faces} faces of ${counts.length} parts could not be triangulated: they are not drawn`;
}
