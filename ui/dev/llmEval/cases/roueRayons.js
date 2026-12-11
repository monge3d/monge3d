// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, linked, sound, volume } from "../checks.js";

/** Hub r 15 w 10, rim 100 to 106 w 10, n spokes d 3 from hub to rim: V = pi w (15^2 + 106^2 - 100^2) + n pi 1.5^2 85. */
export const wheel = (n) => Math.PI * 10 * (15 ** 2 + 106 ** 2 - 100 ** 2) + n * Math.PI * 1.5 ** 2 * 85;

export default {
  id: "roue-rayons",
  prompt:
    "Crée une roue à rayons paramétrique, axe Y : moyeu Ø30 épaisseur 10, jante en anneau de rayon intérieur 100, largeur radiale 6, épaisseur 10, et 16 rayons Ø3 du centre à la jante, à mi-épaisseur. Le nombre de rayons dans une expression nommée N : en la changeant, la roue doit suivre.",
  checks: [bodies(1), sound(), volume(wheel(16)), expressions({ N: 16 }), linked("N", 12, { solids: 1, volume: wheel(12) })],
  fake: [
    'await part.addExpression("R", "100", "length");',
    'await part.addExpression("t", "6", "length");',
    'await part.addExpression("w", "10", "length");',
    'await part.addExpression("N", "16");',
    'const Y = { type: "datum", name: "Y" };',
    'await part.addFeature("cylinder", { point: [0, 0, 0], axis: Y, diameter: 30, height: "w" });',
    'const spoke = await part.addFeature("cylinder", { point: [0, "w / 2", 0], axis: { type: "datum", name: "X" }, diameter: 3, height: "R + t / 2", boolean: "unite" });',
    'await part.addFeature("pattern", { features: [spoke], layout: "circular", axis: Y, angular: { count: "N", pitch: "360 / N" } });',
    'const rim = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: "t", height: "w", corner: ["R", 0] }] });',
    'await part.addFeature("revolve", { sketch: rim, axis: Y, boolean: "unite" });',
  ].join("\n"),
};
