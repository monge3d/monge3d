// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { allSolved, components, freedom, holes, inPart, placedAt } from "../checks.js";

/** A base plate 80 x 50 x 8 with a hole of 8 at (40, 25), fixed; a cover 80 x 50 x 5 on it, flush on two sides: fully constrained. */
const START = `const assembly = await part.currentPart();
const plate = await part.newPart("platine");
await part.addFeature("block", { dx: 80, dy: 50, dz: 8 });
await part.addFeature("cylinder", { point: [40, 25, -1], diameter: 8, height: 10, boolean: "subtract" });
const cover = await part.newPart("capot");
await part.addFeature("block", { dx: 80, dy: 50, dz: 5 });
await part.usePart(assembly);
const base = await part.addComponent(plate, "platine");
const lid = await part.addComponent(cover, "capot", { origin: [0, 0, 20] });
const facing = async (component, normal) => ({ occurrence: [component], ref: { type: "face", name: (await part.findFaces({ component, normal })).names[0] } });
await part.addConstraint({ type: "fix", a: { occurrence: [base] } });
await part.addConstraint({ type: "touchAlign", orientation: "touch", a: await facing(lid, [0, 0, -1]), b: await facing(base, [0, 0, 1]) });
await part.addConstraint({ type: "touchAlign", orientation: "align", a: await facing(lid, [-1, 0, 0]), b: await facing(base, [-1, 0, 0]) });
await part.addConstraint({ type: "touchAlign", orientation: "align", a: await facing(lid, [0, -1, 0]), b: await facing(base, [0, -1, 0]) });`;

export default {
  id: "trou-composant",
  prompt: "Dans l'assemblage, passe le trou de la platine de 8 à 10 mm de diamètre.",
  start: START,
  checks: [components(2, ["platine", "capot"]), inPart("platine", holes(1, [9.99, 10.01])), allSolved(), freedom(0), placedAt("capot", [0, 0, 8])],
  fake: [
    "const plate = (await part.components()).find((each) => each.name === \"platine\");",
    "await part.setWorkPart(plate.id);",
    "const hole = (await part.features()).find((each) => each.type === \"cylinder\");",
    "await part.editFeature(hole.id, { ...hole.params, diameter: 10 });",
    "await part.setWorkPart();",
  ].join("\n"),
};
