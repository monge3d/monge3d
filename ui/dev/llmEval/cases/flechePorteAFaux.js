// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { appliedForce, constraintOn, numberInReply, solvedStudy } from "../checks.js";

/**
 * Tip deflection of an end-loaded cantilever F L^3 / (3 E I) (https://en.wikipedia.org/wiki/Deflection_(engineering),
 * Cantilever beams): 100 N, L 100 mm, I = 10 x 10^3 / 12 mm4, E 210 GPa (Steel S235JR, the default of a study,
 * EN 1993-1-1 clause 3.2.6): 0.1905 mm. A steel of the library (200 to 215 GPa) and any fair mesh stay within 10 %.
 */
const TIP = (100 * 100 ** 3) / (3 * 210_000 * ((10 * 10 ** 3) / 12));

export default {
  id: "fleche-porte-a-faux",
  prompt: "Cette barre d'acier de 100 × 10 × 10 mm est encastrée par sa face x = 0. Quelle est la flèche au bout sous 100 N vers le bas (−Z), appliqués sur sa face d'extrémité x = 100 ?",
  start: 'await part.addFeature("block", { dx: 100, dy: 10, dz: 10 });',
  checks: [solvedStudy(), constraintOn("box:1:xmin"), appliedForce(100), numberInReply("the tip deflection", TIP, { scales: [1, 1e-3] })],
  fake: [
    'const s = await part.newStudy("Flèche");',
    'await part.addStudyConstraint(s, { type: "fixed", faces: ["box:1:xmin"] });',
    'await part.addStudyLoad(s, { type: "force", faces: ["box:1:xmax"], mode: "direction", direction: [0, 0, -1], magnitude: 100 });',
    "await part.setStudyMesh(s, { size: 2.5 });",
    "const r = await part.solveStudy(s);",
    "print(`tip ${(-r.fields.displacementZ.min).toFixed(4)} mm`);",
  ].join("\n"),
  fakeReply: (text) => `La flèche au bout est de ${/tip ([\d.]+) mm/.exec(text)?.[1]?.replace(".", ",") ?? "?"} mm.`,
};
