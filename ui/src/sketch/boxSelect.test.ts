// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { crossingDrag, polylineInBox, rectOf, regionBoundary } from "./boxSelect";

describe("box selection", () => {
  const rect = rectOf([
    [0, 0],
    [10, 10],
  ]);

  it("takes a polyline wholly inside under both rules", () => {
    expect(polylineInBox([[1, 1], [9, 1]], rect, false)).toBe(true);
    expect(polylineInBox([[1, 1], [9, 1]], rect, true)).toBe(true);
  });

  it("takes a line that leaves the box only when crossing", () => {
    expect(polylineInBox([[5, 5], [20, 5]], rect, false)).toBe(false);
    expect(polylineInBox([[5, 5], [20, 5]], rect, true)).toBe(true);
  });

  it("takes a line through the box with both ends outside only when crossing", () => {
    expect(polylineInBox([[-5, 5], [20, 5]], rect, true)).toBe(true);
    expect(polylineInBox([[-5, 5], [20, 5]], rect, false)).toBe(false);
  });

  it("leaves a line that passes beside the box", () => {
    expect(polylineInBox([[-5, 15], [20, 15]], rect, true)).toBe(false);
  });

  it("crosses when dragged leftwards on screen", () => {
    expect(crossingDrag([100, 50], [20, 80])).toBe(true);
    expect(crossingDrag([20, 50], [100, 80])).toBe(false);
  });
});

describe("double-click in a region", () => {
  const square = { outer: [[0, 0], [10, 0], [10, 10], [0, 10]] as [number, number][], holes: [] };
  const curves = [
    { id: 1, polyline: [[0, 0], [10, 0]] as [number, number][] },
    { id: 2, polyline: [[10, 0], [10, 10]] as [number, number][] },
    { id: 3, polyline: [[10, 10], [0, 10]] as [number, number][] },
    { id: 4, polyline: [[0, 10], [0, 0]] as [number, number][] },
    { id: 5, polyline: [[20, 0], [30, 0]] as [number, number][] },
  ];

  it("takes the curves bounding the region it falls in", () => {
    expect(regionBoundary([square], curves, [5, 5], 1e-6)).toEqual([1, 2, 3, 4]);
  });

  it("takes nothing outside every region", () => {
    expect(regionBoundary([square], curves, [15, 5], 1e-6)).toEqual([]);
  });
});
