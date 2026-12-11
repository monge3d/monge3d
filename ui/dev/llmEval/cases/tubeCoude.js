// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, extents, sound, volume } from "../checks.js";

/** A tube 10 by 6 along 50 straight, a quarter bend of mean radius 30 and 50 straight: pi (5^2 - 3^2) (100 + 15 pi), by Pappus for the bend. */
export default {
  id: "tube-coude",
  prompt: "Fais un tube coudé de diamètre extérieur 10 et intérieur 6 : 50 mm droit depuis l'origine le long de X, un coude à 90° de rayon moyen 30 vers +Y, puis 50 mm droit.",
  checks: [bodies(1), sound(), volume(Math.PI * 16 * (100 + 15 * Math.PI)), extents({ x: [84.9, 85.1], y: [84.9, 85.1], z: [9.9, 10.1] })],
  fake: [
    'const a = await part.addFeature("line", { points: [[0, 0, 0], [50, 0, 0]] });',
    'const b = await part.addFeature("arc", { type: "centre", center: [50, 30, 0], startPoint: [50, 0, 0], endPoint: [80, 30, 0] });',
    'const c = await part.addFeature("line", { points: [[80, 30, 0], [80, 80, 0]] });',
    'await part.addFeature("tube", { path: [a, b, c].map((id) => ({ type: "curve", id })), outerDiameter: 10, innerDiameter: 6 });',
  ].join("\n"),
};
