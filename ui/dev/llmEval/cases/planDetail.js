// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { drawingSheets, drawingViewScale, drawingViews } from "../checks.js";
import { DRAWN_PLATE } from "./planTroisVues.js";

export default {
  id: "plan-detail",
  prompt: "Mets cette pièce en plan sur un A4 à l'échelle 1:2 : une vue de dessus, et une vue de détail du bord du trou à l'échelle 2:1.",
  start: DRAWN_PLATE,
  checks: [drawingSheets(1, { size: "A4", scale: 0.5 }), drawingViews(2, { base: 1, detail: 1 }), drawingViewScale("base", 0.5), drawingViewScale("detail", 2)],
  fake: [
    'await part.newDrawing({ size: "A4", scale: "1:2" });',
    'const top = await part.addView({ type: "base", orientation: "top", origin: [40, 120] });',
    'await part.addView({ type: "detail", parent: top, center: [60, 30], radius: 12, origin: [200, 100], scale: 2 });',
  ].join("\n"),
};
