// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, extents, feature, holes, kept, sound, volume } from "../checks.js";

/**
 * Plate 100 x 60 x 10, two holes 8, a boss 40 x 30 x 15 on it, the 4 edges of the boss's top rounded r. Each edge
 * removes (1 - pi/4) r^2 along its length; at a corner, where the vertical edge stays sharp, the two fillets meet
 * on the solid of two crossed cylinders, an eighth of which, 2 r^3 / 3, stays of the corner's cube r^3:
 * V = start - (1 - pi/4) r^2 (2 40 + 2 30) + 4 (2 (1 - pi/4) r^3 - r^3 / 3).
 */
export const rounded = (r) =>
  100 * 60 * 10 + 40 * 30 * 15 - 2 * (Math.PI / 4) * 8 ** 2 * 10 - (1 - Math.PI / 4) * r ** 2 * (2 * 40 + 2 * 30) + 4 * (2 * (1 - Math.PI / 4) * r ** 3 - r ** 3 / 3);

export default {
  id: "conge-face",
  prompt: "Arrondis en R3 les arêtes de la face du dessus du bossage.",
  start: [
    'await part.addFeature("block", { origin: [-50, -30, 0], dx: 100, dy: 60, dz: 10 });',
    'await part.addFeature("block", { origin: [-20, -15, 10], dx: 40, dy: 30, dz: 15, boolean: "unite" });',
    'for (const x of [-38, 38]) await part.addFeature("cylinder", { point: [x, 0, -1], diameter: 8, height: 12, boolean: "subtract" });',
  ].join("\n"),
  checks: [
    bodies(1),
    sound(),
    volume(rounded(3)),
    extents({ x: [99.9, 100.1], y: [59.9, 60.1], z: [24.9, 25.1] }),
    holes(2, [7.9, 8.1]),
    feature(/^edgeBlend$/),
    kept(),
  ],
  fake: 'await part.addFeature("edgeBlend", { edges: (await part.names()).edges.filter((name) => name.includes("box:2:zmax")), radius: 3 });',
};
