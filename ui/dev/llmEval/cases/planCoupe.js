// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { drawingViews, sectionCut } from "../checks.js";
import { DRAWN_PLATE } from "./planTroisVues.js";

/** Cut along x through the axis of the hole: the plate's length by its thickness, less the hole's diameter by it. */
const CUT = 100 * 20 - 20 * 20;

export default {
  id: "plan-coupe",
  prompt: "Fais un plan A3 à 1:1 de cette pièce : une vue de dessus, et une coupe A-A qui passe par l'axe du trou, parallèle à la grande longueur.",
  start: DRAWN_PLATE,
  checks: [drawingViews(2, { base: 1, section: 1 }), sectionCut(CUT)],
  fake: [
    'await part.newDrawing({ size: "A3", scale: 1 });',
    'const top = await part.addView({ type: "base", orientation: "top", origin: [60, 180] });',
    'await part.addView({ type: "section", parent: top, line: { points: [[50, 30]] }, side: "below", distance: 100 });',
  ].join("\n"),
};
