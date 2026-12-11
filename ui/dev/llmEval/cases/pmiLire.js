// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { pmi, repliedValues, unchanged } from "../checks.js";
import { PMI_PLATE } from "./pmiCotes.js";

export default {
  id: "pmi-lire",
  prompt: "Quelle est la cote de longueur posée sur cette pièce, avec sa tolérance, et quelle tolérance de planéité porte la face du dessus ?",
  start: [
    PMI_PLATE,
    'await part.addPmi("linear", { refs: [{ type: "face", name: "box:1:xmin" }, { type: "face", name: "box:1:xmax" }], tolerance: { type: "equalBilateral", upper: 0.15 } });',
    'await part.addPmi("featureControlFrame", { refs: [{ type: "face", name: "box:1:zmax" }], characteristic: "flatness", tolerance: 0.03 });',
  ].join("\n"),
  checks: [unchanged(), pmi(2, ["linear", "featureControlFrame"]), repliedValues([80, 0.15, 0.03], 0.001)],
  fake: 'for (const each of await part.pmi()) print(each.name, each.value ?? each.characteristic, JSON.stringify(each.tolerance));',
  fakeReply: "La longueur est cotée 80 ± 0,15 mm et la face du dessus porte une planéité de 0,03 mm.",
};
