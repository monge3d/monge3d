// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Mesh } from "../engine/types";
import { bodyViewBounds, bodyViewGeometry } from "./bodyViewsModel";
import { bodyViewRects } from "../viewport/bodyViews";

// Two bodies of one triangle each (faces 1 and 2), then a third face of the second body; one edge per body.
const mesh: Mesh = {
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 0, 0, 6, 0, 0, 5, 1, 0, 5, 0, 1]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2, 3, 4, 5, 3, 4, 6]),
  faceRanges: new Uint32Array([1, 0, 3, 2, 3, 3, 3, 6, 3]),
  edgePositions: new Float32Array([0, 0, 0, 1, 0, 0, 5, 0, 0, 6, 0, 0, 7, 0, 0]),
  edgeRanges: new Uint32Array([1, 0, 2, 2, 2, 3]),
  bodyRanges: new Uint32Array([1, 1, 1, 1, 2, 2, 2, 1]),
};

describe("bodyViewGeometry", () => {
  it("keeps one body alone, renumbered, with its side's faces", () => {
    const view = bodyViewGeometry([{ mesh, body: 1, sides: new Set([3, 1]) }]);
    expect(view.indices.length).toBe(6);
    expect(view.positions.length / 3).toBe(4);
    expect(view.sides.length).toBe(3);
    expect(Array.from(view.sides.map((k) => view.positions[3 * k + 2]!))).toEqual([0, 0, 1]);
    expect(view.edges.length).toBe(12);
  });

  it("places a component's body by its matrix, normals turned without the translation", () => {
    // A quarter turn about Z, then 10 along X.
    const matrix = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1];
    const view = bodyViewGeometry([{ mesh, body: 0, sides: new Set([1]), matrix }]);
    expect(Array.from(view.positions.slice(3, 6))).toEqual([10, 1, 0]);
    expect(Array.from(view.normals.slice(0, 3))).toEqual([0, 0, 1]);
    expect(view.sides.length).toBe(3);
  });

  it("takes every body when none is named", () => {
    const view = bodyViewGeometry([{ mesh, body: null, sides: new Set() }]);
    expect(view.indices.length).toBe(9);
    expect(view.sides.length).toBe(0);
  });
});

describe("bodyViewBounds", () => {
  it("frames the box round the positions", () => {
    expect(bodyViewBounds(new Float32Array([0, 0, 0, 2, 2, 1]))).toEqual({ centre: [1, 1, 0.5], radius: 1.5 });
  });
});

describe("bodyViewRects", () => {
  it("stacks the windows down the right side, inside the host", () => {
    const [first, second] = bodyViewRects(2, 1000, 600);
    expect(first!.x + first!.w).toBe(992);
    expect(second!.y).toBeGreaterThan(first!.y + first!.h);
    expect(second!.y + second!.h).toBeLessThanOrEqual(600);
  });
});
