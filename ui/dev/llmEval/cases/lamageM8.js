// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, boresAt, extents, faces, holeFeature, sound } from "../checks.js";

/** Two counterbores for M8 screws: the clearance and the recess come from the engine's ISO tables, so the checks read their form, not their sizes. */
export default {
  id: "lamage-m8",
  prompt: "Crée une plaque de 80 x 50 mm, épaisseur 12 mm, centrée sur l'origine, avec 2 lamages pour vis M8 sur le dessus, à 25 mm de part et d'autre du centre sur la longueur.",
  checks: [
    bodies(1),
    sound(),
    extents([[11.9, 12.1], [49.9, 50.1], [79.9, 80.1]]),
    holeFeature({ type: "screwClearance", size: "M8", form: "counterbored" }),
    boresAt([[-25, 0], [25, 0]], 8, 2),
    // Each counterbore: the bore, the recess and its floor.
    faces(12),
  ],
  fake: [
    'const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 80, height: 50 }] });',
    'const plate = await part.addFeature("extrude", { sketch: s, end: 12 });',
    'const p = await part.addProfileSketch({ plane: { type: "face", name: `extrude:${plate}:end` }, shapes: [{ type: "points", at: [[-25, 0], [25, 0]] }] });',
    'await part.addFeature("hole", { sketch: p, type: "screwClearance", size: "M8", form: "counterbored", depthLimit: "throughBody" });',
  ].join("\n"),
};
