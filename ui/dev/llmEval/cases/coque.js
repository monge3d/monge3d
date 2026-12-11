// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, faces, feature, parametric, sound, volume } from "../checks.js";

/** Box a b c open at the top, walls t inward: V = a b c - (a - 2t)(b - 2t)(c - t). */
export const box = (t) => 100 * 60 * 40 - (100 - 2 * t) * (60 - 2 * t) * (40 - t);

export default {
  id: "coque",
  prompt:
    "Crée une boîte de 100 x 60 x 40 mm puis évide-la par une coque d'épaisseur 3 mm vers l'intérieur, ouverte sur la face du dessus. L'épaisseur dans une expression nommée epaisseur.",
  checks: [bodies(1), sound(), volume(box(3)), faces(11), feature(/^shell$/), expressions({ epaisseur: 3 }), parametric("epaisseur", 5, box(5))],
  fake: [
    'await part.addExpression("epaisseur", "3", "length");',
    'const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 100, height: 60, corner: [0, 0] }] });',
    'const box = await part.addFeature("extrude", { sketch: s, end: 40 });',
    'await part.addFeature("shell", { faces: [`extrude:${box}:end`], thickness: "epaisseur" });',
  ].join("\n"),
};
