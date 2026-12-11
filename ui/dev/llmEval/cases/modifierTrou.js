// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, featuresAtMost, parametric, sound, volume } from "../checks.js";

/** The start plate w d t with 4 holes h: V = w d t - 4 pi/4 h^2 t. */
export const plate = (h) => 120 * 80 * 10 - 4 * (Math.PI / 4) * h ** 2 * 10;

export default {
  id: "modifier-trou",
  prompt: "Passe le diamètre des trous à 12 mm.",
  start: [
    'await part.addExpression("w", "120", "length");',
    'await part.addExpression("d", "80", "length");',
    'await part.addExpression("t", "10", "length");',
    'await part.addExpression("margin", "15", "length");',
    'await part.addExpression("hole", "8", "length");',
    'await part.addFeature("block", { dx: "w", dy: "d", dz: "t" });',
    'for (const [x, y] of [["margin", "margin"], ["w - margin", "margin"], ["w - margin", "d - margin"], ["margin", "d - margin"]]) {',
    '  await part.addFeature("cylinder", { point: [x, y, -1], diameter: "hole", height: "t + 2", boolean: "subtract" });',
    "}",
  ].join("\n"),
  checks: [bodies(1), sound(), volume(plate(12)), featuresAtMost(/cylinder|hole|extrude/, 4), expressions({ hole: 12 }), parametric("hole", 6, plate(6))],
  fake: 'await part.setExpression("hole", "12");',
};
