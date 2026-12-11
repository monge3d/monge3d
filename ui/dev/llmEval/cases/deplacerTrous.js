// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, feature, featuresAtMost, holes, holesAt, kept, sound, volume } from "../checks.js";

const plate = 150 * 100 * 10 - 4 * (Math.PI / 4) * 10 ** 2 * 10;

/** The 4 holes of the start, at 25 + 100 i, 20 + 60 j, moved 10 along X. */
const moved = [[35, 20], [135, 20], [35, 80], [135, 80]];

export default {
  id: "deplacer-trous",
  prompt: "Décale les quatre trous de 10 mm vers les X positifs, sans rien changer d'autre.",
  start: [
    'await part.addFeature("block", { dx: 150, dy: 100, dz: 10 });',
    'const p = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "points", at: [[25, 20]] }] });',
    'const hole = await part.addFeature("hole", { sketch: p, diameter: 10, depthLimit: "throughBody" });',
    'await part.addFeature("pattern", { features: [hole], layout: "linear", direction1: { direction: { type: "datum", name: "X" }, count: 2, pitch: 100 }, direction2: { direction: { type: "datum", name: "Y" }, count: 2, pitch: 60 } });',
  ].join("\n"),
  checks: [
    bodies(1),
    sound(),
    volume(plate),
    holes(4, [9.9, 10.1]),
    holesAt(moved, [9.9, 10.1]),
    feature(/^pattern$/),
    featuresAtMost(/^(hole|cylinder|extrude|block)$/, 2),
    // The sketch of the first hole, the hole and its pattern may be edited or made again; the plate stays.
    kept([2, 3, 4]),
  ],
  fake: [
    'const sketch = (await part.features()).find((each) => each.type === "sketch");',
    "const params = JSON.parse(JSON.stringify(sketch.params));",
    'for (const each of params.constraints) if (each.type === "hdistance") each.value = 35;',
    'for (const each of params.entities) if (each.type === "point") each.x = 35;',
    "await part.editFeature(sketch.id, params);",
  ].join("\n"),
};
