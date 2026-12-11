// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, extents, feature, holes, parametric, sound, volume } from "../checks.js";

/**
 * Box 100 x 70 x h shelled 2.5 open at the top; a step of half the wall, 3 deep, inside its rim; 4 bosses 8 from the
 * floor (2.5) to the step (h - 3), each drilled 3 from the bottom face to its top:
 * V = 100 70 h - 95 65 (h - 2.5) - (97.5 67.5 - 95 65) 3 + 4 pi 4^2 (h - 5.5) - 4 pi 1.5^2 (h - 3).
 */
export const box = (h) =>
  100 * 70 * h - 95 * 65 * (h - 2.5) - (97.5 * 67.5 - 95 * 65) * 3 + 4 * Math.PI * 4 ** 2 * (h - 5.5) - 4 * Math.PI * 1.5 ** 2 * (h - 3);

export default {
  id: "boitier",
  prompt:
    "Crée un boîtier : un bloc de 100 x 70 x 40 mm évidé par une coque de 2,5 mm vers l'intérieur, ouvert sur le dessus. En haut des parois, côté intérieur, un épaulement pour le couvercle : la moitié de l'épaisseur de paroi enlevée sur 3 mm de profondeur. Dans les 4 coins intérieurs, un bossage cylindrique Ø8 dont l'axe est à 7,5 mm des deux faces extérieures voisines, du fond jusqu'au niveau de l'épaulement, percé Ø3 de part en part, fond compris. La hauteur du boîtier dans une expression nommée hauteur ; l'épaulement et les bossages suivent la hauteur.",
  checks: [
    bodies(1),
    sound(),
    volume(box(40)),
    extents([[39.9, 40.1], [69.9, 70.1], [99.9, 100.1]]),
    holes(4, [2.9, 3.1]),
    feature(/^shell$/),
    expressions({ hauteur: 40 }),
    parametric("hauteur", 50, box(50)),
  ],
  fake: [
    'await part.addExpression("hauteur", "40", "length");',
    'const block = await part.addFeature("block", { dx: 100, dy: 70, dz: "hauteur" });',
    'await part.addFeature("shell", { faces: [`box:${block}:zmax`], thickness: 2.5 });',
    'await part.addFeature("block", { origin: [1.25, 1.25, "hauteur - 3"], dx: 97.5, dy: 67.5, dz: 4, boolean: "subtract" });',
    "const corners = [[7.5, 7.5], [92.5, 7.5], [92.5, 62.5], [7.5, 62.5]];",
    "// Each boss starts inside the floor, so that it is united to it, and stops at the step.",
    'for (const [x, y] of corners) await part.addFeature("cylinder", { point: [x, y, 2], diameter: 8, height: "hauteur - 5", boolean: "unite" });',
    'for (const [x, y] of corners) await part.addFeature("cylinder", { point: [x, y, -1], diameter: 3, height: "hauteur - 1", boolean: "subtract" });',
  ].join("\n"),
};
