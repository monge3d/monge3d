// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { followed, syncGroup, synchronizedWith } from "./viewSync";
import type { SavedView, ViewMove } from "./ViewportScene";

const view = (half: number, centre: [number, number, number] = [0, 0, 0], turn = 0): SavedView => ({ orientation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), turn), centre: new THREE.Vector3(...centre), half });
const move = (before: SavedView, after: SavedView, turned = false): ViewMove => ({ before, after, turned, start: false });
const front = (centre: [number, number, number] = [0, 0, 0], half = 20): SavedView => ({ orientation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2), centre: new THREE.Vector3(...centre), half });

describe("synchronized views", () => {
  it("carries a move along the other views of its group", () => {
    expect(synchronizedWith(["top", "isometric", "front", "trimetric"], 0)).toEqual([2]);
    expect(synchronizedWith(["top", "isometric", "front", "trimetric"], 3)).toEqual([1]);
    expect([syncGroup("right"), syncGroup("isometric"), syncGroup(undefined)]).toEqual(["orthogonal", "pictorial", "pictorial"]);
  });

  it("zooms the others by the same ratio", () => {
    expect(followed(move(view(10), view(5)), view(40)).half).toBe(20);
  });

  it("pans the others by the same share of the screen, in their own directions", () => {
    const moved = followed(move(view(10), view(10, [5, 3, 0])), front());
    expect(moved.centre.x).toBeCloseTo(10);
    expect(moved.centre.z).toBeCloseTo(6);
    expect(moved.centre.y).toBeCloseTo(0);
  });

  it("pans orthogonal views by the same model vector seen in their plane, so that the shared axis stays aligned", () => {
    const moved = followed(move(view(10), view(10, [5, 3, 0])), front([1, 0, 2]), true, true);
    expect(moved.centre.toArray().map((each) => Number(each.toFixed(9)))).toEqual([6, 0, 2]);
  });

  it("zooms orthogonal views about the same model point, whatever depth the source looks at", () => {
    const top = view(10, [0, 0, 50]);
    // Zoom by one half about model x = 4 seen in Top.
    const zoomed = { ...top, centre: new THREE.Vector3(2, 0, 50), half: 5 };
    const moved = followed(move(top, zoomed), front([0, 0, 0]), true, true);
    expect(moved.half).toBe(10);
    expect(moved.centre.x).toBeCloseTo(2);
    expect(moved.centre.z).toBeCloseTo(0);
  });

  it("turns the others by the same angle, keeping their centre", () => {
    const moved = followed(move(view(10), view(10, [1, 1, 1], 0.5), true), view(10, [2, 2, 2], 0.25));
    expect(moved.orientation.angleTo(view(10, [0, 0, 0], 0.75).orientation)).toBeCloseTo(0, 6);
    expect(moved.centre.toArray()).toEqual([2, 2, 2]);
  });

  it("follows a turn of a thousandth of a radian and leaves out the orbit displacement it came with", () => {
    const moved = followed(move(view(10), view(10, [0.3, -0.2, 0], 0.001), true), view(10, [2, 2, 2]));
    expect(moved.orientation.angleTo(view(10, [0, 0, 0], 0.001).orientation)).toBeCloseTo(0, 6);
    expect(moved.orientation.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.0009);
    expect(moved.centre.toArray()).toEqual([2, 2, 2]);
  });

  it("keeps the orientation of a view under Lock Rotations but follows pan and zoom", () => {
    const target = view(10, [0, 0, 0], 0.25);
    const turned = followed(move(view(10), view(10, [0, 0, 0], 0.5), true), target, false);
    expect(turned.orientation.angleTo(target.orientation)).toBeCloseTo(0, 6);
    const zoomed = followed(move(view(10), view(5, [2, 0, 0])), target, false);
    expect(zoomed.half).toBe(5);
    expect(zoomed.centre.lengthSq()).toBeGreaterThan(0);
  });
});
