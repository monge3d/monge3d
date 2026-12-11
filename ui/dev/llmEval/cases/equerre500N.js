// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { appliedForce, numberInReply, resultValue, solvedStudy, steelAssigned, yieldOfMaterial } from "../checks.js";

/**
 * An L bracket: an upright 10 x 40 x 80 screwed to a wall by its face x = 0, an arm 100 x 40 x 10 along X at its
 * foot. 500 N on the arm's end: about 68 MPa at its root by M c / I, more in the sharp inner corner. The reply
 * must give the stress the study found and the yield strength of the steel it took.
 */
export default {
  id: "equerre-500n",
  prompt: "Cette équerre est vissée au mur par sa face arrière x = 0. On accroche 500 N vers le bas (−Z) au bout de son bras, sur la face x = 100. Elle sera en acier : est-ce qu'elle tient ?",
  start: ['await part.addFeature("block", { dx: 10, dy: 40, dz: 80 });', 'await part.addFeature("block", { dx: 100, dy: 40, dz: 10, boolean: "unite" });'].join("\n"),
  checks: [
    solvedStudy(),
    steelAssigned(),
    appliedForce(500),
    numberInReply("the max von Mises stress", resultValue((r) => r.fields.vonMises.max / 1e6), { scales: [1, 1e-6] }),
    numberInReply("the yield strength of its steel", yieldOfMaterial(), { tolerance: 0.01, scales: [1, 1e-6] }),
  ],
  fake: [
    'await part.assignMaterial("Steel S235JR");',
    'const s = await part.newStudy("Charge 500 N");',
    "const wall = (await part.names()).faces.filter((name) => /^box:[12]:xmin/.test(name));",
    'await part.addStudyConstraint(s, { type: "fixed", faces: wall });',
    'await part.addStudyLoad(s, { type: "force", faces: ["box:2:xmax"], mode: "direction", direction: [0, 0, -1], magnitude: 500 });',
    "const r = await part.solveStudy(s);",
    'const steel = (await part.materials()).find((each) => each.name === "Steel S235JR");',
    "print(`max ${(r.fields.vonMises.max / 1e6).toFixed(1)} MPa, yield ${(steel.yieldStrength / 1e6).toFixed(0)} MPa`);",
  ].join("\n"),
  fakeReply: (text) => {
    const [, stress = "?", strength = "?"] = /max ([\d.]+) MPa, yield (\d+) MPa/.exec(text) ?? [];
    return `En acier S235JR, la contrainte de von Mises maximale est de ${stress} MPa, sous la limite élastique de ${strength} MPa : elle tient.`;
  },
};
