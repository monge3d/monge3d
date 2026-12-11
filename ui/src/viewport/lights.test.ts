// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { LIGHT_SCALE, lightPower, makeLights, newLight, placeLight, placeLights, readLights, type SceneLight } from "./lights";

const spot: SceneLight = { name: "Spot 1", kind: "spot", on: true, color: [255, 255, 255], intensity: 0.5, fixed: "part", position: [0, 0, 100], target: [0, 0, 0], cone: 40 };

describe("user lights", () => {
  it("names a new light after those kept and stands it over the view centre", () => {
    const first = newLight("spot", [], 50);
    expect(first).toMatchObject({ name: "Spot 1", kind: "spot", on: true, fixed: "observer", position: [50, 50, 50], target: [0, 0, 0], cone: 40 });
    expect(newLight("spot", [first, { ...first, name: "spot 2" }], 50).name).toBe("Spot 3");
    expect(newLight("area", [], 80)).toMatchObject({ name: "Area 1", width: 40, height: 40 });
    expect(newLight("distant", [], 80).cone).toBeUndefined();
  });

  it("keeps only the lights it can read", () => {
    expect(readLights([spot, { ...spot, kind: "ambient" }, { ...spot, color: [1, 2] }, null])).toEqual([spot]);
    expect(readLights("lights")).toEqual([]);
  });

  it("places a light fixed to the observer in the view's axes, from the view centre", () => {
    const frame = { centre: new THREE.Vector3(10, 20, 30), orientation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2) };
    const placed = placeLight({ ...spot, fixed: "observer", position: [1, 0, 0], target: [0, 0, 0] }, frame);
    expect(placed.position.x).toBeCloseTo(10);
    expect(placed.position.y).toBeCloseTo(21);
    expect(placed.position.z).toBeCloseTo(30);
    expect(placed.target.toArray()).toEqual([10, 20, 30]);
    expect(placeLight(spot, frame).position.toArray()).toEqual([0, 0, 100]);
  });

  it("gives at the target of an inverse square light what a distant light of the same intensity gives", () => {
    expect(lightPower({ ...spot, kind: "distant" })).toBeCloseTo(LIGHT_SCALE * 0.5);
    // Intensity over distance squared, three's point and spot lights with a decay of 2.
    expect(lightPower(spot) / 100 ** 2).toBeCloseTo(LIGHT_SCALE * 0.5);
    expect(lightPower({ ...spot, kind: "point", position: [30, 40, 0] }) / 50 ** 2).toBeCloseTo(LIGHT_SCALE * 0.5);
    // A small rectangle facing its target: luminance times area over distance squared.
    expect((lightPower({ ...spot, kind: "area", width: 10, height: 20 }) * 200) / 100 ** 2).toBeCloseTo(LIGHT_SCALE * 0.5);
  });

  it("makes the lights switched on, aimed at their targets", () => {
    const made = makeLights([spot, { ...spot, name: "Off", on: false }, { ...spot, name: "Sun", kind: "distant", position: [0, 0, 1] }]);
    expect(made.map(({ light }) => light.type)).toEqual(["SpotLight", "DirectionalLight"]);
    placeLights(made, { centre: new THREE.Vector3(), orientation: new THREE.Quaternion() });
    const light = made[0]!.light as THREE.SpotLight;
    expect(light.angle).toBeCloseTo(THREE.MathUtils.degToRad(20));
    expect(light.decay).toBe(2);
    expect(light.position.toArray()).toEqual([0, 0, 100]);
    expect(light.target.position.toArray()).toEqual([0, 0, 0]);
  });
});
