// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { appliedForce, numberInReply, peakNear, resultValue, solvedStudy, stressFactor } from "../checks.js";

/**
 * A plate 200 x 50 x 5 with a hole of 10 at its centre, pulled by 10 kN: the net-section stress is
 * P / ((W - d) t) = 50 MPa, and Kt = 3.000 - 3.140 (d/W) + 3.667 (d/W)^2 - 1.527 (d/W)^3 = 2.51 at d/W = 0.2
 * (Pilkey, Formulas for Stress, Strain, and Structural Matrices, 2nd ed., as printed at
 * https://amesweb.info/stress-concentration-factor-calculator/central-circular-hole-in-plate.aspx): a peak near
 * 125 MPa at the hole. Its von Mises over the net stress is taken between 1.8 (a coarse mesh round the hole reads
 * low) and 3.2 (Kirsch's 3 of an infinite plate, and a little over).
 */
const NET = 10_000 / ((50 - 10) * 5) * 1e6;

export default {
  id: "plaque-trou-traction",
  prompt: "Cette plaque de 200 × 50 × 5 mm, percée d'un trou de 10 en son centre, est fixée par sa face x = 0 et tirée à 10 kN le long de X par sa face x = 200. Quelle est la contrainte maximale, et où se trouve-t-elle ?",
  start: [
    'await part.addFeature("block", { dx: 200, dy: 50, dz: 5 });',
    'await part.addFeature("cylinder", { point: [100, 25, -1], diameter: 10, height: 7, boolean: "subtract" });',
  ].join("\n"),
  checks: [solvedStudy(), appliedForce(10_000), stressFactor(NET, [1.8, 3.2]), peakNear([100, 25], 7.5), numberInReply("the max stress", resultValue((r) => r.fields.vonMises.max / 1e6), { scales: [1, 1e-6] })],
  fake: [
    'const s = await part.newStudy("Traction");',
    'await part.addStudyConstraint(s, { type: "fixed", faces: ["box:1:xmin"] });',
    'await part.addStudyLoad(s, { type: "force", faces: ["box:1:xmax"], mode: "direction", direction: [1, 0, 0], magnitude: 10000 });',
    'const hole = await part.findFaces({ surface: ["cylinder"] });',
    'await part.setStudyMesh(s, { size: 3, controls: [{ type: "faceSize", refs: hole.names, size: 1 }] });',
    "const r = await part.solveStudy(s);",
    "const at = r.fields.vonMises.maxAt.point;",
    "print(`max ${(r.fields.vonMises.max / 1e6).toFixed(1)} MPa at (${at[0].toFixed(1)}, ${at[1].toFixed(1)}, ${at[2].toFixed(1)})`);",
  ].join("\n"),
  fakeReply: (text) => {
    const [, stress = "?", place = "?"] = /max ([\d.]+) MPa at (\([^)]*\))/.exec(text) ?? [];
    return `La contrainte de von Mises maximale est de ${stress} MPa, au bord du trou, en ${place} : 2,5 fois environ la contrainte nominale de la section nette (50 MPa).`;
  },
};
