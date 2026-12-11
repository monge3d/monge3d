// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { motionKey } from "./ViewportScene";
import { carriedMatrix, easeMotion, interpolateMatrix, sameMatrix } from "./motion";

const place = (x: number, y: number, z: number, turn: number) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), turn), new THREE.Vector3(1, 1, 1)).toArray();

describe("component motion", () => {
  it("eases from 0 to 1, gently at both ends", () => {
    expect(easeMotion(0)).toBe(0);
    expect(easeMotion(1)).toBe(1);
    expect(easeMotion(0.5)).toBeCloseTo(0.5);
    expect(easeMotion(0.1)).toBeLessThan(0.1);
    expect(easeMotion(-1)).toBe(0);
    expect(easeMotion(2)).toBe(1);
  });

  it("returns the ends at 0 and 1", () => {
    const [a, b] = [place(0, 0, 0, 0), place(10, 4, -2, Math.PI / 2)];
    expect(sameMatrix(interpolateMatrix(a, b, 0), a)).toBe(true);
    expect(sameMatrix(interpolateMatrix(a, b, 1), b)).toBe(true);
  });

  it("moves in a straight line and turns at a steady rate", () => {
    const [a, b] = [place(0, 0, 0, 0), place(10, 4, -2, Math.PI / 2)];
    const [position, rotation] = [new THREE.Vector3(), new THREE.Quaternion()];
    new THREE.Matrix4().fromArray(interpolateMatrix(a, b, 0.5)).decompose(position, rotation, new THREE.Vector3());
    expect(position.x).toBeCloseTo(5, 6);
    expect(position.y).toBeCloseTo(2, 6);
    expect(position.z).toBeCloseTo(-1, 6);
    expect(rotation.angleTo(new THREE.Quaternion())).toBeCloseTo(Math.PI / 4, 6);
  });

  it("takes the short way round for a turn past a half circle", () => {
    const rotation = new THREE.Quaternion();
    new THREE.Matrix4().fromArray(interpolateMatrix(place(0, 0, 0, 0.1), place(0, 0, 0, 2 * Math.PI - 0.1), 0.5)).decompose(new THREE.Vector3(), rotation, new THREE.Vector3());
    expect(rotation.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
  });

  describe("an object carried by a component", () => {
    const [from, to] = [place(0, 0, 0, 0), place(10, 0, 0, Math.PI / 2)];
    // Drawn 5 above where the component is moved to, and 3 along its own X.
    const carried = new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().fromArray(to), new THREE.Matrix4().makeTranslation(3, 0, 5)).toArray();
    const pointAt = (matrix: number[]) => new THREE.Vector3(1, 2, 0).applyMatrix4(new THREE.Matrix4().fromArray(matrix));

    it("ends where it is drawn and starts where the component starts it", () => {
      expect(sameMatrix(carriedMatrix(to, to, carried), carried)).toBe(true);
      expect(sameMatrix(carriedMatrix(from, to, carried), new THREE.Matrix4().makeTranslation(3, 0, 5).toArray())).toBe(true);
    });

    it("keeps its place on the component at every frame", () => {
      for (const t of [0.25, 0.5, 0.8]) {
        const frame = interpolateMatrix(from, to, t);
        const onComponent = pointAt(frame).add(new THREE.Vector3(3, 0, 5).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (t * Math.PI) / 2)));
        expect(pointAt(carriedMatrix(frame, to, carried)).distanceTo(onComponent)).toBeLessThan(1e-9);
      }
    });

    it("follows the turn of the component, not a straight line of its own", () => {
      const half = carriedMatrix(interpolateMatrix(from, to, 0.5), to, carried);
      const straight = interpolateMatrix(carriedMatrix(from, to, carried), carried, 0.5);
      expect(pointAt(half).distanceTo(pointAt(straight))).toBeGreaterThan(0.5);
    });
  });
});

describe("motionKey", () => {
  it("tells apart the promoted bodies of a document that share its bases", () => {
    const base = { doc: 1, faceBase: 0, edgeBase: 0 };
    expect(motionKey({ ...base, body: 2 })).not.toBe(motionKey({ ...base, body: 3 }));
    expect(motionKey({ ...base, body: 2 })).not.toBe(motionKey(base));
  });
});
