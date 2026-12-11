// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { drawingAnnotations, drawingSheets, drawingViews, titleBlockFields } from "../checks.js";
import { DRAWN_PLATE } from "./planTroisVues.js";

export default {
  id: "plan-cartouche",
  prompt: "Mets cette pièce en plan sur un A3 avec une vue de dessus, remplis le cartouche (titre « Platine », établi par « C. Durand », numéro PL-042), ajoute les axes du trou et la note « CASSER LES ANGLES ».",
  start: DRAWN_PLATE,
  checks: [
    drawingSheets(1, { size: "A3" }),
    drawingViews(1, { base: 1 }),
    titleBlockFields({ title: "Platine", creator: "C. Durand", drawingNumber: "PL-042" }),
    drawingAnnotations({ centerMark: 1, note: 1 }),
  ],
  fake: [
    'await part.newDrawing({ size: "A3", scale: 1 });',
    'const top = await part.addView({ type: "base", orientation: "top", origin: [80, 150] });',
    'await part.setTitleBlock({ title: "Platine", creator: "C. Durand", drawingNumber: "PL-042" });',
    "await part.addCenterlines([top]);",
    'await part.addAnnotation("note", { text: "CASSER LES ANGLES", origin: [30, 60] });',
  ].join("\n"),
};
