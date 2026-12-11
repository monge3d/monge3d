// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { kept, pmi, pmiFinish } from "../checks.js";
import { PMI_PLATE } from "./pmiCotes.js";

export default {
  id: "pmi-etat-surface",
  prompt: "Indique un état de surface Ra 1,6 avec enlèvement de matière obligatoire sur la face du dessus.",
  start: PMI_PLATE,
  checks: [kept(), pmi(1, ["surfaceFinish"]), pmiFinish({ ra: 1.6, symbol: "removal", on: "box:1:zmax" })],
  fake: 'await part.addPmi("surfaceFinish", { refs: [{ type: "face", name: "box:1:zmax" }], symbol: "removal", ra: 1.6 });',
};
