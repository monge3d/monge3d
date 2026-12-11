// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, extents, flexible, holes, sound, volumeBetween } from "../checks.js";

/**
 * Sizes and thickness are the model's choice. What holds whatever they are: one valid body about as wide as the
 * profile's face, legs of 20 to 120, four holes for M6, tapped (5) or clearance (6.4 to 7), and expressions that
 * move the part without breaking it. Volume: from a 20 wide L of 20 legs 3 thick, 2.2 cm3 less its holes, to 50 x
 * 120 x 120 legs 8 thick with a gusset, under 100 cm3.
 */
export default {
  id: "equerre-profile",
  prompt: "Fais-moi une équerre de fixation pour un profilé de 40, 4 trous M6.",
  checks: [
    bodies(1),
    sound(),
    extents([[15, 50], [20, 120], [20, 120]]),
    holes(4, [4.9, 7]),
    volumeBetween(1500, 100000),
    flexible(),
  ],
  fake: [
    'await part.addExpression("largeur", "40", "length");',
    'await part.addExpression("aile", "40", "length");',
    'await part.addExpression("ep", "4", "length");',
    'const L = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "polygon", points: [[0, 0], ["aile", 0], ["aile", "ep"], ["ep", "ep"], ["ep", "aile"], [0, "aile"]] }] });',
    'await part.addFeature("extrude", { sketch: L, end: "largeur" });',
    'for (const z of ["largeur / 4", "3 * largeur / 4"]) {',
    '  await part.addFeature("cylinder", { point: ["aile / 2 + ep / 2", -1, z], axis: { type: "datum", name: "Y" }, diameter: 6.6, height: "ep + 2", boolean: "subtract" });',
    '  await part.addFeature("cylinder", { point: [-1, "aile / 2 + ep / 2", z], axis: { type: "datum", name: "X" }, diameter: 6.6, height: "ep + 2", boolean: "subtract" });',
    "}",
  ].join("\n"),
};
