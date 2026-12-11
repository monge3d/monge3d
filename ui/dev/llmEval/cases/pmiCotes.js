// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { kept, pmi, pmiDimensions } from "../checks.js";

/** A plate 80 x 50 x 10 from the origin, a hole of 12 through its middle, the corner at x = 80, y = 50 rounded 5. */
export const PMI_PLATE = [
  'const b = await part.addFeature("block", { origin: [0, 0, 0], dx: 80, dy: 50, dz: 10 });',
  'await part.addFeature("cylinder", { point: [40, 25, -1], axis: { type: "datum", name: "Z" }, diameter: 12, height: 12, boolean: "subtract" });',
  'await part.addFeature("edgeBlend", { edges: [`edge(box:${b}:xmax|box:${b}:ymax)`], radius: 5 });',
].join("\n");

export default {
  id: "pmi-cotes",
  prompt: "Cote cette plaque en PMI : sa longueur de 80 avec une tolérance de ±0,1, le diamètre du trou et le rayon du coin arrondi.",
  start: PMI_PLATE,
  checks: [
    kept(),
    pmi(3, ["linear", "radial", "radial"]),
    pmiDimensions([
      { type: "linear", value: 80, deviation: 0.1 },
      { type: "radial", method: "diameter", value: 12 },
      { type: "radial", method: "radius", value: 5 },
    ]),
  ],
  fake: [
    'await part.addPmi("linear", { refs: [{ type: "face", name: "box:1:xmin" }, { type: "face", name: "box:1:xmax" }], tolerance: { type: "equalBilateral", upper: 0.1 } });',
    'await part.addPmi("radial", { refs: [{ type: "face", name: (await part.findFaces({ surface: ["cylinder"], radius: { min: 5.99, max: 6.01 } })).names[0] }] });',
    'await part.addPmi("radial", { refs: [{ type: "face", name: (await part.findFaces({ surface: ["cylinder"], radius: { min: 4.99, max: 5.01 } })).names[0] }], method: "radius" });',
  ].join("\n"),
};
