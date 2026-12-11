// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Matrix4, Quaternion, Vector3 } from "three";

import type { ComponentFreedom, Vec3 } from "../engine/types";
import { FULL_SPEED, type SpaceMotion } from "../viewport/spacemouse";

/** The cap at rest this long, in milliseconds, ends a move: the next deflection starts another step of undo. */
export const MOVE_PAUSE_MS = 300;

/** A step of a component, in the coordinates of the assembly. */
export interface SpaceStep {
  translation: Vec3;
  /** A rotation vector, in radians. */
  rotation: Vec3;
}

/**
 * The camera motion of the cap read as a motion of the component: right, up and towards the viewer
 * as the view shows them, so the component goes where the model would have gone on screen. Lengths
 * are in half-heights of the view, so the speed follows the zoom.
 */
export function viewStep(motion: SpaceMotion, view: { orientation: Quaternion; half: number }): SpaceStep {
  const closer = (-Math.log(motion.zoom) / FULL_SPEED.zoom) * FULL_SPEED.pan;
  const translation = new Vector3(motion.pan[0], motion.pan[1], closer).multiplyScalar(view.half).applyQuaternion(view.orientation);
  const rotation = new Vector3(...motion.rotation).applyQuaternion(view.orientation);
  return { translation: translation.toArray() as Vec3, rotation: rotation.toArray() as Vec3 };
}

/** Gram-Schmidt: an orthonormal basis of the space the vectors span. */
function basis(vectors: readonly Vec3[]): Vector3[] {
  const kept: Vector3[] = [];
  for (const each of vectors) {
    const v = new Vector3(...each);
    for (const k of kept) v.addScaledVector(k, -v.dot(k));
    if (v.length() > 1e-9) kept.push(v.normalize());
  }
  return kept;
}

const projected = (v: Vec3, onto: Vector3[]): Vec3 => {
  const w = new Vector3(...v);
  return onto.reduce((sum, k) => sum.addScaledVector(k, w.dot(k)), new Vector3()).toArray() as Vec3;
};

/**
 * What the constraints leave of a step: its translation and rotation projected on the freedoms, and
 * the point to turn about, on the first free axis, since a turn about another point would also
 * translate the component in a direction it may not take.
 */
export function freeStep(step: SpaceStep, freedom: ComponentFreedom): { step: SpaceStep; pivot: Vec3 | null } {
  return {
    step: { translation: projected(step.translation, basis(freedom.translations)), rotation: projected(step.rotation, basis(freedom.rotations.map(({ axis }) => axis))) },
    pivot: freedom.rotations[0]?.point ?? null,
  };
}

/** The rigid motion of a step turning about `pivot`, as a column-major matrix of the assembly. */
export function stepMatrix(step: SpaceStep, pivot: Vec3): Matrix4 {
  const axis = new Vector3(...step.rotation);
  const angle = axis.length();
  const turn = angle > 0 ? new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(axis.normalize(), angle)) : new Matrix4();
  const [x, y, z] = pivot;
  return new Matrix4()
    .makeTranslation(x + step.translation[0], y + step.translation[1], z + step.translation[2])
    .multiply(turn)
    .multiply(new Matrix4().makeTranslation(-x, -y, -z));
}

/** `motion` applied to a placement, both column-major. */
export const movedBy = (motion: readonly number[], matrix: readonly number[]): number[] => new Matrix4().fromArray(motion).multiply(new Matrix4().fromArray(matrix)).toArray();

export const movedPoint = (motion: readonly number[], point: Vec3): Vec3 => new Vector3(...point).applyMatrix4(new Matrix4().fromArray(motion)).toArray() as Vec3;

/**
 * The steps of one move, composed until the cap rests for `MOVE_PAUSE_MS`; `take` hands the whole
 * move over once, for a single request and so a single step of undo.
 */
export class MoveGesture {
  private motion: Matrix4 | null = null;
  private last = -Infinity;

  /** Whether a move is under way: it starts at the first step after a pause. */
  get moving(): boolean {
    return this.motion !== null;
  }

  add(step: Matrix4, now: number): void {
    this.motion = step.clone().multiply(this.motion ?? new Matrix4());
    this.last = now;
  }

  /** The motion so far, applied before the components' own placements. */
  get current(): number[] | null {
    return this.motion?.toArray() ?? null;
  }

  due(now: number): boolean {
    return this.motion !== null && now - this.last >= MOVE_PAUSE_MS;
  }

  take(): number[] | null {
    const motion = this.motion;
    this.motion = null;
    return motion && !motion.equals(new Matrix4()) ? motion.toArray() : null;
  }
}
