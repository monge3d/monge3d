// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { layerStatus, shownBodies, unchanged } from "../checks.js";
import { SCREWED_PLATE } from "./calqueVis.js";

export default {
  id: "cacher-sauf-platine",
  prompt: "Cache tout sauf la platine.",
  start: SCREWED_PLATE,
  checks: [unchanged(), shownBodies(["Platine"]), layerStatus(1, "selectable")],
  fake: ['await part.showOnly("Platine");', "print(JSON.stringify((await part.visibility()).bodies));"].join("\n"),
  fakeReply: "Seule la platine reste affichée ; les quatre vis sont cachées.",
};
