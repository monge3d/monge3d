// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { nearestOrthographic, orientationOf, quarterTurn, VIEW_ORIENTATIONS, type StandardView } from "./views";

const towards = (view: StandardView) => new Vector3(0, 0, 1).applyQuaternion(orientationOf(VIEW_ORIENTATIONS[view]));

describe("named views", () => {
  it("looks from the conventional side", () => {
    const expected: [StandardView, [number, number, number]][] = [["top", [0, 0, 1]], ["front", [0, -1, 0]], ["right", [1, 0, 0]], ["back", [0, 1, 0]], ["left", [-1, 0, 0]], ["bottom", [0, 0, -1]]];
    for (const [view, normal] of expected) expect(towards(view).distanceTo(new Vector3(...normal))).toBeCloseTo(0);
    expect(towards("isometric").distanceTo(new Vector3(1, -1, 1).normalize())).toBeCloseTo(0);
    expect(towards("trimetric").distanceTo(new Vector3(0.433, -0.75, 0.5))).toBeCloseTo(0, 3);
  });

  it("snaps to the nearest orthographic view, never to trimetric, and turns a quarter turn when asked again", () => {
    const nearTop = orientationOf(VIEW_ORIENTATIONS.top).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.2));
    const snapped = nearestOrthographic(nearTop);
    expect(snapped.angleTo(orientationOf(VIEW_ORIENTATIONS.top))).toBeCloseTo(0);
    expect(nearestOrthographic(orientationOf(VIEW_ORIENTATIONS.trimetric)).angleTo(orientationOf(VIEW_ORIENTATIONS.front))).toBeCloseTo(0);
    // After the quarter turn, what pointed right on screen points up: the model turned counter-clockwise.
    const turned = quarterTurn(snapped);
    expect(new Vector3(1, 0, 0).applyQuaternion(turned.clone().invert()).y).toBeCloseTo(1);
  });
});
