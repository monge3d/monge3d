// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bendCount, bodies, extents, flatBlank, sheetThickness, sound } from "../checks.js";

/** Each side of the blank past the base: the bend's flat length (R + 0.33 T) pi / 2, then the side 19 - (R + T) high. */
const SIDE = (2 + 0.33 * 2) * (Math.PI / 2) + 15;
/** An outside size less R + T at each end, plus a side at each end. */
const blank = (outside) => outside - 8 + 2 * SIDE;

export default {
  id: "tole-bac",
  prompt: "Fais un bac en tôle de 2 mm, rayon de pliage intérieur 2 : 108 x 68 hors tout, 19 de haut hors tout, ses quatre bords relevés à 90°, avec un dégagement carré de 3 à chaque coin du fond.",
  checks: [
    bodies(1),
    sound(),
    sheetThickness(2),
    bendCount(4),
    extents([[18.9, 19.1], [67.9, 68.1], [107.9, 108.1]]),
    flatBlank([
      [blank(68) - 0.3, blank(68) + 0.3],
      [blank(108) - 0.3, blank(108) + 0.3],
    ]),
  ],
  fake: [
    "await part.setSheetMetalPreferences({ thickness: 2, radius: 2 });",
    "const notched = [[3, 0], [97, 0], [97, 3], [100, 3], [100, 57], [97, 57], [97, 60], [3, 60], [3, 57], [0, 57], [0, 3], [3, 3]];",
    'const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "polygon", points: notched }] });',
    'const tab = await part.addFeature("sheetTab", { sketch: s });',
    "for (const side of [101, 104, 107, 110])",
    '  await part.addFeature("sheetFlange", { edge: { type: "edge", name: `edge(tab:${tab}:end|tab:${tab}:side:${side})` }, length: 15, lengthReference: "web", inset: "bendOutside" });',
  ].join("\n"),
};
