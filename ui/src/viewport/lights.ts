// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from "three";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import type { Rgb } from "../theme";

export type LightKind = "distant" | "point" | "spot" | "area";

export const LIGHT_KINDS: [LightKind, string][] = [
  ["distant", "Distant"],
  ["point", "Point"],
  ["spot", "Spot"],
  ["area", "Area"],
];

type Triple = [number, number, number];

/**
 * A user light of Studio, kept with the part (`lights.set`). Fixed to the observer, `position` and
 * `target` are in the view's axes (x right, y up, z towards the viewer) from the view centre;
 * fixed to the part, in the part's coordinates.
 */
export interface SceneLight {
  name: string;
  kind: LightKind;
  on: boolean;
  color: Rgb;
  /** 0 to 1. */
  intensity: number;
  fixed: "observer" | "part";
  position: Triple;
  target: Triple;
  /** Spot: the full angle of the cone, in degrees. */
  cone?: number;
  /** Area: the sides of the rectangle, facing the target. */
  width?: number;
  height?: number;
}

/**
 * The illuminance a distant light of intensity 1 gives, in three's units; the Studio key light gives
 * 1.5. Point, spot and area lights are scaled to give the same at their target.
 */
export const LIGHT_SCALE = 3;
const SPOT_PENUMBRA = 0.2;

/** A new light of `kind` named after those already there, over the view centre from the upper right, `span` away. */
export function newLight(kind: LightKind, kept: readonly SceneLight[], span: number): SceneLight {
  const label = LIGHT_KINDS.find(([each]) => each === kind)![1];
  let index = 1;
  while (kept.some(({ name }) => name.toLowerCase() === `${label} ${index}`.toLowerCase())) index++;
  const d = Math.max(span, 1);
  const light: SceneLight = { name: `${label} ${index}`, kind, on: true, color: [255, 255, 255], intensity: 0.6, fixed: "observer", position: [d, d, d], target: [0, 0, 0] };
  if (kind === "spot") light.cone = 40;
  if (kind === "area") [light.width, light.height] = [d / 2, d / 2];
  return light;
}

const triple = (value: unknown): value is Triple => Array.isArray(value) && value.length === 3 && value.every((k) => typeof k === "number" && Number.isFinite(k));

/** The lights the engine gave, those it would refuse left out. */
export function readLights(value: unknown): SceneLight[] {
  if (!Array.isArray(value)) return [];
  return value.filter((light): light is SceneLight => {
    if (!light || typeof light !== "object") return false;
    const { name, kind, on, color, intensity, fixed, position, target } = light as Record<string, unknown>;
    return typeof name === "string" && LIGHT_KINDS.some(([each]) => each === kind) && typeof on === "boolean" && triple(color) && typeof intensity === "number" && (fixed === "observer" || fixed === "part") && triple(position) && triple(target);
  });
}

/** Where the view stands: its centre and the camera's orientation, whose axes are the view's. */
export interface ViewFrame {
  centre: THREE.Vector3;
  orientation: THREE.Quaternion;
}

/** The light's position and target in the part's coordinates. */
export function placeLight(light: SceneLight, frame: ViewFrame): { position: THREE.Vector3; target: THREE.Vector3 } {
  const position = new THREE.Vector3(...light.position);
  const target = new THREE.Vector3(...light.target);
  if (light.fixed === "part") return { position, target };
  return { position: position.applyQuaternion(frame.orientation).add(frame.centre), target: target.applyQuaternion(frame.orientation).add(frame.centre) };
}

/**
 * three's intensity of the light: inverse square lights give at their target what a distant light of
 * the same intensity gives everywhere, so a light's intensity reads the same whatever the part's size.
 */
export function lightPower(light: SceneLight): number {
  const base = LIGHT_SCALE * light.intensity;
  if (light.kind === "distant") return base;
  const squared = light.position.reduce((sum, k, axis) => sum + (k - light.target[axis]!) ** 2, 0);
  if (light.kind === "area") return (base * squared) / Math.max((light.width ?? 1) * (light.height ?? 1), 1e-9);
  return base * squared;
}

let areaLightsReady = false;

/** The three lights of the lights switched on, each with its source; placed by `placeLights`. */
export function makeLights(lights: readonly SceneLight[]): { light: THREE.Light; source: SceneLight }[] {
  return lights
    .filter(({ on }) => on)
    .map((source) => {
      const colour = new THREE.Color(...source.color.map((k) => k / 255)).convertSRGBToLinear();
      const power = lightPower(source);
      let light: THREE.Light;
      if (source.kind === "distant") light = new THREE.DirectionalLight(colour, power);
      else if (source.kind === "point") light = new THREE.PointLight(colour, power, 0, 2);
      else if (source.kind === "spot") light = new THREE.SpotLight(colour, power, 0, THREE.MathUtils.degToRad((source.cone ?? 40) / 2), SPOT_PENUMBRA, 2);
      else {
        if (!areaLightsReady) RectAreaLightUniformsLib.init();
        areaLightsReady = true;
        light = new THREE.RectAreaLight(colour, power, source.width ?? 1, source.height ?? 1);
      }
      light.name = source.name;
      return { light, source };
    });
}

/** Puts each light where its source says, `frame` carrying those fixed to the observer. */
export function placeLights(made: readonly { light: THREE.Light; source: SceneLight }[], frame: ViewFrame): void {
  for (const { light, source } of made) {
    const { position, target } = placeLight(source, frame);
    light.position.copy(position);
    const aimed = light as THREE.DirectionalLight | THREE.SpotLight;
    if (aimed.target) {
      aimed.target.position.copy(target);
      aimed.target.updateMatrixWorld();
    } else light.lookAt(target);
    light.updateMatrixWorld();
  }
}
