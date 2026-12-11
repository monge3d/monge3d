// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, faces, linked, sound, volume } from "../checks.js";

/** Plate 120 x 80 x 8, nx by ny holes 6 through: V = 120 80 8 - nx ny pi/4 6^2 8; 6 faces and one per hole. */
export const grid = (nx, ny) => 120 * 80 * 8 - nx * ny * (Math.PI / 4) * 6 ** 2 * 8;

export default {
  id: "grille-trous",
  prompt:
    "Crée une platine de 120 x 80 mm, épaisseur 8, percée d'une grille de 4 x 3 trous débouchants Ø6, le premier à 15 mm des deux bords, la grille couvrant la platine à 15 mm des bords. Les nombres de trous dans des expressions nommées nx (le long des 120) et ny : en les changeant, la grille doit suivre.",
  checks: [
    bodies(1),
    sound(),
    volume(grid(4, 3)),
    faces(6 + 12),
    expressions({ nx: 4, ny: 3 }),
    linked("nx", 5, { solids: 1, faces: 6 + 15, volume: grid(5, 3) }),
    linked("ny", 4, { solids: 1, faces: 6 + 16, volume: grid(4, 4) }),
  ],
  fake: [
    'await part.addExpression("nx", "4");',
    'await part.addExpression("ny", "3");',
    'await part.addExpression("e", "15", "length");',
    'const plate = await part.addFeature("block", { dx: 120, dy: 80, dz: 8 });',
    'const at = await part.addProfileSketch({ plane: { type: "face", name: `box:${plate}:zmax` }, shapes: [{ type: "points", at: [["e", "e"]] }] });',
    'const hole = await part.addFeature("hole", { sketch: at, diameter: 6, depthLimit: "throughBody" });',
    'await part.addFeature("pattern", { features: [hole], layout: "linear",',
    '  direction1: { direction: { type: "datum", name: "X" }, count: "nx", pitch: "(120 - 2 * e) / (nx - 1)" },',
    '  direction2: { direction: { type: "datum", name: "Y" }, count: "ny", pitch: "(80 - 2 * e) / (ny - 1)" } });',
  ].join("\n"),
};
