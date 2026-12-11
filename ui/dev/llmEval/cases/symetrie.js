// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, feature, parametric, sound, volume } from "../checks.js";

/** Block a b c and two bosses d high h: V = a b c + 2 pi/4 d^2 h. */
export const bossed = (h) => 100 * 50 * 10 + 2 * (Math.PI / 4) * 20 ** 2 * h;

export default {
  id: "symetrie",
  prompt:
    "Crée un bloc de 100 x 50 x 10 mm avec un bossage cylindrique Ø20 de 15 mm de haut sur le dessus, centré à 25 mm des bords en X et en Y, puis symétrise ce bossage par une fonction de symétrie par rapport au plan médian du bloc perpendiculaire à X. La hauteur du bossage dans une expression nommée hauteur.",
  checks: [bodies(1), sound(), volume(bossed(15)), feature(/mirror/i), expressions({ hauteur: 15 }), parametric("hauteur", 20, bossed(20))],
  fake: [
    'await part.addExpression("hauteur", "15", "length");',
    'const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 100, height: 50 }] });',
    'const block = await part.addFeature("extrude", { sketch: s, end: 10 });',
    'const b = await part.addProfileSketch({ plane: { type: "face", name: `extrude:${block}:end` }, shapes: [{ type: "circle", diameter: 20, center: [-25, 0] }] });',
    'const boss = await part.addFeature("extrude", { sketch: b, end: "hauteur", boolean: "unite" });',
    'await part.addFeature("mirrorFeature", { features: [boss], plane: { type: "datum", name: "YZ" } });',
  ].join("\n"),
};
