// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { allSolved, components, constraintBetween, placedAt } from "../checks.js";

/**
 * A plate 60 x 40 x 10 bored 20 at (30, 20), fixed; an axle of diameter 19.6 and length 50 along Z from its origin,
 * a collar of diameter 30 and 5 thick on its top, placed apart. Mounted, the collar on the plate: the axle's origin
 * at (30, 20, 10 - 50).
 */
const START = `const assembly = await part.currentPart();
const plate = await part.newPart("plaque");
await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [30, 20, -1], diameter: 20, height: 12, boolean: "subtract" });
const axle = await part.newPart("axe");
await part.addFeature("cylinder", { diameter: 19.6, height: 50 });
await part.addFeature("cylinder", { point: [0, 0, 50], diameter: 30, height: 5, boolean: "unite" });
await part.usePart(assembly);
const holder = await part.addComponent(plate, "plaque");
await part.addComponent(axle, "axe", { origin: [10, 0, 80] });
await part.addConstraint({ type: "fix", a: { occurrence: [holder] } });`;

export default {
  id: "axe-alesage",
  prompt: "Monte l'axe dans l'alésage de la plaque : l'axe dans l'axe du trou, sa collerette posée sur le dessus de la plaque.",
  start: START,
  checks: [components(2, ["plaque", "axe"]), constraintBetween("touchAlign", { orientation: "touch" }), allSolved(), placedAt("axe", [30, 20, -40])],
  fake: [
    "const [plate, axle] = await part.components();",
    "const face = async (component, filter) => ({ occurrence: [component.id], ref: { type: \"face\", name: (await part.findFaces({ component: component.id, ...filter })).names[0] } });",
    "await part.addConstraint({ type: \"touchAlign\", orientation: \"inferCenterAxis\", a: await face(axle, { surface: [\"cylinder\"], radius: { max: 10 } }), b: await face(plate, { surface: [\"cylinder\"] }) });",
    "await part.addConstraint({ type: \"touchAlign\", orientation: \"touch\", a: await face(axle, { normal: [0, 0, -1], extreme: [0, 0, 1] }), b: await face(plate, { normal: [0, 0, 1] }) });",
  ].join("\n"),
};
