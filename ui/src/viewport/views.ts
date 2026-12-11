// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Matrix4, Quaternion, Vector3 } from "three";

import type { Vec3 } from "../engine/types";

export type StandardView = "trimetric" | "isometric" | "top" | "front" | "right" | "back" | "bottom" | "left";

/** Orient View list, in its order. */
export const STANDARD_VIEWS: { view: StandardView; label: string }[] = [
  { view: "trimetric", label: "Trimetric" },
  { view: "isometric", label: "Isometric" },
  { view: "top", label: "Top" },
  { view: "front", label: "Front" },
  { view: "right", label: "Right" },
  { view: "back", label: "Back" },
  { view: "bottom", label: "Bottom" },
  { view: "left", label: "Left" },
];

/**
 * Which absolute directions point to the right and up on screen in each of eight views.
 * The orthographic ones follow the third-angle arrangement; Trimetric is a 30 degree turn about Z
 * followed by a 60 degree tilt, which the reference modeler's help gives as
 * unverified.
 */
export const VIEW_ORIENTATIONS: Record<StandardView, { right: Vec3; up: Vec3 }> = {
  top: { right: [1, 0, 0], up: [0, 1, 0] },
  front: { right: [1, 0, 0], up: [0, 0, 1] },
  right: { right: [0, 1, 0], up: [0, 0, 1] },
  back: { right: [-1, 0, 0], up: [0, 0, 1] },
  left: { right: [0, -1, 0], up: [0, 0, 1] },
  bottom: { right: [1, 0, 0], up: [0, -1, 0] },
  isometric: { right: [Math.SQRT1_2, Math.SQRT1_2, 0], up: [-1 / Math.sqrt(6), 1 / Math.sqrt(6), 2 / Math.sqrt(6)] },
  trimetric: { right: [Math.sqrt(3) / 2, 0.5, 0], up: [-0.25, Math.sqrt(3) / 4, Math.sqrt(3) / 2] },
};

/** The orientation of a camera whose screen axes are the given directions. */
export function orientationOf(axes: { right: Vec3; up: Vec3 }): Quaternion {
  const right = new Vector3(...axes.right).normalize();
  const towards = new Vector3().crossVectors(right, new Vector3(...axes.up)).normalize();
  const up = new Vector3().crossVectors(towards, right);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, up, towards));
}

/** The view along an absolute axis, with absolute axes to the right and up, closest to an orientation. */
export function nearestOrthographic(orientation: Quaternion): Quaternion {
  const axes: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  let best = orientation.clone();
  let closeness = -1;
  for (const right of axes) {
    for (const up of axes) {
      if (Math.abs(right[0] * up[0] + right[1] * up[1] + right[2] * up[2]) > 0.5) continue;
      const candidate = orientationOf({ right, up });
      const dot = Math.abs(candidate.dot(orientation));
      if (dot > closeness) [best, closeness] = [candidate, dot];
    }
  }
  return best;
}

/** The same view after the model has turned a quarter turn counter-clockwise on screen. */
export function quarterTurn(orientation: Quaternion): Quaternion {
  return orientation.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2));
}
