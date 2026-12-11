// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, feature, parametric, sound, volume } from "../checks.js";

/**
 * Disc of radius 50 and width 20 with a bore b, less a V groove of opening 12 and depth 8 by Pappus:
 * V = pi (50^2 - (b/2)^2) 20 - 2 pi (50 - 8/3) (12 * 8 / 2), the triangle's centroid a third of its depth from the rim.
 */
export const pulley = (bore) => Math.PI * (50 ** 2 - (bore / 2) ** 2) * 20 - 2 * Math.PI * (50 - 8 / 3) * ((12 * 8) / 2);

export default {
  id: "poulie",
  prompt:
    "Crée une poulie par révolution d'un profil esquissé : diamètre extérieur 100 mm, largeur 20 mm, alésage Ø20, et une gorge en V centrée sur la largeur, ouverte de 12 mm à la jante et profonde de 8 mm. L'alésage dans une expression nommée alesage.",
  checks: [bodies(1), sound(), volume(pulley(20)), feature(/^revolve$/), expressions({ alesage: 20 }), parametric("alesage", 25, pulley(25))],
  fake: [
    'await part.addExpression("alesage", "20", "length");',
    'const half = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "polygon", points: [["alesage / 2", 0], [50, 0], [50, 4], [42, 10], [50, 16], [50, 20], ["alesage / 2", 20]] }] });',
    'await part.addFeature("revolve", { sketch: half, axis: { type: "datum", name: "Y" } });',
  ].join("\n"),
};
