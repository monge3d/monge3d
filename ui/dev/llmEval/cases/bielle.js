// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, parametric, sound, volumeBetween } from "../checks.js";

const [bigBoss, smallBoss, bigBore, smallBore, web] = [40, 24, 20, 12, 16];

/**
 * The web's shape is the model's choice, so the volume is bounded, thickness e, centre distance d:
 * low = (two annuli + the web between the bosses, d - R - r long) * e, high = (convex hull of the bosses - bores) * e,
 * hull = L (R + r) + R^2 (pi/2 + a) + r^2 (pi/2 - a), a = asin((R - r) / d), L = sqrt(d^2 - (R - r)^2).
 */
export function bounds(d, e) {
  const [R, r] = [bigBoss / 2, smallBoss / 2];
  const bores = (Math.PI / 4) * (bigBore ** 2 + smallBore ** 2);
  const annuli = (Math.PI / 4) * (bigBoss ** 2 + smallBoss ** 2) - bores;
  const a = Math.asin((R - r) / d);
  const hull = Math.sqrt(d ** 2 - (R - r) ** 2) * (R + r) + R ** 2 * (Math.PI / 2 + a) + r ** 2 * (Math.PI / 2 - a);
  return [(annuli + (d - R - r) * web) * e * 0.995, (hull - bores) * e * 1.005];
}

export default {
  id: "bielle",
  prompt:
    "Crée une bielle paramétrique : entraxe 120 mm entre un alésage Ø20 (tête) et un alésage Ø12 (pied), bossages Ø40 et Ø24, épaisseur 10 mm, les deux bossages reliés par une âme de largeur 16 mm et de même épaisseur. Mets l'entraxe et l'épaisseur dans des expressions nommées entraxe et epaisseur.",
  checks: [
    bodies(1),
    sound(),
    volumeBetween(...bounds(120, 10)),
    expressions({ entraxe: 120, epaisseur: 10 }),
    parametric("entraxe", 150, bounds(150, 10)),
    parametric("epaisseur", 12, bounds(120, 12)),
  ],
  fake: [
    'await part.addExpression("entraxe", "120", "length");',
    'await part.addExpression("epaisseur", "10", "length");',
    'const XY = { type: "datum", name: "XY" };',
    'const web = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: "entraxe", height: 16, center: ["entraxe / 2", 0] }] });',
    'await part.addFeature("extrude", { sketch: web, end: "epaisseur" });',
    'const head = await part.addProfileSketch({ plane: XY, shapes: [{ type: "circle", diameter: 40 }] });',
    'await part.addFeature("extrude", { sketch: head, end: "epaisseur", boolean: "unite" });',
    'const foot = await part.addProfileSketch({ plane: XY, shapes: [{ type: "circle", diameter: 24, center: ["entraxe", 0] }] });',
    'await part.addFeature("extrude", { sketch: foot, end: "epaisseur", boolean: "unite" });',
    'const bores = await part.addProfileSketch({ plane: XY, shapes: [{ type: "circle", diameter: 20 }, { type: "circle", diameter: 12, center: ["entraxe", 0] }] });',
    'await part.addFeature("extrude", { sketch: bores, end: { type: "throughAll" }, boolean: "subtract" });',
  ].join("\n"),
};
