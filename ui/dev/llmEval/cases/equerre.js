// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, faces, parametric, sound, volume } from "../checks.js";

/** L of legs a and b overall, thickness t, width w, inner fillet r: V = (a t + (b - t) t + (1 - pi/4) r^2) w. */
export const bracket = (r) => (80 * 8 + (60 - 8) * 8 + (1 - Math.PI / 4) * r ** 2) * 50;

export default {
  id: "equerre",
  prompt:
    "Crée une équerre en L : aile horizontale de 80 mm et aile verticale de 60 mm de haut (cotes hors tout), épaisseur 8 mm, largeur 50 mm, avec un congé intérieur R6 dans l'angle. Mets l'épaisseur et le rayon du congé dans des expressions nommées epaisseur et rayon.",
  checks: [bodies(1), sound(), volume(bracket(6)), faces(9), expressions({ epaisseur: 8, rayon: 6 }), parametric("rayon", 3, bracket(3))],
  fake: [
    'await part.addExpression("epaisseur", "8", "length");',
    'await part.addExpression("rayon", "6", "length");',
    'const L = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "polygon", points: [[0, 0], [80, 0], [80, "epaisseur"], ["epaisseur", "epaisseur"], ["epaisseur", 60], [0, 60]] }] });',
    'const bracket = await part.addFeature("extrude", { sketch: L, end: 50 });',
    "// The inner corner is the 4th point: sides 103 and 104 meet there.",
    'await part.addFeature("edgeBlend", { edges: [`edge(extrude:${bracket}:side:103|extrude:${bracket}:side:104)`], radius: "rayon" });',
  ].join("\n"),
};
