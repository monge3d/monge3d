// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { bodies, savedSection, savedView, sound, unchanged } from "../checks.js";

const START = 'await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });';

export default {
  id: "vue-coupe-enregistrees",
  prompt: "Enregistre une vue « Dessus » de la pièce vue de dessus, et une coupe « Milieu » par le plan y = 20 qui enlève le côté des y supérieurs à 20.",
  start: START,
  checks: [bodies(1), sound(), unchanged(), savedView("Dessus", [0, 0, 1]), savedSection("Milieu", [0, 20, 0], [0, 1, 0])],
  fake: ['await part.saveView("Dessus", { orientation: "top" });', 'await part.saveSection("Milieu", { origin: [0, 20, 0], normal: [0, 1, 0], xAxis: [1, 0, 0] });'].join("\n"),
  fakeReply: "La vue « Dessus » et la coupe « Milieu » sont enregistrées.",
};
