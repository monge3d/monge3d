// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, feature, holes, parametric, sound, volume } from "../checks.js";

/** Disc 140 x 16, neck 70 x 30 on it, bore 50 through both, 8 holes h through the disc: V = pi/4 (140^2 16 + 70^2 30 - 50^2 46 - 8 h^2 16). */
export const flange = (h) => (Math.PI / 4) * (140 ** 2 * 16 + 70 ** 2 * 30 - 50 ** 2 * 46 - 8 * h ** 2 * 16);

export default {
  id: "bride-collet",
  prompt:
    "Crée une bride à collerette : un disque Ø140 mm de 16 mm d'épaisseur, une collerette Ø70 de 30 mm de haut au-dessus du disque, un alésage Ø50 de part en part, et 8 trous Ø14 sur un cercle de perçage Ø110 faits par une répétition circulaire d'un premier trou. Le diamètre des trous dans une expression nommée trou.",
  checks: [
    bodies(1),
    sound(),
    volume(flange(14)),
    holes(8, [13.9, 14.1]),
    holes(1, [49.9, 50.1]),
    feature(/^pattern$/),
    expressions({ trou: 14 }),
    parametric("trou", 16, flange(16)),
  ],
  fake: [
    'await part.addExpression("trou", "14", "length");',
    'await part.addFeature("cylinder", { diameter: 140, height: 16 });',
    'await part.addFeature("cylinder", { point: [0, 0, 16], diameter: 70, height: 30, boolean: "unite" });',
    'await part.addFeature("cylinder", { point: [0, 0, -1], diameter: 50, height: 48, boolean: "subtract" });',
    'const p = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "points", at: [[55, 0]] }] });',
    'const hole = await part.addFeature("hole", { sketch: p, diameter: "trou", depthLimit: "throughBody" });',
    'await part.addFeature("pattern", { features: [hole], layout: "circular", axis: { type: "datum", name: "Z" }, angular: { spacing: "countAndSpan", count: 8, span: 360 } });',
  ].join("\n"),
};
