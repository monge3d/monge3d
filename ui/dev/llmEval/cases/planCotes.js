// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { drawingDimensions, drawingSheets, drawingViews } from "../checks.js";
import { DRAWN_PLATE } from "./planTroisVues.js";

export default {
  id: "plan-cotes",
  prompt: "Mets cette pièce en plan sur un A3 à 1:1 avec seulement une vue de dessus, et cote sa longueur, sa largeur et le diamètre du trou.",
  start: DRAWN_PLATE,
  checks: [drawingSheets(1, { scale: 1 }), drawingViews(1, { base: 1 }), drawingDimensions([100, 60, 20], 0.01)],
  fake: [
    'await part.newDrawing({ size: "A3", scale: 1 });',
    'const top = await part.addView({ type: "base", orientation: "top", origin: [80, 150] });',
    "const { curves } = await part.viewCurves(top);",
    'const lines = curves.filter((c) => c.type === "line");',
    "const vertical = lines.filter((c) => Math.abs(c.start[0] - c.end[0]) < 1e-6).sort((a, b) => a.start[0] - b.start[0]);",
    "const horizontal = lines.filter((c) => Math.abs(c.start[1] - c.end[1]) < 1e-6).sort((a, b) => a.start[1] - b.start[1]);",
    'const hole = curves.find((c) => c.type === "circle");',
    "await part.addDimension({ view: top, references: [vertical[0].ref, vertical[vertical.length - 1].ref], position: [130, 225] });",
    "await part.addDimension({ view: top, references: [horizontal[0].ref, horizontal[horizontal.length - 1].ref], position: [195, 180] });",
    'await part.addDimension({ view: top, references: [hole.ref], type: "diameter", position: [155, 200] });',
  ].join("\n"),
};
