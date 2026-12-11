// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { PlacementInput } from "../engine/types";
import { placementOf } from "./placement";

const r = Math.SQRT1_2;

/** The frame of a placement as rows of numbers rounded to 1e-9, for exact comparison. */
const frame = (placement: PlacementInput) => {
  const round = (values: readonly number[] | undefined) => (values ?? []).map((each) => Math.round(each * 1e9) / 1e9 + 0);
  const p = placement as { origin: number[]; x: number[]; y: number[]; z: number[] };
  return { origin: round(p.origin), x: round(p.x), y: round(p.y), z: round(p.z) };
};

describe("placementOf", () => {
  it("keeps the identity for an origin alone, and a matrix as given", () => {
    expect(frame(placementOf({ origin: [5, 6, 7] }))).toEqual({ origin: [5, 6, 7], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
    expect(placementOf({ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1] })).toEqual({ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1] });
  });

  it("works out the frame of a Z axis, its X the assembly's X squared onto the plane normal to it", () => {
    expect(frame(placementOf({ origin: [1, 2, 3], zAxis: [0, 0, 5] }))).toEqual({ origin: [1, 2, 3], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
    expect(frame(placementOf({ zAxis: [0, 1, 1] }))).toEqual(frame({ origin: [0, 0, 0], x: [1, 0, 0], y: [0, r, -r], z: [0, r, r] }));
    expect(frame(placementOf({ zAxis: [1, 1, 0] }))).toEqual(frame({ origin: [0, 0, 0], x: [r, -r, 0], y: [0, 0, -1], z: [r, r, 0] }));
  });

  it("takes Y for the X of a Z axis along X, and squares a given X that is not at right angles", () => {
    expect(frame(placementOf({ zAxis: [-2, 0, 0] }))).toEqual({ origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, -1], z: [-1, 0, 0] });
    expect(frame(placementOf({ zAxis: "Y", xAxis: [1, 3, 1] }))).toEqual(frame({ origin: [0, 0, 0], x: [r, 0, r], y: [r, 0, -r], z: [0, 1, 0] }));
  });

  it("reads z or normal without y as a Z axis, as zAxis", () => {
    expect(frame(placementOf({ origin: [0, 0, 9], z: [0, 1, 0] }))).toEqual(frame(placementOf({ origin: [0, 0, 9], zAxis: [0, 1, 0] })));
    expect(frame(placementOf({ normal: [1, 0, 0], x: [0, 0, 1] }))).toEqual({ origin: [0, 0, 0], x: [0, 0, 1], y: [0, -1, 0], z: [1, 0, 0] });
  });

  it("turns about an axis by degrees, and a list of turns in order about the assembly's axes", () => {
    expect(frame(placementOf({ origin: [10, 0, 0], rotate: { axis: "Z", angle: 90 } }))).toEqual({ origin: [10, 0, 0], x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] });
    expect(frame(placementOf({ rotate: { axis: [1, 1, 1], angle: 120 } }))).toEqual({ origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], z: [1, 0, 0] });
    expect(frame(placementOf({ rotate: [{ axis: "X", angle: 90 }, { axis: "Z", angle: 90 }] }))).toEqual({ origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], z: [1, 0, 0] });
    expect(frame(placementOf({ rotate: { axis: [0, 1, 0], angle: -45 } }))).toEqual(frame({ origin: [0, 0, 0], x: [r, 0, r], y: [0, 1, 0], z: [-r, 0, r] }));
  });

  it("keeps unit axes at right angles, and refuses others with the forms that work them out", () => {
    expect(placementOf({ origin: [0, 0, 0], x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] })).toEqual({ origin: [0, 0, 0], x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] });
    expect(() => placementOf({ x: [1, 1, 0], y: [0, 1, 0], z: [0, 0, 1] })).toThrow("x, y and z must be unit axes at right angles, right-handed (z = x cross y); { origin, zAxis, xAxis } works them out; a placement is { origin: [x, y, z] }, { origin, zAxis");
  });

  it("says what to give for a key it does not know, a mix of forms, an axis of no length or along zAxis, and a turn without its angle", () => {
    expect(() => placementOf({ position: [1, 2, 3] })).toThrow("a placement: no key position; a placement is");
    expect(() => placementOf({ zAxis: [0, 0, 1], rotate: { axis: "X", angle: 5 } })).toThrow("give one of x/y/z, zAxis/xAxis and rotate, not zAxis and rotate");
    expect(() => placementOf({ zAxis: [0, 0, 0] })).toThrow("zAxis has no length");
    expect(() => placementOf({ zAxis: [0, 0, 1], xAxis: [0, 0, -3] })).toThrow("xAxis lies along zAxis");
    expect(() => placementOf({ rotate: { axis: "X" } })).toThrow("rotate.angle is a number of degrees, not nothing");
    expect(() => placementOf({ rotate: [{ axis: "X", angle: 5 }, { axis: "W", angle: 5 }] })).toThrow('rotate[1].axis is three numbers, not "W"');
    expect(() => placementOf({ origin: [0, "a", 0] })).toThrow('origin is three numbers, not [0,"a",0]');
    expect(() => placementOf([1, 2, 3])).toThrow("a placement: [1,2,3] is not an object");
  });
});
