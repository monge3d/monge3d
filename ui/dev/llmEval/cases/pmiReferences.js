// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { kept, pmiDatums, pmiFrame } from "../checks.js";
import { PMI_PLATE } from "./pmiCotes.js";

export default {
  id: "pmi-references",
  prompt: "Pose la référence A sur la face du dessous et la référence B sur la face en x = 0, puis une tolérance de localisation Ø0,2 du trou par rapport à A puis B.",
  start: PMI_PLATE,
  checks: [kept(), pmiDatums({ A: "box:1:zmin", B: "box:1:xmin" }), pmiFrame({ characteristic: "position", tolerance: 0.2, zone: "diameter", datums: ["A", "B"], on: "cylinder" })],
  fake: [
    'await part.addPmi("datumFeature", { refs: [{ type: "face", name: "box:1:zmin" }], letter: "A" });',
    'await part.addPmi("datumFeature", { refs: [{ type: "face", name: "box:1:xmin" }], letter: "B" });',
    'const hole = (await part.findFaces({ surface: ["cylinder"], radius: { min: 5.99, max: 6.01 } })).names[0];',
    'await part.addPmi("featureControlFrame", { refs: [{ type: "face", name: hole }], characteristic: "position", zone: "diameter", tolerance: 0.2, datums: ["A", "B"] });',
  ].join("\n"),
};
