// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { closedBodyRanges, defaultSection, draftClass, idBounds, readNamedViews, rectangleZoom, reservedName, sectionFrame, sectionPlanes, sectionSegments, squareAxis, type NamedView, type ViewSection } from "./viewtools";

const view = (name: string, half = 10): NamedView => ({ name, orientation: [0, 0, 0, 1], centre: [1, 2, 3], half });

describe("rectangle zoom", () => {
  it("centres the rectangle and fits its longer side", () => {
    expect(rectangleZoom(100, 100, 300, 200, 800, 400)).toEqual({ x: 200, y: 150, factor: 0.25 });
    expect(rectangleZoom(300, 300, 100, 100, 800, 400)).toEqual({ x: 200, y: 200, factor: 0.5 });
  });

  it("takes a tiny rectangle as a slip", () => {
    expect(rectangleZoom(10, 10, 12, 100, 800, 400)).toBeNull();
  });
});

describe("named views", () => {
  it("keeps only well-formed views of what the browser kept", () => {
    expect(readNamedViews([view("A"), { name: "", orientation: [0, 0, 0, 1], centre: [0, 0, 0], half: 1 }, { ...view("C"), half: -1 }, { ...view("D"), centre: [0, 0] }, view("a")])).toEqual([view("A")]);
    expect(readNamedViews("nothing")).toEqual([]);
  });

  it("reserves the standard names", () => {
    expect(reservedName(" top ", ["Trimetric", "Top"])).toBe(true);
    expect(reservedName("Top detail", ["Trimetric", "Top"])).toBe(false);
  });
});

describe("draft analysis", () => {
  it("classes faces by their draft against the direction", () => {
    expect(draftClass([0, 0, 1], [0, 0, 1], 3)).toBe("positive");
    expect(draftClass([0, 0, -1], [0, 0, 1], 3)).toBe("negative");
    expect(draftClass([1, 0, 0], [0, 0, 1], 3)).toBe("within");
    const fiveDegrees = Math.sin((5 * Math.PI) / 180);
    expect(draftClass([Math.cos((5 * Math.PI) / 180), 0, fiveDegrees], [0, 0, 1], 3)).toBe("positive");
    expect(draftClass([Math.cos((5 * Math.PI) / 180), 0, -fiveDegrees], [0, 0, 1], 6)).toBe("within");
  });
});

describe("view section", () => {
  const box = { min: [0, 0, 0] as [number, number, number], max: [40, 20, 10] as [number, number, number] };
  const kept = (section: ViewSection, point: [number, number, number]) => sectionPlanes(section).every(({ normal, constant }) => normal[0] * point[0] + normal[1] * point[1] + normal[2] * point[2] + constant >= 0);

  it("starts across the middle of the model, its slab and box at the model's extents", () => {
    const section = defaultSection("Section 1", box);
    expect(section.origin).toEqual([20, 10, 5]);
    expect(section.thickness).toBe(12);
    expect(section.size).toEqual([42, 22]);
    expect(sectionPlanes(section)).toHaveLength(1);
  });

  it("keeps the side the normal points away from, at the offset", () => {
    const section = { ...defaultSection("S", box), offset: 2 };
    expect(kept(section, [5, 5, 6.9])).toBe(true);
    expect(kept(section, [5, 5, 7.1])).toBe(false);
    const reversed = { ...section, normal: [0, 0, -1] as [number, number, number] };
    expect(kept(reversed, [5, 5, 2.9])).toBe(false);
    expect(kept(reversed, [5, 5, 3.1])).toBe(true);
  });

  it("keeps the slab of two parallel planes and the inside of a box", () => {
    const slab = { ...defaultSection("S", box), type: "two" as const, offset: 3, thickness: 4 };
    expect(kept(slab, [100, 0, 6])).toBe(true);
    expect(kept(slab, [100, 0, 3.9])).toBe(false);
    expect(kept(slab, [100, 0, 8.1])).toBe(false);
    const cube = { ...slab, type: "box" as const, size: [10, 6] as [number, number] };
    expect(sectionPlanes(cube)).toHaveLength(6);
    expect(kept(cube, [24.9, 12.9, 6])).toBe(true);
    expect(kept(cube, [25.1, 10, 6])).toBe(false);
    expect(kept(cube, [20, 6.9, 6])).toBe(false);
  });

  it("takes any normal, its X axis made square to it", () => {
    squareAxis([0, 0, 1], [1, 1, 0]).forEach((value, k) => expect(value).toBeCloseTo([Math.SQRT1_2, Math.SQRT1_2, 0][k]!));
    expect(squareAxis([1, 0, 0], [1, 0, 0])).toEqual([0, 1, 0]);
    const tilted = { ...defaultSection("S", box, [1, 0, 1]), offset: 0 };
    const frame = sectionFrame(tilted);
    expect(frame.z[0]).toBeCloseTo(Math.SQRT1_2);
    expect(frame.x[0] * frame.z[0] + frame.x[1] * frame.z[1] + frame.x[2] * frame.z[2]).toBeCloseTo(0);
    expect(kept(tilted, [19, 10, 5])).toBe(true);
    expect(kept(tilted, [21, 10, 5])).toBe(false);
  });

  it("draws the curves where triangles cross the planes, kept within the other planes", () => {
    // Two triangles making the square x, y in [0, 10] at z = 0 tilted: z = x.
    const positions = [0, 0, 0, 10, 0, 10, 10, 10, 10, 0, 10, 0];
    const indices = [0, 1, 2, 0, 2, 3];
    const across = { ...defaultSection("S", { min: [0, 0, 0], max: [10, 10, 10] }), offset: 0 };
    const segments = sectionSegments(positions, indices, 0, 6, sectionPlanes(across));
    const length = (list: number[]) => {
      let sum = 0;
      for (let k = 0; k < list.length; k += 6) sum += Math.hypot(list[k + 3]! - list[k]!, list[k + 4]! - list[k + 1]!, list[k + 5]! - list[k + 2]!);
      return sum;
    };
    expect(length(segments)).toBeCloseTo(10);
    for (let k = 0; k < segments.length; k += 3) expect(segments[k + 2]).toBeCloseTo(5);
    const boxed = { ...across, type: "box" as const, thickness: 10, size: [10, 4] as [number, number] };
    // 4 across the top plane, and 5 along the slope on each side plane y = 3 and y = 7.
    expect(length(sectionSegments(positions, indices, 0, 6, sectionPlanes(boxed)))).toBeCloseTo(4 + 2 * 5 * Math.SQRT2);
    const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 2, 1];
    const shifted = sectionSegments(positions, indices, 0, 6, sectionPlanes(across), moved);
    for (let k = 0; k < shifted.length; k += 3) expect(shifted[k + 2]).toBeCloseTo(5);
    expect(length(shifted)).toBeCloseTo(10);
  });
});

describe("closed bodies", () => {
  // A tetrahedron as one face per triangle, vertices not shared between faces, then the same open.
  const corners = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0],
    [0, 0, 0], [0, 0, 1], [1, 0, 0],
    [0, 0, 0], [0, 1, 0], [0, 0, 1],
    [1, 0, 0], [0, 0, 1], [0, 1, 0],
  ].flat();
  const indices = Array.from({ length: 12 }, (_, k) => k);
  const faceRanges = [1, 0, 3, 2, 3, 3, 3, 6, 3, 4, 9, 3];
  it("keeps the solids and leaves the sheets out", () => {
    expect(closedBodyRanges({ positions: corners, indices, faceRanges, bodyRanges: [1, 4, 1, 0] })).toEqual([{ first: 0, count: 12 }]);
    expect(closedBodyRanges({ positions: corners, indices, faceRanges, bodyRanges: [1, 3, 1, 0, 4, 1, 1, 0] })).toEqual([]);
  });
});

describe("idBounds", () => {
  it("reads the extremes of more ids than a call takes as arguments", () => {
    const ids = new Map(Array.from({ length: 500000 }, (_, k) => [k + 3, k] as const));
    expect(idBounds(ids.keys())).toEqual({ low: 3, high: 500002 });
  });

  it("gives no bounds for no ids", () => {
    expect(idBounds([])).toEqual({ low: Infinity, high: -Infinity });
  });
});
