// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, extents, featuresAtMost, holes, kept, sound, volume } from "../checks.js";

/** L of legs 80 and 60 overall, thick t, 40 wide, its outer corner rounded R10, 3 holes 8 through a leg: V = (80 t + (60 - t) t) 40 - (1 - pi/4) 10^2 40 - 3 pi/4 8^2 t. */
export const bracket = (t) => (80 * t + (60 - t) * t) * 40 - (1 - Math.PI / 4) * 10 ** 2 * 40 - 3 * (Math.PI / 4) * 8 ** 2 * t;

export default {
  id: "epaisseur-partout",
  prompt: "Passe l'épaisseur de cette équerre de 5 à 6 mm sur les deux ailes, en gardant ses cotes hors tout.",
  start: [
    'const L = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "polygon", points: [[0, 0], [80, 0], [80, 5], [5, 5], [5, 60], [0, 60]] }] });',
    'const b = await part.addFeature("extrude", { sketch: L, end: 40 });',
    "// The outer corner, where the first side meets the last.",
    'await part.addFeature("edgeBlend", { edges: [`edge(extrude:${b}:side:101|extrude:${b}:side:106)`], radius: 10 });',
    'for (const x of [30, 60]) await part.addFeature("cylinder", { point: [x, -1, 20], axis: { type: "datum", name: "Y" }, diameter: 8, height: 10, boolean: "subtract" });',
    'await part.addFeature("cylinder", { point: [-1, 40, 20], axis: { type: "datum", name: "X" }, diameter: 8, height: 10, boolean: "subtract" });',
  ].join("\n"),
  checks: [
    bodies(1),
    sound(),
    volume(bracket(6)),
    extents({ x: [79.9, 80.1], y: [59.9, 60.1], z: [39.9, 40.1] }),
    holes(3, [7.9, 8.1]),
    featuresAtMost(/./, 6),
    kept([1]),
  ],
  fake: [
    'const sketch = (await part.features()).find((each) => each.type === "sketch");',
    "const params = JSON.parse(JSON.stringify(sketch.params));",
    "// The legs' inner sides are dimensioned once each from the origin: x of the vertical one, y of the horizontal one.",
    'for (const each of params.constraints) if ((each.type === "hdistance" || each.type === "vdistance") && Number(each.value) === 5) each.value = 6;',
    'for (const each of params.entities) if (each.type === "point") for (const axis of ["x", "y"]) if (each[axis] === 5) each[axis] = 6;',
    "await part.editFeature(sketch.id, params);",
  ].join("\n"),
};
