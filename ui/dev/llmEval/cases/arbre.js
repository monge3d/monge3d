// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, parametric, sound, volume } from "../checks.js";

/**
 * Shaft of radius R and length L, keyway of width w, length l, bottom at R - k from the axis:
 * V = pi R^2 L - l A, A = (w/2) sqrt(R^2 - w^2/4) + R^2 asin(w / 2R) - w (R - k), the circle's cap above the bottom.
 */
export function shaft(diameter) {
  const [R, w, k] = [diameter / 2, 8, 4];
  const cap = (w / 2) * Math.sqrt(R ** 2 - w ** 2 / 4) + R ** 2 * Math.asin(w / (2 * R)) - w * (R - k);
  return Math.PI * R ** 2 * 100 - 40 * cap;
}

export default {
  id: "arbre",
  prompt:
    "Crée un arbre Ø30 mm de longueur 100 mm avec une rainure de clavette à fond plat et extrémités droites : largeur 8 mm, profondeur 4 mm mesurée depuis la surface de l'arbre, longueur 40 mm, centrée sur la longueur. Le diamètre de l'arbre dans une expression nommée diametre ; la profondeur de la rainure doit rester 4 mm quand le diamètre change.",
  checks: [bodies(1), sound(), volume(shaft(30)), expressions({ diametre: 30 }), parametric("diametre", 40, shaft(40))],
  fake: [
    'await part.addExpression("diametre", "30", "length");',
    'const XY = { type: "datum", name: "XY" };',
    'const shaft = await part.addProfileSketch({ plane: XY, shapes: [{ type: "circle", diameter: "diametre" }] });',
    'await part.addFeature("extrude", { sketch: shaft, end: 100 });',
    "// The key way's bottom follows the surface; the rectangle reaches past it and is swept from 30 to 70 along the shaft.",
    'const key = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: 8, height: 10, corner: [-4, "diametre / 2 - 4"] }] });',
    'await part.addFeature("extrude", { sketch: key, start: 30, end: 70, boolean: "subtract" });',
  ].join("\n"),
};
