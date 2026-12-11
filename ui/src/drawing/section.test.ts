// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DrawingCurve } from "../engine/types";
import { arrowHandle, bentPolyline, enlargedScale, handleAt, reversedByArrows, sectionPolyline, segmentRemoved, sightOf, snapCutPoint, steppedMethod, toSheet, toView, within } from "./section";

const line = (start: [number, number], end: [number, number]): DrawingCurve => ({ type: "line", start, end, length: Math.hypot(end[0] - start[0], end[1] - start[1]), source: null });
const circle = (center: [number, number], radius: number): DrawingCurve => ({ type: "circle", center, radius, startAngle: 0, endAngle: 360, start: [center[0] + radius, center[1]], end: [center[0] + radius, center[1]], length: 2 * Math.PI * radius, source: null });

describe("snapCutPoint", () => {
  const curves = [line([0, 0], [60, 0]), circle([30, 20], 5)];
  it("takes the centre of a circle, the middle and the ends of a line, the nearest within reach", () => {
    expect(snapCutPoint(curves, [31, 21], 2)).toEqual({ kind: "center", at: [30, 20] });
    expect(snapCutPoint(curves, [29.5, 0.5], 2)).toEqual({ kind: "mid", at: [30, 0] });
    expect(snapCutPoint(curves, [59, -1], 2)).toEqual({ kind: "end", at: [60, 0] });
    expect(snapCutPoint(curves, [45, 10], 2)).toBeNull();
  });
});

describe("toView and toSheet", () => {
  it("go between the sheet and the view at full scale", () => {
    const frame = { origin: [100, 180] as [number, number], scale: 2 };
    expect(toView(frame, [160, 220])).toEqual([30, 20]);
    expect(toSheet(frame, [30, 20])).toEqual([160, 220]);
  });
});

describe("sectionPolyline", () => {
  const bounds = { min: [0, 0] as [number, number], max: [60, 40] as [number, number] };
  it("runs horizontally across the view for a view placed below, past its bounds", () => {
    expect(sectionPolyline([[30, 20]], "below", bounds, 4)).toEqual([
      [-4, 20],
      [64, 20],
    ]);
  });
  it("runs vertically for a view placed to the right", () => {
    expect(sectionPolyline([[30, 20]], "right", bounds, 4)).toEqual([
      [30, -4],
      [30, 44],
    ]);
  });
  it("steps halfway between two points, whatever order they were picked in", () => {
    expect(
      sectionPolyline(
        [
          [45, 28],
          [15, 12],
        ],
        "above",
        bounds,
        2,
      ),
    ).toEqual([
      [-2, 12],
      [30, 12],
      [30, 28],
      [62, 28],
    ]);
  });
  it("is empty without a point", () => {
    expect(sectionPolyline([], "below", bounds, 4)).toEqual([]);
  });
});

describe("enlargedScale", () => {
  it("is one ISO 5455 step larger", () => {
    expect(enlargedScale(1)).toBe(2);
    expect(enlargedScale(0.5)).toBe(1);
    expect(enlargedScale(2)).toBe(5);
    expect(enlargedScale(5)).toBe(10);
    expect(enlargedScale(0.4)).toBe(0.5);
    expect(enlargedScale(0.01)).toBe(0.02);
  });
});

describe("within", () => {
  it("allows a gap around the bounds", () => {
    const bounds = { min: [0, 0] as [number, number], max: [10, 10] as [number, number] };
    expect(within(bounds, [11, 5], 2)).toBe(true);
    expect(within(bounds, [13, 5], 2)).toBe(false);
  });
});

describe("bentPolyline", () => {
  const bounds = { min: [100, 180] as [number, number], max: [160, 220] as [number, number] };
  it("draws a half section from past the view along the cut to the bend, then out on the side the sight comes from", () => {
    const look = sightOf("below", true, false);
    expect(look).toEqual([0, -1]);
    expect(bentPolyline("half", [[130, 200]], "below", look, "high", bounds, 4)).toEqual([
      [164, 200],
      [130, 200],
      [130, 224],
    ]);
    expect(bentPolyline("half", [[130, 200]], "below", look, "low", bounds, 4)[0]).toEqual([96, 200]);
  });
  it("draws a revolved section from the end of the first leg through the rotation point along the second", () => {
    const path = bentPolyline("revolved", [[130, 200], [120, 190]], "right", [1, 0], "high", bounds, 4);
    expect(path[0]).toEqual([130, 224]);
    expect(path[1]).toEqual([130, 200]);
    expect(path[2]?.[0]).toBeCloseTo(110 - 4 / Math.SQRT2, 9);
    expect(path[2]?.[1]).toBeCloseTo(180 - 4 / Math.SQRT2, 9);
  });
});

describe("section line handles", () => {
  it("picks the nearest cut point within reach, none beyond", () => {
    const handles: [number, number][] = [
      [10, 10],
      [30, 12],
    ];
    expect(handleAt(handles, [29, 11], 3)).toBe(1);
    expect(handleAt(handles, [20, 11], 3)).toBeNull();
  });

  it("deletes a segment but keeps the last, the method following the count", () => {
    const points: [number, number][] = [
      [0, 0],
      [5, 5],
    ];
    expect(segmentRemoved(points, 0)).toEqual([[5, 5]]);
    expect(segmentRemoved([[1, 1]], 0)).toEqual([[1, 1]]);
    expect(steppedMethod(points)).toBe("stepped");
    expect(steppedMethod([[1, 1]])).toBe("simple");
  });

  it("puts the arrows handle past the start of the line, and turns the cut over when dragged across it", () => {
    const line: [number, number][] = [
      [96, 50],
      [204, 50],
    ];
    const sight = sightOf("below", true, false);
    expect(arrowHandle(line, sight)).toEqual([96, 44]);
    expect(reversedByArrows(line, sight, false, [96, 40])).toBe(false);
    expect(reversedByArrows(line, sight, false, [96, 58])).toBe(true);
    expect(reversedByArrows(line, sight, true, [96, 58])).toBe(false);
  });
});
