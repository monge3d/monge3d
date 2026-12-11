// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { SurfaceTexture } from "../engine/types";
import { normalTexels, PATTERNS, surfaceCoordinates } from "./surfaceTextures";

/** A plane square of side 20 at z = 5 as face 1, and a cylinder of radius 10 and height 30 about z as face 2, its seam vertices doubled. */
function part() {
  const positions: number[] = [-10, -10, 5, 10, -10, 5, 10, 10, 5, -10, 10, 5];
  const normals: number[] = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
  const indices: number[] = [0, 1, 2, 0, 2, 3];
  const segments = 32;
  for (let k = 0; k <= segments; k++) {
    const angle = (2 * Math.PI * k) / segments;
    for (const z of [0, 30]) {
      positions.push(10 * Math.cos(angle), 10 * Math.sin(angle), z);
      normals.push(Math.cos(angle), Math.sin(angle), 0);
    }
  }
  for (let k = 0; k < segments; k++) {
    const at = 4 + 2 * k;
    indices.push(at, at + 2, at + 3, at, at + 3, at + 1);
  }
  return { positions, normals, indices, faceRanges: [1, 0, 6, 2, 6, indices.length - 6] };
}

const span = (values: number[]) => Math.max(...values) - Math.min(...values);

describe("surface textures", () => {
  it("maps a plane face in mm from its centre, its tangent in the plane", () => {
    const { positions, normals, indices, faceRanges } = part();
    const made = surfaceCoordinates(positions, normals, indices, faceRanges, (face) => (face === 1 ? "brushed" : undefined))!;
    const corners = [0, 1, 2, 3].map((v) => [made.uv[v * 2]!, made.uv[v * 2 + 1]!]);
    for (const [u, v] of corners) expect(Math.hypot(u!, v!)).toBeCloseTo(Math.SQRT2 * 10, 5);
    expect(Math.hypot(corners[0]![0]! - corners[1]![0]!, corners[0]![1]! - corners[1]![1]!)).toBeCloseTo(20, 5);
    expect(made.tangent[2]).toBeCloseTo(0, 6);
    expect(made.tangent[3]).toBe(1);
    expect(made.uv.slice(8)).toEqual(new Float32Array(made.uv.length - 8));
  });

  it("maps a curved face along its axis and around it in mm, the marks of a concentric texture along the axis only", () => {
    const { positions, normals, indices, faceRanges } = part();
    const vertices = Array.from({ length: 66 }, (_, k) => 4 + k);
    const around = surfaceCoordinates(positions, normals, indices, faceRanges, (face) => (face === 2 ? "knurled" : undefined))!;
    expect(span(vertices.map((v) => around.uv[v * 2]!))).toBeCloseTo(30, 4);
    expect(span(vertices.map((v) => around.uv[v * 2 + 1]!))).toBeCloseTo(2 * Math.PI * 10, 3);
    for (const v of vertices) expect(Math.abs(around.tangent[v * 4 + 2]!)).toBeCloseTo(1, 4);
    const rings = surfaceCoordinates(positions, normals, indices, faceRanges, (face) => (face === 2 ? "turned" : undefined))!;
    expect(span(vertices.map((v) => rings.uv[v * 2]!))).toBeCloseTo(30, 4);
    expect(vertices.every((v) => rings.uv[v * 2 + 1] === 0)).toBe(true);
    expect(surfaceCoordinates(positions, normals, indices, faceRanges, () => undefined)).toBeNull();
  });

  it("makes every pattern meet itself across the edges of its tile", () => {
    for (const [name, pattern] of Object.entries(PATTERNS)) {
      for (const at of [3.5, 100.25, 300.75]) {
        expect(pattern.height(0, at), name).toBeCloseTo(pattern.height(pattern.size, at), 5);
        expect(pattern.height(at, 0), name).toBeCloseTo(pattern.height(at, pattern.size), 5);
      }
    }
  });

  it("tilts the normals by the slope of the marks in mm: a knurl 0.25 deep on a 1 mm pitch", () => {
    const knurl = PATTERNS["knurled" satisfies SurfaceTexture];
    const texels = normalTexels(knurl);
    const k = (10 * knurl.size + 40) * 4;
    expect(texels[k + 2]).toBeCloseTo((0.5 + 0.5 / Math.sqrt(1.5)) * 255, -0.5);
    expect(texels[k]).toBeLessThan(128);
    expect(texels[k + 1]).toBeGreaterThan(128);
  });
});
