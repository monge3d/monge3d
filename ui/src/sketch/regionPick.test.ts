// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { SketchEntity, Vec2 } from "../engine/types";
import { BASIC_RACK, placeGear } from "./gear";
import { Draft, openSketch } from "./model";
import { regionIndexAt } from "./regionPick";

const deg = (value: number) => (value * Math.PI) / 180;
const polar = (radius: number, angle: number): Vec2 => [radius * Math.cos(deg(angle)), radius * Math.sin(deg(angle))];

describe("the region under the cursor", () => {
  const entities: SketchEntity[] = [
    { id: 1, type: "point", x: 0, y: 0 },
    { id: 2, type: "circle", center: 1, radius: 30 },
    { id: 3, type: "circle", center: 1, radius: 10 },
    { id: 4, type: "circle", center: 1, radius: 20, construction: true },
  ];
  // Halfway between two vertices of the outer circle's polyline, inside the circle but outside its chord.
  const ring = polar(29.99, 2.5);

  it("reaches an inner point closer to an arc than the arc's polyline", () => {
    expect(regionIndexAt(entities, [], [ring, [0, 0]], [0, 20])).toBe(0);
    expect(regionIndexAt(entities, [], [ring, [0, 0]], [1, 1])).toBe(1);
    expect(regionIndexAt(entities, [], [[0, 0], ring], [-25, 3])).toBe(1);
  });

  it("finds no region outside every curve, and none across a circle", () => {
    expect(regionIndexAt(entities, [], [ring, [0, 0]], [29, 29])).toBe(-1);
    expect(regionIndexAt(entities, [], [ring], [2, 2])).toBe(-1);
  });

  it("finds the gear under a click on its tooth, its inner point at the foot of a tooth space", { timeout: 30000 }, () => {
    const draft = new Draft(openSketch(undefined));
    const placed = placeGear(draft, { type: "external", module: 2, teeth: 18, pressureAngle: 20, shift: 0, ...BASIC_RACK, backlash: 0, center: [0, 0], rotation: 0, bore: 8 });
    if (typeof placed === "string") throw new Error(placed);
    const { entities: gear, constraints } = draft.data;
    // The root circle is 15.5 in radius; the middle of a space is at -10 degrees.
    expect(regionIndexAt(gear, constraints, [polar(15.499, -10)], polar(17, 20))).toBe(0);
    expect(regionIndexAt(gear, constraints, [polar(15.499, -10)], polar(17, -10))).toBe(-1);
    expect(regionIndexAt(gear, constraints, [polar(15.499, -10)], [1, 1])).toBe(-1);
  });
});
