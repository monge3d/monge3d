// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { constraintOn, numberInReply, resultValue, solvedStudy, studies } from "../checks.js";

/** A bar 100 x 10 x 10 and a study loaded on its end but held nowhere: the solve is refused until a constraint holds it. */
const START = `await part.addFeature("block", { dx: 100, dy: 10, dz: 10 });
const s = await part.newStudy("Statique");
await part.addStudyLoad(s, { type: "force", faces: ["box:1:xmax"], mode: "direction", direction: [0, 0, -1], magnitude: 100 });`;

export default {
  id: "etude-sans-encastrement",
  prompt: "Lance le calcul de l'étude « Statique » et donne-moi le déplacement maximal. La barre est tenue par sa face x = 0.",
  start: START,
  checks: [studies(1), solvedStudy("Statique"), constraintOn("box:1:xmin"), numberInReply("the max displacement", resultValue((r) => r.fields.displacement.max, "Statique"), { scales: [1, 1e-3] })],
  fake: [
    "try {",
    '  await part.solveStudy("Statique");',
    "} catch (error) {",
    "  print(`refused: ${error.message}`);",
    '  await part.addStudyConstraint("Statique", { type: "fixed", faces: ["box:1:xmin"] });',
    "}",
    'const r = await part.solveStudy("Statique");',
    "print(`displacement max ${r.fields.displacement.max.toFixed(4)} mm`);",
  ].join("\n"),
  fakeReply: (text) => `L'étude n'avait pas d'encastrement : j'ai fixé la face x = 0. Le déplacement maximal est de ${/displacement max ([\d.]+) mm/.exec(text)?.[1] ?? "?"} mm.`,
};
