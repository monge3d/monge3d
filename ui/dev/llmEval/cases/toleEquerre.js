// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bendCount, bodies, extents, holes, holesAt, sheetThickness, sound, volume } from "../checks.js";

const R = 2;
const T = 2;
const HOLE = Math.PI * 9;
/** Base 60 and leg 30 outside, 40 wide: the base cut back by R + T under the bend, the leg R + T shorter than its height, a ring of radii R and R + T over a quarter turn. */
const VOLUME = ((60 - R - T) * 40 - HOLE) * T + (Math.PI / 4) * ((R + T) ** 2 - R ** 2) * 40 + ((30 - R - T) * 40 - HOLE) * T;

export default {
  id: "tole-equerre",
  prompt:
    "Fais une équerre en tôle de 2 mm, rayon de pliage intérieur 2 : une base de 60 x 40 posée sur XY depuis l'origine, pliée à 90° vers le haut sur son bord x = 60 en une aile de 30 de haut hors tout. Un trou Ø6 dans la base en (20, 20), un trou Ø6 dans l'aile, centré en largeur à 15 mm du bas.",
  checks: [bodies(1), sound(), sheetThickness(2), bendCount(1), volume(VOLUME), extents({ x: [59.9, 60.1], y: [39.9, 40.1], z: [29.9, 30.1] }), holes(2, [5.9, 6.1]), holesAt([[20, 20]], [5.9, 6.1])],
  fake: [
    "await part.setSheetMetalPreferences({ thickness: 2, radius: 2 });",
    'const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 60, height: 40, corner: [0, 0] }, { type: "circles", diameter: 6, at: [[20, 20]] }] });',
    'const tab = await part.addFeature("sheetTab", { sketch: s });',
    'await part.addFeature("sheetFlange", { edge: { type: "edge", name: `edge(tab:${tab}:end|tab:${tab}:side:102)` }, length: 30, lengthReference: "outside" });',
    'await part.addFeature("cylinder", { point: [50, 20, 15], axis: { type: "datum", name: "X" }, diameter: 6, height: 20, boolean: "subtract" });',
  ].join("\n"),
};
