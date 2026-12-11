// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, faces, holes, kept, sound, volume } from "../checks.js";

/** A block 60 x 40 x 15, a hole of 10 through, its vertical corner edge rounded r 6 then made sharp again: V = 60 40 15 - pi 5^2 15. */
export default {
  id: "supprimer-conge-importe",
  prompt: "Cette pièce importée a un congé sur une arête verticale : supprime-le pour que l'arête redevienne vive. Le trou reste tel quel.",
  imported: true,
  start: [
    'await part.addFeature("block", { dx: 60, dy: 40, dz: 15 });',
    'await part.addFeature("edgeBlend", { edges: [(await part.names()).edges.find((name) => name.includes("box:1:xmax") && name.includes("box:1:ymax"))], radius: 6 });',
    'await part.addFeature("cylinder", { point: [20, 20, -1], diameter: 10, height: 17, boolean: "subtract" });',
  ].join("\n"),
  checks: [bodies(1), sound(), volume(60 * 40 * 15 - Math.PI * 25 * 15), faces(7), holes(1, [9.9, 10.1]), kept()],
  fake: 'await part.addFeature("deleteFace", { faces: (await part.findFaces({ surface: ["cylinder"], radius: { min: 5.99, max: 6.01 } })).names });',
};
