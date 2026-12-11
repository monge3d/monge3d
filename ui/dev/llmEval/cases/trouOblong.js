// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, featuresAtMost, holes, holesAt, kept, sound, volume } from "../checks.js";

/** Plate 100 x 50 x 8, two holes 6, a slot 10 wide of centres 30 apart through: V = (100 50 - 2 pi/4 6^2 - (30 10 + pi 5^2)) 8. */
export const plate = (100 * 50 - 2 * (Math.PI / 4) * 6 ** 2 - (30 * 10 + Math.PI * 5 ** 2)) * 8;

export default {
  id: "trou-oblong",
  prompt: "Remplace le trou central Ø10 par une boutonnière de 10 mm de large et de 30 mm d'entraxe, horizontale selon X, au même centre, débouchante.",
  start: [
    'await part.addFeature("block", { dx: 100, dy: 50, dz: 8 });',
    'const XY = { type: "datum", name: "XY" };',
    'const middle = await part.addProfileSketch({ plane: XY, shapes: [{ type: "points", at: [[50, 25]] }] });',
    'await part.addFeature("hole", { sketch: middle, diameter: 10, depthLimit: "throughBody" });',
    'const ends = await part.addProfileSketch({ plane: XY, shapes: [{ type: "points", at: [[15, 25], [85, 25]] }] });',
    'await part.addFeature("hole", { sketch: ends, diameter: 6, depthLimit: "throughBody" });',
  ].join("\n"),
  checks: [
    bodies(1),
    sound(),
    volume(plate),
    holes(0, [9.9, 10.1]),
    holes(2, [5.9, 6.1]),
    // The ends of a slot along X, their axes 15 mm each side of the centre.
    holesAt([[35, 25], [65, 25]], [9.9, 10.1], { whole: false }),
    featuresAtMost(/^hole$/, 1),
    kept([2, 3]),
  ],
  fake: [
    "await part.removeFeature(3);",
    "await part.removeFeature(2);",
    'const slot = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "slot", length: 30, width: 10, center: [50, 25] }] });',
    'await part.addFeature("extrude", { sketch: slot, end: { type: "throughAll" }, boolean: "subtract" });',
  ].join("\n"),
};
