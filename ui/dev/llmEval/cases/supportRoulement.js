// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, extents, flexible, holes, sound } from "../checks.js";

/**
 * The shape is the model's choice. What holds whatever it is: one valid body, a seat of the bearing's outer
 * diameter 47, two holes for M8, tapped (6.8) or clearance (8.4 to 9.5), a body at least as wide as the bearing (14)
 * and around its seat (over 50 the two other ways), and expressions that move it without breaking it.
 */
export default {
  id: "support-roulement",
  prompt: "Il me faut un support pour un roulement 6204 (Ø47 extérieur, 14 de large), à fixer sur une table par 2 vis M8.",
  checks: [bodies(1), sound(), holes(1, [46.9, 47.1]), holes(2, [6.7, 9.5]), extents([[14, 100], [50, 250], [50, 250]]), flexible()],
  fake: [
    'await part.addExpression("longueur", "120", "length");',
    'await part.addExpression("axe", "45", "length");',
    'const Y = { type: "datum", name: "Y" };',
    'await part.addFeature("block", { origin: ["-longueur / 2", 0, 0], dx: "longueur", dy: 20, dz: 15 });',
    'await part.addFeature("cylinder", { point: [0, 0, "axe"], axis: Y, diameter: 70, height: 20, boolean: "unite" });',
    'await part.addFeature("cylinder", { point: [0, -1, "axe"], axis: Y, diameter: 47, height: 22, boolean: "subtract" });',
    'for (const x of ["12 - longueur / 2", "longueur / 2 - 12"]) await part.addFeature("cylinder", { point: [x, 10, -1], diameter: 9, height: 17, boolean: "subtract" });',
  ].join("\n"),
};
