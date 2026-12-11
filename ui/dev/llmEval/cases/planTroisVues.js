// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, drawingSheets, drawingViews, sound } from "../checks.js";

/** A plate 100 x 60 x 20 from the origin, a through hole of 20 at its centre: the part every drafting case draws. */
export const DRAWN_PLATE = [
  'await part.addFeature("block", { dx: 100, dy: 60, dz: 20 });',
  'await part.addFeature("cylinder", { point: [50, 30, -1], diameter: 20, height: 22, boolean: "subtract" });',
].join("\n");

export default {
  id: "plan-trois-vues",
  prompt: "Fais la mise en plan de cette pièce sur un A3 à l'échelle 1:1, en projection européenne : une vue de face, la vue de dessus et la vue de gauche.",
  start: DRAWN_PLATE,
  checks: [bodies(1), sound(), drawingSheets(1, { size: "A3", scale: 1 }), drawingViews(3, { base: 1, projected: 2 })],
  fake: [
    'const { sheet } = await part.newDrawing({ size: "A3", scale: 1, projection: "first" });',
    'const front = await part.addView({ type: "base", sheet, orientation: "front", origin: [60, 200] });',
    'await part.addView({ type: "projected", parent: front, side: "below", distance: 90 });',
    'await part.addView({ type: "projected", parent: front, side: "right", distance: 180 });',
  ].join("\n"),
};
