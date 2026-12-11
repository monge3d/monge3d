// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Mesh } from "../engine/types";
import { undrawnFaces, undrawnStatus } from "./undrawnFaces";

const meshOf = (faceRanges: number[]): Mesh => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array(9),
  indices: new Uint32Array([0, 1, 2]),
  faceRanges: Uint32Array.from(faceRanges),
  edgePositions: new Float32Array(),
  edgeRanges: new Uint32Array(),
  bodyRanges: new Uint32Array(),
});

describe("undrawnFaces", () => {
  it("counts the faces listed without triangles", () => {
    expect(undrawnFaces(meshOf([1, 0, 3, 2, 3, 0, 3, 3, 0]))).toBe(2);
    expect(undrawnFaces(meshOf([1, 0, 3]))).toBe(0);
  });

  it("says how many faces and parts are not drawn", () => {
    const whole = meshOf([1, 0, 3]);
    expect(undrawnStatus([whole, null])).toBeNull();
    expect(undrawnStatus([whole, meshOf([1, 0, 3, 2, 3, 0])])).toBe("A face could not be triangulated: it is not drawn");
    expect(undrawnStatus([meshOf([1, 0, 0, 2, 0, 0])])).toBe("2 faces could not be triangulated: they are not drawn");
    expect(undrawnStatus([meshOf([1, 0, 0, 2, 0, 0]), meshOf([1, 0, 0])])).toBe("3 faces of 2 parts could not be triangulated: they are not drawn");
  });
});
