// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, faces, linked, sound, volume } from "../checks.js";

/** Disc 120 thick 15, bore 50, n holes 11: V = pi/4 (120^2 - 50^2) 15 - n pi/4 11^2 15. */
export const flange = (n) => (Math.PI / 4) * (120 ** 2 - 50 ** 2) * 15 - n * (Math.PI / 4) * 11 ** 2 * 15;

export default {
  id: "bride-trous-cercle",
  prompt:
    "Crée une bride paramétrique : disque Ø120 mm épaisseur 15, alésage central Ø50, et 6 trous Ø11 régulièrement répartis sur un cercle de perçage Ø90. Le nombre de trous dans une expression nommée nb : passer à 8 trous doit donner 8 trous également répartis.",
  checks: [bodies(1), sound(), volume(flange(6)), faces(4 + 6), expressions({ nb: 6 }), linked("nb", 8, { solids: 1, faces: 4 + 8, volume: flange(8) })],
  fake: [
    'await part.addExpression("nb", "6");',
    'await part.addExpression("pcd", "90", "length");',
    'await part.addFeature("cylinder", { diameter: 120, height: 15 });',
    'await part.addFeature("cylinder", { point: [0, 0, -1], diameter: 50, height: 17, boolean: "subtract" });',
    'const hole = await part.addFeature("cylinder", { point: ["pcd / 2", 0, -1], diameter: 11, height: 17, boolean: "subtract" });',
    'await part.addFeature("pattern", { features: [hole], layout: "circular", axis: { type: "datum", name: "Z" }, angular: { count: "nb", pitch: "360 / nb" } });',
  ].join("\n"),
};
