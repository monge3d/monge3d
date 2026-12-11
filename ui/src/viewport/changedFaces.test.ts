// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Mesh } from "../engine/types";
import { changedFaces } from "./changedFaces";

/** Two quads, ids 1 and 2, the second lifted by `lift`. */
function twoQuads(lift: number): Mesh {
  const quad = (z: number, x: number) => [x, 0, z, x + 1, 0, z, x + 1, 1, z, x, 1, z];
  return {
    faceRanges: new Uint32Array([1, 0, 6, 2, 6, 6]),
    edgeRanges: new Uint32Array(0),
    positions: new Float32Array([...quad(0, 0), ...quad(lift, 2)]),
    normals: new Float32Array(24),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
    edgePositions: new Float32Array(0),
    bodyRanges: new Uint32Array([1, 2, 1, 0]),
  };
}

describe("changedFaces", () => {
  it("names only the face that moved", () => {
    expect([...changedFaces(twoQuads(0), twoQuads(3))]).toEqual([2]);
  });

  it("names none when nothing moved", () => {
    expect(changedFaces(twoQuads(1), twoQuads(1)).size).toBe(0);
  });
});
