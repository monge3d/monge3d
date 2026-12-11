// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { clampLegend, clipSegments, clipSurface, cones, DEFAULT_SECTION, facetPlane, isoLevels, isoLines, planeAxes, referencePlane, sectionMoved, sectionPlane, sectionVector, turned, vectorGlyphs } from "./resultsDisplay";

// A right triangle in z = 0 with values 0, 1 and 0.5 at its corners: the field is v = x + y / 2.
const TRIANGLE = [0, 0, 0, 1, 0, 0, 0, 1, 0];

describe("iso lines", () => {
  it("takes the levels between the bands", () => {
    expect(isoLevels(4)).toEqual([0.25, 0.5, 0.75]);
    expect(isoLevels(1)).toEqual([]);
  });

  it("crosses a triangle where its linear field takes the level", () => {
    const lines = Array.from(isoLines(TRIANGLE, [0, 1, 2], [0, 1, 0.5], [0.25]));
    expect(lines).toHaveLength(6);
    // x + y / 2 = 0.25 meets the edge y = 0 at x = 0.25 and the edge x = 0 at y = 0.5.
    const ends = [lines.slice(0, 3), lines.slice(3, 6)].map((p) => p.map((c) => Math.round(c * 1e6) / 1e6));
    expect(ends).toContainEqual([0.25, 0, 0]);
    expect(ends).toContainEqual([0, 0.5, 0]);
  });

  it("draws nothing on a triangle of one value, and one line through a vertex at the level", () => {
    expect(isoLines(TRIANGLE, [0, 1, 2], [0.5, 0.5, 0.5], [0.5])).toHaveLength(0);
    expect(isoLines(TRIANGLE, [0, 1, 2], [0, 1, 0.5], [0.5])).toHaveLength(6);
  });
});

describe("section", () => {
  const square = [0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0];
  const triangles = [0, 1, 2, 0, 2, 3];

  it("places the plane across the box of the part along its axis", () => {
    expect(sectionPlane(square, { ...DEFAULT_SECTION, axis: "x", offset: 25 })).toEqual({ origin: [0.5, 1, 0], normal: [1, 0, 0] });
    expect(sectionPlane(square, { ...DEFAULT_SECTION, axis: "y", offset: 100, reversed: true }).normal).toEqual([0, -1, 0]);
  });

  it("takes a custom plane as given, its normal made unit and turned round reversed", () => {
    const custom = { ...DEFAULT_SECTION, axis: "custom" as const, origin: [1, 2, 3] as [number, number, number], normal: [0, 3, 4] as [number, number, number] };
    expect(sectionPlane(square, custom)).toEqual({ origin: [1, 2, 3], normal: [0, 0.6, 0.8] });
    expect(sectionPlane(square, { ...custom, reversed: true }).normal).toEqual([0, -0.6, -0.8]);
    expect(sectionPlane(square, { ...custom, origin: null }).normal).toEqual([1, 0, 0]);
  });

  it("gives the turning axes of a plane, square to its normal and to each other, and turns about them", () => {
    for (const normal of [[0, 0, 1], [1, 1, 0], [0.2, -0.3, 0.9]] as [number, number, number][]) {
      const { x, y } = planeAxes(normal);
      const length = Math.hypot(...normal);
      const dot = (a: number[], b: number[]) => a.reduce((sum, k, i) => sum + k * b[i]!, 0);
      expect(dot(x, normal) / length).toBeCloseTo(0, 12);
      expect(dot(y, normal) / length).toBeCloseTo(0, 12);
      expect(dot(x, y)).toBeCloseTo(0, 12);
      expect(Math.hypot(...x)).toBeCloseTo(1, 12);
      expect(Math.hypot(...y)).toBeCloseTo(1, 12);
    }
    const quarter = turned([0, 0, 1], [1, 0, 0], 90);
    expect(quarter[0]).toBeCloseTo(0, 12);
    expect(quarter[1]).toBeCloseTo(-1, 12);
    expect(quarter[2]).toBeCloseTo(0, 12);
    expect(turned([0, 0, 1], [0, 1, 0], 30).map((k) => Math.round(k * 1e9) / 1e9)).toEqual([0.5, 0, Math.round(Math.cos(Math.PI / 6) * 1e9) / 1e9]);
  });

  it("lays a plane on a facet with its normal toward the eye, and names the axes a normal lies along", () => {
    const plane = facetPlane(square, triangles, 1, [0, 0, 0], [0, 0, -1]);
    expect(plane).toEqual({ origin: [0, 0, 0], normal: [0, 0, 1] });
    expect(facetPlane(square, triangles, 0, [0, 0, 0], [0, 0, 1])!.normal).toEqual([0, 0, -1]);
    expect(facetPlane([0, 0, 0, 1, 0, 0, 2, 0, 0], [0, 1, 2], 0, [0, 0, 0], [0, 0, -1])).toBeNull();
    expect(sectionVector([0, 0, -2])).toBe("-ZC");
    expect(sectionVector([1, 0, 0])).toBe("XC");
    expect(sectionVector([1, 1, 0])).toBe("");
    expect(sectionVector(null)).toBe("");
  });

  it("lays a plane on a datum, a planar face or an edge, unit normal, toward the eye when a sight is given", () => {
    expect(referencePlane([1, 2, 3], [0, 0, 4])).toEqual({ origin: [1, 2, 3], normal: [0, 0, 1] });
    expect(referencePlane([0, 0, 0], [0, 0, 1], [0, 0, -1])!.normal).toEqual([0, 0, 1]);
    expect(referencePlane([0, 0, 0], [0, 0, 1], [0, 0, 1])!.normal).toEqual([0, 0, -1]);
    expect(referencePlane([0.1234567891, 0, 0], [3, 0, 4])).toEqual({ origin: [0.123457, 0, 0], normal: [0.6, 0, 0.8] });
    expect(referencePlane([0, 0, 0], [0, 0, 0])).toBeNull();
  });

  it("keeps the side behind the plane, cutting the triangles it crosses and carrying the attributes", () => {
    const values = [0, 2, 2, 0];
    const clipped = clipSurface(square, triangles, { origin: [1, 0, 0], normal: [1, 0, 0] }, [{ values, size: 1 }, null]);
    let area = 0;
    for (let k = 0; k < clipped.triangles.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map((i) => clipped.triangles[k + i]!);
      const p = (v: number, axis: number) => clipped.positions[3 * v + axis]!;
      area += Math.abs((p(b!, 0) - p(a!, 0)) * (p(c!, 1) - p(a!, 1)) - (p(c!, 0) - p(a!, 0)) * (p(b!, 1) - p(a!, 1))) / 2;
    }
    expect(area).toBeCloseTo(2, 12);
    for (let v = 0; v < clipped.positions.length / 3; ++v) {
      expect(clipped.positions[3 * v]!).toBeLessThanOrEqual(1 + 1e-9);
      // The value is x, interpolated as the point is.
      expect(clipped.attributes[0]![v]!).toBeCloseTo(clipped.positions[3 * v]!, 6);
    }
    expect(clipped.attributes[1]).toBeNull();
    // The diagonal's point at x = 1 is made once for the two triangles that share it.
    const onPlane = Array.from({ length: clipped.positions.length / 3 }, (_, v) => v).filter((v) => Math.abs(clipped.positions[3 * v]! - 1) < 1e-9);
    expect(onPlane).toHaveLength(3);
  });

  it("shortens the segments the plane crosses and drops those beyond it", () => {
    expect(Array.from(clipSegments([0, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0], { origin: [1, 0, 0], normal: [1, 0, 0] }))).toEqual([0, 0, 0, 1, 0, 0]);
  });
});

describe("vector glyphs", () => {
  // A row of vertices along x, 10 long, each with a flux along y growing with x.
  const positions = Array.from({ length: 101 }, (_, k) => [k / 10, 0, 0]).flat();
  const flux = Array.from({ length: 101 }, (_, k) => [0, k, 0]).flat();

  it("spreads more glyphs as the density rises", () => {
    const sparse = vectorGlyphs(positions, flux, 5);
    const dense = vectorGlyphs(positions, flux, 20);
    expect(sparse.length).toBeGreaterThan(2);
    expect(dense.length).toBeGreaterThan(2 * sparse.length);
  });

  it("scales each glyph by its vector and leaves out the vanishing ones", () => {
    const glyphs = vectorGlyphs(positions, flux, 10);
    expect(glyphs.every((glyph) => glyph.magnitude >= 0.1)).toBe(true);
    const sorted = [...glyphs].sort((a, b) => a.magnitude - b.magnitude);
    expect(sorted.at(-1)!.length).toBeGreaterThan(sorted[0]!.length);
    // A cell is the diagonal over the density; the largest vector fills it.
    const largest = glyphs.find((glyph) => glyph.magnitude === 100);
    if (largest) expect(largest.length).toBeCloseTo(1, 9);
    for (const glyph of glyphs) expect(glyph.direction).toEqual([0, 1, 0]);
  });

  it("draws each glyph as a cone with its tip ahead", () => {
    const mesh = cones([{ at: [0, 0, 0], direction: [0, 0, 1], length: 3, magnitude: 1 }], () => [1, 0, 0]);
    expect(mesh.positions.length).toBe(30);
    expect(mesh.indices.length).toBe(48);
    expect(Array.from(mesh.positions.slice(0, 3))).toEqual([0, 0, 1.5]);
    expect(Array.from(mesh.colours.slice(0, 3))).toEqual([1, 0, 0]);
    for (let v = 2; v < 10; ++v) expect(Math.hypot(mesh.positions[3 * v]!, mesh.positions[3 * v + 1]!)).toBeCloseTo(0.5, 6);
  });
});

describe("legend place", () => {
  it("keeps the legend whole inside the window", () => {
    expect(clampLegend({ x: 900, y: -20 }, { width: 150, height: 300 }, { width: 1000, height: 800 })).toEqual({ x: 850, y: 0 });
    expect(clampLegend({ x: 40, y: 40 }, { width: 150, height: 300 }, { width: 100, height: 200 })).toEqual({ x: 0, y: 0 });
  });
});

describe("a custom section plane dragged by its handles", () => {
  const base = { origin: [40, 10, 5] as [number, number, number], normal: [1, 0, 0] as [number, number, number] };

  it("moves along its normal and turns about an axis while dragged, and stays where it was left at the end", () => {
    expect(sectionMoved("start", base, 0)).toEqual({ origin: [40, 10, 5] });
    expect(sectionMoved("move", base, -20)).toEqual({ origin: [20, 10, 5] });
    expect(sectionMoved("move", base, 90, [0, 0, 1])?.normal?.map((k) => Math.round(k * 1e9) / 1e9 + 0)).toEqual([0, 1, 0]);
    expect(sectionMoved("end", base, 0)).toBeNull();
    expect(sectionMoved("end", base, 0, [0, 0, 1])).toBeNull();
  });
});
