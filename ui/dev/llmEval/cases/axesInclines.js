// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { axisAlong, components, placedAt } from "../checks.js";

/** An axle 10 x 40 along its own Z, placed once at the origin of the assembly. */
const START = `const assembly = await part.currentPart();
const axle = await part.newPart("axe");
await part.addFeature("cylinder", { diameter: 10, height: 40 });
await part.usePart(assembly);
await part.addComponent(axle, "axe");`;

const TILT = (25 * Math.PI) / 180;

export default {
  id: "axes-inclines",
  prompt:
    "L'assemblage contient un composant « axe », un cylindre de 40 mm le long de son propre Z. Place-le en (0, 0, 20), son axe dirigé selon (1, 1, 1). Ajoute ensuite un second composant de la même pièce, nommé « penche », en (0, 60, 0), tourné de 25° autour de l'axe X de l'assemblage.",
  start: START,
  checks: [
    components(2, ["axe", "penche"]),
    placedAt("axe", [0, 0, 20]),
    axisAlong("axe", [1, 1, 1]),
    placedAt("penche", [0, 60, 0]),
    axisAlong("penche", [0, -Math.sin(TILT), Math.cos(TILT)]),
  ],
  fake: [
    "const [axle] = await part.components();",
    "await part.placeComponent(axle.id, { origin: [0, 0, 20], zAxis: [1, 1, 1] });",
    'await part.addComponent(axle.doc, "penche", { origin: [0, 60, 0], rotate: { axis: "X", angle: 25 } });',
  ].join("\n"),
};
