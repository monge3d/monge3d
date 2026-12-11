// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";

import type { StandardView } from "./views";
import type { SavedView, ViewMove } from "./ViewportScene";

/** Synchronize Views ties either the orthogonal views of a layout or the others. */
export type SyncGroup = "orthogonal" | "pictorial";

const ORTHOGONAL = new Set<StandardView>(["top", "bottom", "front", "back", "left", "right"]);

/** The group of a view, by the standard view of its cell rather than its current orientation (decision 128). */
export const syncGroup = (view: StandardView | undefined): SyncGroup => (view !== undefined && ORTHOGONAL.has(view) ? "orthogonal" : "pictorial");

/** The views a synchronized move of view `index` carries along: the others of its group. */
export function synchronizedWith(views: readonly StandardView[], index: number): number[] {
  const group = syncGroup(views[index]);
  return views.flatMap((view, at) => (at !== index && syncGroup(view) === group ? [at] : []));
}

/**
 * Where `target` goes when another view of its group made `move`. A turn is the same rotation in
 * the model, about the target's own centre, unless `rotate` is false (Lock Rotations). A pan or zoom
 * keeps the zoom ratio; `inModel` moves the target about the same model point, so that orthogonal
 * views stay aligned along the axes they share, otherwise by the same share of its own screen.
 */
export function followed(move: ViewMove, target: SavedView, rotate = true, inModel = false): SavedView {
  const { before, after } = move;
  const ratio = after.half / before.half;
  const result: SavedView = { orientation: target.orientation.clone(), centre: target.centre.clone(), half: target.half * ratio };
  if (move.turned) {
    if (rotate) result.orientation.premultiply(after.orientation.clone().multiply(before.orientation.clone().invert())).normalize();
    return result;
  }
  if (inModel) {
    // The source's move is centre' = p + (centre - p) * ratio about a point p of its view plane; p is
    // taken at the target's depth along the source's sight, which the source does not see.
    const sight = new THREE.Vector3(0, 0, -1).applyQuaternion(before.orientation);
    const apart = before.centre.clone().sub(target.centre);
    apart.addScaledVector(sight, -apart.dot(sight));
    const shift = after.centre.clone().sub(before.centre).addScaledVector(apart, 1 - ratio);
    const own = new THREE.Vector3(0, 0, -1).applyQuaternion(target.orientation);
    result.centre.add(shift.addScaledVector(own, -shift.dot(own)));
    return result;
  }
  const onScreen = after.centre.clone().sub(before.centre).applyQuaternion(before.orientation.clone().invert());
  result.centre.add(onScreen.multiplyScalar(target.half / before.half).applyQuaternion(target.orientation));
  return result;
}
