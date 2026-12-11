// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { FlatPatternInfo } from "../engine/types";
import { chainSegments, FLAT_PATTERN_STYLES, flatPatternBounds, flatPatternKind, flatPatterns } from "./flatPattern";

const bends: FlatPatternInfo["bends"] = [
  { sequence: 1, direction: "up", angle: 90, radius: 1, label: "1 UP 90° R1", at: [20, 30], along: 0 },
  { sequence: 2, direction: "down", angle: 45, radius: 2, label: "2 DOWN 45° R2", at: [0, 10], along: 90 },
];

describe("flat pattern curves", () => {
  it("reads the kind of a curve from its name and the direction of its bend", () => {
    expect(flatPatternKind("exterior:3", { bends })).toBe("exterior");
    expect(flatPatternKind("interior1:edge", { bends })).toBe("interiorCutout");
    expect(flatPatternKind("bend1:centre", { bends })).toBe("bendUpCentre");
    expect(flatPatternKind("bend2:centre", { bends })).toBe("bendDownCentre");
    expect(flatPatternKind("bend2:tangent1", { bends })).toBe("bendTangent");
    expect(flatPatternKind("tab:2:end", { bends })).toBeNull();
    expect(FLAT_PATTERN_STYLES.bendUpCentre).toEqual({ colour: [225, 45, 45], chain: true, thin: true });
    expect(FLAT_PATTERN_STYLES.exterior.colour).toBeNull();
  });

  it("lists the flat patterns that were built, and boxes their curves", () => {
    const info = {
      view: "FLAT-PATTERN#1",
      bends,
      curves: [
        { kind: "exterior", type: "line", points: [[0, 0], [40, 0]] },
        { kind: "interiorCutout", type: "arc", center: [20, 10], radius: 5, startAngle: 0, endAngle: 360 },
      ],
    } as unknown as FlatPatternInfo;
    const features = [
      { id: 4, type: "sheetFlatPattern", suppressed: false, error: "", info: { flatPattern: info } },
      { id: 5, type: "sheetFlatPattern", suppressed: true, error: "", info: { flatPattern: { ...info, view: "FLAT-PATTERN#2" } } },
      { id: 6, type: "extrude", suppressed: false, error: "", info: {} },
    ];
    expect(flatPatterns(features).map((each) => [each.feature, each.view])).toEqual([[4, "FLAT-PATTERN#1"]]);
    expect(flatPatternBounds(info)).toEqual({ min: [0, 0], max: [40, 15] });
    expect(flatPatternBounds({ curves: [] })).toEqual({ min: [0, 0], max: [0, 0] });
  });

  it("boxes an arc by its ends and the extremes of its circle it passes", () => {
    // A semicircular notch of radius 4 centred on the edge y = 10, bulging down into the part, and a quarter arc
    // across the 0 degree extreme.
    const notch = { kind: "exterior", type: "arc", center: [20, 10], radius: 4, startAngle: 180, endAngle: 360 } as const;
    const quarter = { kind: "exterior", type: "arc", center: [0, 0], radius: 10, startAngle: -45, endAngle: 45 } as const;
    const sampled = (arc: { center: readonly number[]; radius: number; startAngle: number; endAngle: number }) => {
      const xs: number[] = [];
      const ys: number[] = [];
      for (let k = 0; k <= 2000; k++) {
        const a = ((arc.startAngle + ((arc.endAngle - arc.startAngle) * k) / 2000) * Math.PI) / 180;
        xs.push(arc.center[0]! + arc.radius * Math.cos(a));
        ys.push(arc.center[1]! + arc.radius * Math.sin(a));
      }
      return { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
    };
    for (const arc of [notch, quarter]) {
      const box = flatPatternBounds({ curves: [arc] as unknown as FlatPatternInfo["curves"] });
      const expected = sampled(arc);
      for (const k of [0, 1]) {
        expect(box.min[k]).toBeCloseTo(expected.min[k]!, 4);
        expect(box.max[k]).toBeCloseTo(expected.max[k]!, 4);
      }
    }
    // The notch reaches 4 below its centre and not above it.
    expect(flatPatternBounds({ curves: [notch] as unknown as FlatPatternInfo["curves"] })).toEqual({ min: [16, 6], max: [24, expect.closeTo(10, 9)] });
  });

  it("cuts a line into the long dashes and dots of a chain", () => {
    // 20 long, a cycle of 10: dash 7, gap 1, dot 0.5, gap 1.5, then again.
    const segments = chainSegments(new Float32Array([0, 0, 0, 20, 0, 0]), 10);
    const xs = Array.from(segments).filter((_, k) => k % 3 === 0);
    expect(xs.map((x) => Math.round(x * 100) / 100)).toEqual([0, 7, 8, 8.5, 10, 17, 18, 18.5]);
  });
});
