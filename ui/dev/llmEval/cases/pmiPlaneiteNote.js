// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { kept, pmi, pmiFrame, pmiNote } from "../checks.js";
import { PMI_PLATE } from "./pmiCotes.js";

export default {
  id: "pmi-planeite-note",
  prompt: "Ajoute une planéité de 0,05 sur la face du dessus, et une note générale sans flèche « CASSER LES ANGLES VIFS ».",
  start: PMI_PLATE,
  checks: [kept(), pmi(2, ["featureControlFrame", "note"]), pmiFrame({ characteristic: "flatness", tolerance: 0.05, on: "box:1:zmax" }), pmiNote(/CASSER LES ANGLES VIFS/i, null)],
  fake: [
    'await part.addPmi("featureControlFrame", { refs: [{ type: "face", name: "box:1:zmax" }], characteristic: "flatness", tolerance: 0.05 });',
    'await part.addPmi("note", { text: "CASSER LES ANGLES VIFS" });',
  ].join("\n"),
};
