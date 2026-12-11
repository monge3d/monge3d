// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Vec2, Vec3 } from "../engine/types";
import { edgeOn, hitsPmi, readableAxes } from "./pmiView";

const right: Vec3 = [1, 0, 0];
const up: Vec3 = [0, 1, 0];
const toward: Vec3 = [0, 0, 1];

describe("PMI in the graphics window", () => {
  it("leaves a text that already reads from the view as it is", () => {
    expect(readableAxes([1, 0, 0], [0, 1, 0], right, up, toward)).toEqual({ x: [1, 0, 0], y: [0, 1, 0] });
  });

  it("turns a text seen from behind its plane about its upright axis instead of mirroring it", () => {
    expect(readableAxes([1, 0, 0], [0, 1, 0], [-1, 0, 0], up, [0, 0, -1])).toEqual({ x: [-1, 0, 0], y: [0, 1, 0] });
  });

  it("turns an upside down text half a turn, and an upright one to read from bottom to top", () => {
    expect(readableAxes([-1, 0, 0], [0, -1, 0], right, up, toward)).toEqual({ x: [1, 0, 0], y: [0, 1, 0] });
    expect(readableAxes([0, -1, 0], [1, 0, 0], right, up, toward)).toEqual({ x: [0, 1, 0], y: [-1, 0, 0] });
    expect(readableAxes([0, 1, 0], [-1, 0, 0], right, up, toward)).toEqual({ x: [0, 1, 0], y: [-1, 0, 0] });
  });

  it("hides a PMI whose plane is seen edge-on", () => {
    expect(edgeOn([0, 0, 1], toward)).toBe(false);
    expect(edgeOn([0, 0, -1], toward)).toBe(false);
    expect(edgeOn([1, 0, 0.05], toward)).toBe(true);
    expect(edgeOn([0, 2, 0.5], toward)).toBe(false);
  });

  it("is hit near its lines, inside its arrowheads and inside the boxes of its texts", () => {
    const lines: Vec2[] = [
      [0, 0],
      [100, 0],
    ];
    const triangles: Vec2[] = [
      [200, 0],
      [220, 10],
      [200, 20],
    ];
    const quads: Vec2[][] = [
      [
        [300, 0],
        [340, 0],
        [340, 12],
        [300, 12],
      ],
    ];
    const shape = { lines, triangles, quads };
    expect(hitsPmi([50, 4], shape)).toBe(true);
    expect(hitsPmi([50, 8], shape)).toBe(false);
    expect(hitsPmi([205, 10], shape)).toBe(true);
    expect(hitsPmi([219, 2], shape)).toBe(false);
    expect(hitsPmi([320, 6], shape)).toBe(true);
    expect(hitsPmi([320, 20], shape)).toBe(false);
  });
});
