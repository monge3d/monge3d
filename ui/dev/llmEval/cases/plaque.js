// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, expressions, faces, parametric, sound, volume } from "../checks.js";

/** Plate a b h, centred pocket p q of depth c, 4 through holes d: V = a b h - p q c - 4 pi/4 d^2 h. */
export const plate = (c) => 120 * 80 * 12 - 60 * 40 * c - 4 * (Math.PI / 4) * 8 ** 2 * 12;

export default {
  id: "plaque",
  prompt:
    "Crée une plaque de 120 x 80 mm, épaisseur 12 mm, avec une poche rectangulaire de 60 x 40 mm centrée sur le dessus, profonde de 5 mm, à angles vifs, et 4 trous débouchants Ø8 à 10 mm des bords dans les coins. La profondeur de la poche dans une expression nommée profondeur.",
  checks: [bodies(1), sound(), volume(plate(5)), faces(15), expressions({ profondeur: 5 }), parametric("profondeur", 8, plate(8))],
  fake: [
    'await part.addExpression("profondeur", "5", "length");',
    'await part.addFeature("block", { dx: 120, dy: 80, dz: 12 });',
    'await part.addFeature("block", { origin: [30, 20, "12 - profondeur"], dx: 60, dy: 40, dz: "profondeur + 1", boolean: "subtract" });',
    "for (const [x, y] of [[10, 10], [110, 10], [110, 70], [10, 70]]) {",
    '  await part.addFeature("cylinder", { point: [x, y, -1], diameter: 8, height: 14, boolean: "subtract" });',
    "}",
  ].join("\n"),
};
