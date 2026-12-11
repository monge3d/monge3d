// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, extents, sound, volumeBetween } from "../checks.js";

/** A loft from a square of 40 to a circle of diameter 40, 50 higher: more than the cylinder on the circle, less than the prism on the square. */
export default {
  id: "lissage-carre-rond",
  prompt: "Fais un lissage plein entre un carré de 40 mm centré sur l'origine dans le plan XY et un cercle de 40 mm de diamètre centré 50 mm plus haut.",
  checks: [bodies(1), sound(), volumeBetween(50 * Math.PI * 400, 50 * 1600), extents({ x: [39.9, 40.1], y: [39.9, 40.1], z: [49.9, 50.1] })],
  fake: [
    'const square = await part.addFeature("rectangle", { point: [-20, -20, 0], point2: [20, 20, 0] });',
    'const round = await part.addFeature("circle", { center: [0, 0, 50], radius: 20 });',
    'await part.addFeature("throughCurves", { sections: [{ type: "curve", id: square }, { type: "curve", id: round }] });',
  ].join("\n"),
};
