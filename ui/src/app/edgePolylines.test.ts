// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Vec3 } from "../engine/types";
import { edgePolyline, placedPolyline, type EdgeMesh } from "./edgePolylines";

/** Three sides of a quadrilateral off any circle as edge 1, a circle of radius 5 about (20, 0, 0) in 32 chords as edge 2. */
function sample(): EdgeMesh {
  const open: Vec3[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [3, 10, 0]];
  const circle = Array.from({ length: 33 }, (_, k): Vec3 => [20 + 5 * Math.cos((k * Math.PI) / 16), 5 * Math.sin((k * Math.PI) / 16), 0]);
  return { edgeRanges: new Uint32Array([1, 0, 4, 2, 4, 33]), edgePositions: new Float32Array([...open, ...circle].flat()) };
}

describe("edgePolyline", () => {
  it("reads an edge's points and finds its circle", () => {
    const mesh = sample();
    expect(edgePolyline(mesh, 1)?.points).toEqual([[0, 0, 0], [10, 0, 0], [10, 10, 0], [3, 10, 0]]);
    expect(edgePolyline(mesh, 1)?.circle).toBeNull();
    const circle = edgePolyline(mesh, 2)?.circle;
    expect(circle?.radius).toBeCloseTo(5, 5);
    expect(circle?.centre[0]).toBeCloseTo(20, 5);
    expect(Math.abs(circle?.normal[2] ?? 0)).toBeCloseTo(1, 6);
    expect(edgePolyline(mesh, 3)).toBeNull();
  });

  it("answers the same object until the mesh is replaced", () => {
    const mesh = sample();
    const first = edgePolyline(mesh, 2);
    expect(edgePolyline(mesh, 2)).toBe(first);
    const again = sample();
    expect(edgePolyline(again, 2)).not.toBe(first);
    expect(edgePolyline(again, 2)).toEqual(first);
  });

  it("reads a mesh of thousands of edges once", () => {
    const count = 5000;
    const edgeRanges = new Uint32Array(count * 3);
    const edgePositions = new Float32Array(count * 6);
    for (let k = 0; k < count; k++) {
      edgeRanges.set([k + 1, 2 * k, 2], 3 * k);
      edgePositions.set([k, 0, 0, k, 1, 0], 6 * k);
    }
    const mesh = { edgeRanges, edgePositions };
    const start = performance.now();
    for (let pass = 0; pass < 200; pass++) for (const id of [1, 2500, 5000]) expect(edgePolyline(mesh, id)?.points[1]).toEqual([id - 1, 1, 0]);
    // 600 reads that scanned every range would cost some 3 million steps.
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe("placedPolyline", () => {
  it("moves points and circle by a rigid matrix", () => {
    // A quarter turn about Z, then 100 along X, column by column.
    const m = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1];
    const placed = placedPolyline(edgePolyline(sample(), 2)!, m);
    expect(placed.points[0]![0]).toBeCloseTo(100, 4);
    expect(placed.points[0]![1]).toBeCloseTo(25, 4);
    expect(placed.circle?.centre[0]).toBeCloseTo(100, 4);
    expect(placed.circle?.centre[1]).toBeCloseTo(20, 4);
    expect(placed.circle?.radius).toBeCloseTo(5, 5);
    expect(Math.abs(placed.circle?.normal[2] ?? 0)).toBeCloseTo(1, 6);
  });
});
