// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Vec3 } from "../engine/types";
import { activePlaneIndex, nextDatumLetter, planeOutlines, reachOf } from "./pmiModel";

describe("annotation planes while placing", () => {
  const xz = { origin: [0, 0, 20] as Vec3, normal: [0, -1, 0] as Vec3, xAxis: [1, 0, 0] as Vec3, yAxis: [0, 0, 1] as Vec3 };
  const yz = { origin: [0, 0, 20] as Vec3, normal: [1, 0, 0] as Vec3, xAxis: [0, 1, 0] as Vec3, yAxis: [0, 0, 1] as Vec3 };

  it("finds the candidate a plane is, by its normal and origin, -1 for one specified otherwise", () => {
    expect(activePlaneIndex([xz, yz], yz)).toBe(1);
    expect(activePlaneIndex([xz, yz], { ...yz, origin: [0, 5, 20] })).toBe(-1);
    expect(activePlaneIndex([xz, yz], { ...xz, normal: [0, 1, 0] })).toBe(-1);
  });

  it("draws the active plane and, with every plane shown, the other candidates as squares about their origin", () => {
    const all = planeOutlines({ plane: xz, planes: [xz, yz] }, "all", 30, false);
    expect(all.map((each) => [each.active, each.index])).toEqual([
      [true, 0],
      [false, 1],
    ]);
    expect(all[0]!.corners).toEqual([
      [-30, 0, -10],
      [30, 0, -10],
      [30, 0, 50],
      [-30, 0, 50],
    ]);
    for (const corner of all[1]!.corners) expect(corner[0]).toBe(0);
    expect(planeOutlines({ plane: xz, planes: [xz, yz] }, "active", 30, false)).toHaveLength(1);
    expect(planeOutlines({ plane: xz, planes: [xz, yz] }, "all", 30, true)).toHaveLength(1);
    expect(planeOutlines({ plane: xz, planes: [xz, yz] }, "none", 30, false)).toEqual([]);
    // A plane specified by a face is drawn as the active one, every candidate offered beside it.
    const specified = planeOutlines({ plane: { ...xz, origin: [0, -3, 0] }, planes: [xz, yz] }, "all", 30, false);
    expect(specified.map((each) => [each.active, each.index])).toEqual([
      [true, -1],
      [false, 0],
      [false, 1],
    ]);
  });

  it("frames what is drawn: the farthest point from the origin with a margin, at least the least reach", () => {
    expect(reachOf(xz, [0, 0, 20, 40, 0, 20])).toBe(50);
    expect(reachOf(xz, [0, 0, 20, 4, 0, 20])).toBe(20);
  });

  it("offers the datum letters from the starting letter, skipping those taken", () => {
    expect(nextDatumLetter([], "D")).toBe("D");
    expect(nextDatumLetter(["D", "E"], "D")).toBe("F");
    expect(nextDatumLetter(["A"])).toBe("B");
  });
});
