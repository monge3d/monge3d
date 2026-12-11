// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { boundaryPoints, closesBoundary, defaultDirection, sheetToView, shifted, spanOf, unshifted, viewToSheet, withBreak } from "./break";

const bar = [{ axis: 0 as const, from: 100, to: 300, gap: 10 }];

describe("view breaks", () => {
  it("move what lies past a break back by its span less the gap, as the engine does", () => {
    expect(shifted(bar, 1, [50, 5])).toEqual([50, 5]);
    expect(shifted(bar, 1, [400, 5])).toEqual([210, 5]);
    // Inside the span taken away: the nearer side of the gap; on a break line, within a hair, its side.
    expect(shifted(bar, 1, [150, 5])).toEqual([100, 5]);
    expect(shifted(bar, 1, [250, 5])).toEqual([110, 5]);
    expect(shifted(bar, 1, [300 - 1e-12, 5])[0]).toBeCloseTo(110, 9);
    // At 1:2 the 10 mm gap of the sheet is 20 of the view.
    expect(shifted(bar, 0.5, [400, 0])).toEqual([220, 0]);
  });

  it("undo the shift, a point in the gap going to the nearer end of its break", () => {
    expect(unshifted(bar, 1, [210, 5])).toEqual([400, 5]);
    expect(unshifted(bar, 1, [104, 5])).toEqual([100, 5]);
    expect(unshifted(bar, 1, [107, 5])).toEqual([300, 5]);
    expect(unshifted(bar, 1, [60, 5])).toEqual([60, 5]);
  });

  it("map sheet and view both ways through the frame", () => {
    const frame = { origin: [10, 150] as [number, number], scale: 1, breaks: bar };
    expect(viewToSheet(frame, [400, 30])).toEqual([220, 180]);
    expect(sheetToView(frame, [220, 180])).toEqual([400, 30]);
    expect(sheetToView({ origin: [10, 150], scale: 2 }, [30, 160])).toEqual([10, 5]);
  });

  it("break across a view wider than high first", () => {
    expect(defaultDirection({ min: [0, 0], max: [400, 30] })).toBe("horizontal");
    expect(defaultDirection({ min: [0, 0], max: [30, 400] })).toBe("vertical");
    expect(spanOf("horizontal", [300, 1], [100, 9])).toEqual({ from: 100, to: 300 });
    expect(spanOf("vertical", [300, 9], [100, 1])).toEqual({ from: 1, to: 9 });
  });

  it("keep the breaks sorted by direction then along it", () => {
    const zig = { style: "zigzag" as const, gap: 10 };
    const sorted = withBreak([{ direction: "horizontal", from: 200, to: 250, ...zig }], { direction: "horizontal", from: 50, to: 80, ...zig });
    expect(sorted.map((one) => one.from)).toEqual([50, 200]);
  });
});

describe("break-out boundaries", () => {
  const square: [number, number][] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];
  it("are the corners, or a closed spline of 12 points a span through them", () => {
    expect(boundaryPoints(square, false)).toEqual(square);
    const spline = boundaryPoints(square, true);
    expect(spline).toHaveLength(48);
    expect(spline[0]).toEqual([0, 0]);
    expect(spline[12]![0]).toBeCloseTo(10);
    expect(spline[12]![1]).toBeCloseTo(0);
  });

  it("close on a click near the first point once there are three", () => {
    expect(closesBoundary(square.slice(0, 2), [0.1, 0], 1)).toBe(false);
    expect(closesBoundary(square.slice(0, 3), [0.1, 0], 1)).toBe(true);
    expect(closesBoundary(square.slice(0, 3), [5, 5], 1)).toBe(false);
  });
});
