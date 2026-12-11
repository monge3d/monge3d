// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, cornerRounds, faces, sound, volume } from "../checks.js";

/** Plate a b t, its four corners rounded r: each loses (1 - pi/4) r^2 t. */
export const rounded = (r) => (120 * 80 - 4 * (1 - Math.PI / 4) * r ** 2) * 8;

export default {
  id: "coins-arrondis",
  prompt: "Fais une plaque 120 x 80 x 8 aux coins arrondis R5.",
  checks: [bodies(1), sound(), volume(rounded(5)), faces(10), cornerRounds(5)],
  fake: [
    'const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 120, height: 80 }] });',
    'await part.addFeature("extrude", { sketch: s, end: 8 });',
    'await part.addFeature("edgeBlend", { edges: (await part.findEdges({ direction: "thickness" })).names, radius: 5 });',
  ].join("\n"),
};
