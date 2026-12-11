// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, extents, feature, parametric, sound, volume } from "../checks.js";

/** A ring chamfer c x 45 degrees at radius R by Pappus: the triangle c^2/2 turned at R - c/3. */
const chamfer = (R, c) => 2 * Math.PI * (R - c / 3) * (c ** 2 / 2);

/**
 * Journals 40 x 60 then 30 x 50, both ends chamfered 1, a keyway l long, 8 wide, its bottom 4 below the surface
 * of the 30: V = pi 20^2 60 + pi 15^2 50 - the chamfers - l A, A the section of the keyway as in the shaft case.
 */
export function stepped(l) {
  const [R, w, k] = [15, 8, 4];
  const section = (w / 2) * Math.sqrt(R ** 2 - w ** 2 / 4) + R ** 2 * Math.asin(w / (2 * R)) - w * (R - k);
  return Math.PI * 20 ** 2 * 60 + Math.PI * 15 ** 2 * 50 - chamfer(20, 1) - chamfer(15, 1) - l * section;
}

export default {
  id: "arbre-etage",
  prompt:
    "Crée un arbre étagé : une portée Ø40 de 60 mm de long suivie d'une portée Ø30 de 50 mm, un chanfrein 1 x 45° à chacune des deux extrémités, et sur la portée Ø30 une rainure de clavette à fond plat et bouts droits : largeur 8 mm, profondeur 4 mm mesurée depuis la surface, longueur 30 mm, centrée sur la longueur de la portée. La longueur de la rainure dans une expression nommée rainure ; la rainure reste centrée sur la portée quand elle change.",
  checks: [
    bodies(1),
    sound(),
    volume(stepped(30)),
    extents([[39.9, 40.1], [39.9, 40.1], [109.9, 110.1]]),
    feature(/^chamfer$/),
    expressions({ rainure: 30 }),
    parametric("rainure", 20, stepped(20)),
  ],
  fake: [
    'await part.addExpression("rainure", "30", "length");',
    'const XY = { type: "datum", name: "XY" };',
    'const big = await part.addProfileSketch({ plane: XY, shapes: [{ type: "circle", diameter: 40 }] });',
    'const a = await part.addFeature("extrude", { sketch: big, end: 60 });',
    'const small = await part.addProfileSketch({ plane: { type: "face", name: `extrude:${a}:end` }, shapes: [{ type: "circle", diameter: 30 }] });',
    'const b = await part.addFeature("extrude", { sketch: small, end: 50, boolean: "unite" });',
    'await part.addFeature("chamfer", { edges: [`edge(extrude:${a}:side:101|extrude:${a}:start)`, `edge(extrude:${b}:end|extrude:${b}:side:101)`], distance: 1 });',
    "// The keyway's section reaches past the surface; it is swept along the shaft about the middle of the 30, at 85.",
    'const key = await part.addProfileSketch({ plane: XY, shapes: [{ type: "rectangle", width: 8, height: 10, corner: [-4, 11] }] });',
    'await part.addFeature("extrude", { sketch: key, start: "85 - rainure / 2", end: "85 + rainure / 2", boolean: "subtract" });',
  ].join("\n"),
};
