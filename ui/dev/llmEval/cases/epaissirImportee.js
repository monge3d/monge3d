// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { FACE_AT_Z } from "../../../src/llm/shapeExamples";
import { bodies, extents, holes, kept, sound, volume } from "../checks.js";

/** A plate 80 x 50, two holes of 8 through, brought from 10 to 15 thick: V = (80 50 - 2 pi 4^2) 15. */
export default {
  id: "epaissir-importee",
  prompt: "Cette plaque vient d'un fichier STEP, sans historique. Porte son épaisseur de 10 à 15 mm en tirant la face du dessus ; le reste ne change pas.",
  imported: true,
  start: [
    'await part.addFeature("block", { dx: 80, dy: 50, dz: 10 });',
    'for (const x of [15, 65]) await part.addFeature("cylinder", { point: [x, 25, -1], diameter: 8, height: 12, boolean: "subtract" });',
  ].join("\n"),
  checks: [bodies(1), sound(), volume((80 * 50 - 2 * Math.PI * 16) * 15), extents({ x: [79.9, 80.1], y: [49.9, 50.1], z: [14.9, 15.1] }), holes(2, [7.9, 8.1]), kept()],
  fake: `${FACE_AT_Z}\nawait part.addFeature("moveFace", { faces: [await faceAtZ(1)], motion: { direction: { type: "datum", name: "Z" }, distance: 5 } });`,
};
