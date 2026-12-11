// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, featureGroup, featureOrder, sound, volume } from "../checks.js";

/** A plate 60 x 40 x 10 with a hole of 8 (feature 2) and a hole of 6 (feature 3), in that order. */
const START = `await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [20, 20, -1], diameter: 8, height: 12, boolean: "subtract" });
await part.addFeature("cylinder", { point: [45, 20, -1], diameter: 6, height: 12, boolean: "subtract" });`;

export default {
  id: "historique-ordre",
  prompt: "Dans l'historique, mets la fonction du trou de 6 mm avant celle du trou de 8 mm, puis regroupe les deux trous sous le nom « Perçages ».",
  start: START,
  checks: [bodies(1), sound(), volume(24000 - Math.PI * 16 * 10 - Math.PI * 9 * 10), featureOrder([1, 3, 2]), featureGroup("Perçages", [2, 3])],
  fake: ['await part.reorderFeature(3, { before: 2 });', 'await part.groupFeatures("Perçages", [2, 3]);'].join("\n"),
  fakeReply: "J'ai mis le trou de 6 mm avant celui de 8 mm et regroupé les deux sous « Perçages ».",
};
