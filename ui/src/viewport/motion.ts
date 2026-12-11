// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";

/** How long components glide from where they were to where a constraint solve put them. */
export const COMPONENT_MOTION_MS = 400;
const STORAGE_KEY = "monge3d.animateComponentMotion";

/** Smoothstep: starts and stops gently. */
export const easeMotion = (t: number): number => {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
};

/** Column-major 4x4 placements; translation is lerped, rotation slerped, so the path is straight and the turn steady. */
export function interpolateMatrix(from: readonly number[], to: readonly number[], t: number): number[] {
  const [position, rotation, scale] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  const [position1, rotation1, scale1] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  new THREE.Matrix4().fromArray(from as number[]).decompose(position, rotation, scale);
  new THREE.Matrix4().fromArray(to as number[]).decompose(position1, rotation1, scale1);
  position.lerp(position1, t);
  rotation.slerp(rotation1, t);
  scale.lerp(scale1, t);
  return new THREE.Matrix4().compose(position, rotation, scale).toArray();
}

/**
 * Where an object carried by another is drawn when its carrier is drawn at `carrierFrame`: kept where
 * it is relative to the carrier, so that at `carrierTo` it is at `to`.
 */
export function carriedMatrix(carrierFrame: readonly number[], carrierTo: readonly number[], to: readonly number[]): number[] {
  const relative = new THREE.Matrix4().fromArray(carrierTo as number[]).invert().multiply(new THREE.Matrix4().fromArray(to as number[]));
  return new THREE.Matrix4().fromArray(carrierFrame as number[]).multiply(relative).toArray();
}

export const sameMatrix = (a: readonly number[], b: readonly number[], tolerance = 1e-6): boolean => a.every((value, i) => Math.abs(value - b[i]!) <= tolerance);

/** The Animate Component Motion option, kept per browser; on unless switched off. */
export function animateMotionSetting(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setAnimateMotionSetting(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Storage can be blocked; the choice then lasts as long as the dialog's own state.
  }
}

export function motionAllowed(): boolean {
  if (!animateMotionSetting()) return false;
  try {
    return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return true;
  }
}
