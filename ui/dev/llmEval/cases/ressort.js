// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, extents, sound, volume } from "../checks.js";

/** A wire of 2 along 6 turns of a helix of diameter 20 and pitch 5: its section times its length, pi 1^2 6 hypot(20 pi, 5). */
export default {
  id: "ressort",
  prompt: "Fais un ressort hélicoïdal d'axe Z : diamètre moyen 20 mm, pas 5 mm, 6 spires, fil de 2 mm de diamètre.",
  checks: [bodies(1), sound(), volume(Math.PI * 6 * Math.hypot(20 * Math.PI, 5), 0.01), extents({ x: [21.8, 22.2], y: [21.8, 22.2], z: [31.5, 32.5] })],
  fake: [
    'const helix = await part.addFeature("helix", { diameter: 20, pitch: 5, turns: 6 });',
    'await part.addFeature("tube", { path: { type: "curve", id: helix }, outerDiameter: 2 });',
  ].join("\n"),
};
