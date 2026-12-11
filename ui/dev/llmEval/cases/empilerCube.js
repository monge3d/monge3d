// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { allSolved, components, freedom, placedAt } from "../checks.js";

/** A base 60 x 40 x 10 and a cube 20 x 20 x 15, both blocks from their origin, the cube placed above, unconstrained. */
const START = `const assembly = await part.currentPart();
const socle = await part.newPart("socle");
await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
const cube = await part.newPart("cube");
await part.addFeature("block", { dx: 20, dy: 20, dz: 15 });
await part.usePart(assembly);
await part.addComponent(socle, "socle");
await part.addComponent(cube, "cube", { origin: [15, 5, 30] });`;

export default {
  id: "empiler-cube",
  prompt: "Pose le cube sur le socle, coin contre coin : sa face gauche et sa face avant alignées sur celles du socle. Le socle reste fixe, et le cube doit être complètement contraint, sans aucun degré de liberté.",
  start: START,
  checks: [components(2, ["socle", "cube"]), allSolved(), freedom(0), placedAt("cube", [0, 0, 10])],
  fake: [
    "const [base, cube] = await part.components();",
    "const facing = async (component, normal) => ({ occurrence: [component.id], ref: { type: \"face\", name: (await part.findFaces({ component: component.id, normal })).names[0] } });",
    "await part.addConstraint({ type: \"fix\", a: { occurrence: [base.id] } });",
    "await part.addConstraint({ type: \"touchAlign\", orientation: \"touch\", a: await facing(cube, [0, 0, -1]), b: await facing(base, [0, 0, 1]) });",
    "await part.addConstraint({ type: \"touchAlign\", orientation: \"align\", a: await facing(cube, [-1, 0, 0]), b: await facing(base, [-1, 0, 0]) });",
    "await part.addConstraint({ type: \"touchAlign\", orientation: \"align\", a: await facing(cube, [0, -1, 0]), b: await facing(base, [0, -1, 0]) });",
  ].join("\n"),
};
