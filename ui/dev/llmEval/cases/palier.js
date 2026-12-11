// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, extents, holes, parametric, sound, volume } from "../checks.js";

/**
 * Plate 120 x 60 thick t, its 4 vertical edges rounded R8, 4 holes 9; a boss 50 high 40 on it, bored b through
 * both: V = (120 * 60 - 4 (1 - pi/4) 8^2 - 4 pi/4 9^2) t + pi/4 50^2 40 - pi/4 b^2 (t + 40).
 */
export const housing = (t, b) => (120 * 60 - 4 * (1 - Math.PI / 4) * 8 ** 2 - 4 * (Math.PI / 4) * 9 ** 2) * t + (Math.PI / 4) * 50 ** 2 * 40 - (Math.PI / 4) * b ** 2 * (t + 40);

export default {
  id: "palier",
  prompt:
    "Crée un corps de palier : une semelle de 120 x 60 mm, épaisseur 12 mm, centrée sur l'origine, ses 4 arêtes verticales arrondies R8, avec 4 trous débouchants Ø9 à 15 mm des bords ; au centre, posé sur la semelle, un bossage cylindrique Ø50 de 40 mm de haut, alésé Ø30 de part en part à travers bossage et semelle. L'épaisseur de la semelle et le diamètre de l'alésage dans des expressions nommées epaisseur et alesage ; le bossage reste posé sur la semelle quand l'épaisseur change.",
  checks: [
    bodies(1),
    sound(),
    volume(housing(12, 30)),
    extents([[51.9, 52.1], [59.9, 60.1], [119.9, 120.1]]),
    holes(4, [8.9, 9.1]),
    holes(1, [29.9, 30.1]),
    expressions({ epaisseur: 12, alesage: 30 }),
    parametric("epaisseur", 15, housing(15, 30)),
    parametric("alesage", 35, housing(12, 35)),
  ],
  fake: [
    'await part.addExpression("epaisseur", "12", "length");',
    'await part.addExpression("alesage", "30", "length");',
    'const XY = { type: "datum", name: "XY" };',
    'const s = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: 120, height: 60 }] });',
    'const plate = await part.addFeature("extrude", { sketch: s, end: "epaisseur" });',
    "const side = (a, b) => `edge(extrude:${plate}:side:${a}|extrude:${plate}:side:${b})`;",
    'await part.addFeature("edgeBlend", { edges: [side(101, 102), side(102, 103), side(103, 104), side(101, 104)], radius: 8 });',
    'const p = await part.addProfileSketch({ plane: XY, shapes: [{ type: "points", at: [[-45, -15], [45, -15], [45, 15], [-45, 15]] }] });',
    'await part.addFeature("hole", { sketch: p, diameter: 9, depthLimit: "throughBody" });',
    'const b = await part.addProfileSketch({ plane: { type: "face", name: `extrude:${plate}:end` }, shapes: [{ type: "circle", diameter: 50 }] });',
    'await part.addFeature("extrude", { sketch: b, end: 40, boolean: "unite" });',
    'const c = await part.addProfileSketch({ plane: XY, shapes: [{ type: "circle", diameter: "alesage" }] });',
    'await part.addFeature("extrude", { sketch: c, end: { type: "throughAll" }, boolean: "subtract" });',
  ].join("\n"),
};
