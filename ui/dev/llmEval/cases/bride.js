// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, faces, parametric, sound, volume } from "../checks.js";

/** Disc D thick t, bore b, n holes h: V = pi/4 (D^2 - b^2) t - n pi/4 h^2 t. */
export const flange = (h) => (Math.PI / 4) * (120 ** 2 - 50 ** 2) * 15 - 6 * (Math.PI / 4) * h ** 2 * 15;

export default {
  id: "bride",
  prompt:
    "Crée une bride : disque Ø120 mm, épaisseur 15 mm, alésage central Ø50, et 6 trous Ø11 répartis sur un cercle de perçage Ø90. Le diamètre des trous dans une expression nommée trou.",
  checks: [bodies(1), sound(), volume(flange(11)), faces(10), expressions({ trou: 11 }), parametric("trou", 13, flange(13))],
  fake: [
    'await part.addExpression("trou", "11", "length");',
    "await part.addFeature(\"cylinder\", { diameter: 120, height: 15 });",
    'await part.addFeature("cylinder", { point: [0, 0, -1], diameter: 50, height: 17, boolean: "subtract" });',
    "for (let i = 0; i < 6; i++) {",
    "  const a = (i * Math.PI) / 3;",
    '  await part.addFeature("cylinder", { point: [45 * Math.cos(a), 45 * Math.sin(a), -1], diameter: "trou", height: 17, boolean: "subtract" });',
    "}",
  ].join("\n"),
};
