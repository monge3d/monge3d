// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bendCount, bodies, extents, sheetThickness, sound, volume } from "../checks.js";

const R = 2;
const T = 2;
/** Outside 44 wide (40 inside), 25 high, 100 long: the web cut back by R + T under each bend, each side R + T shorter than its height. */
const VOLUME = ((44 - 2 * (R + T)) * T + 2 * (Math.PI / 4) * ((R + T) ** 2 - R ** 2) + 2 * (25 - R - T) * T) * 100;

export default {
  id: "tole-u",
  prompt: "Fais un profilé en U en tôle de 2 mm : 100 de long, 40 de largeur intérieure entre les ailes, ailes de 25 de haut hors tout, rayon de pliage intérieur 2.",
  checks: [bodies(1), sound(), sheetThickness(2), bendCount(2), volume(VOLUME), extents([[24.9, 25.1], [43.9, 44.1], [99.9, 100.1]])],
  fake: [
    "await part.setSheetMetalPreferences({ thickness: 2, radius: 2 });",
    "// The web outside: the inner width and both thicknesses.",
    'const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 44, height: 100, corner: [0, 0] }] });',
    'const tab = await part.addFeature("sheetTab", { sketch: s });',
    "for (const side of [102, 104])",
    '  await part.addFeature("sheetFlange", { edge: { type: "edge", name: `edge(tab:${tab}:end|tab:${tab}:side:${side})` }, length: 25, lengthReference: "outside" });',
  ].join("\n"),
};
