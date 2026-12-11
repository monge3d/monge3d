// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { arrangementRaises, components, individuallyPositioned } from "../checks.js";

/** A box 60 x 40 x 20 and its lid 5 thick resting on it at z = 20, unconstrained. */
const START = `const assembly = await part.currentPart();
const box = await part.newPart("boite");
await part.addFeature("block", { dx: 60, dy: 40, dz: 20 });
const cover = await part.newPart("couvercle");
await part.addFeature("block", { dx: 60, dy: 40, dz: 5 });
await part.usePart(assembly);
await part.addComponent(box, "boite");
await part.addComponent(cover, "couvercle", { origin: [0, 0, 20] });`;

export default {
  id: "arrangement-ouvert",
  prompt: "Ajoute un arrangement « ouvert » dans lequel le couvercle est 50 mm plus haut que dans l'arrangement actuel. Le couvercle doit être positionné individuellement, et l'arrangement actuel reste celui en service.",
  start: START,
  checks: [components(2, ["boite", "couvercle"]), individuallyPositioned("couvercle"), arrangementRaises("ouvert", "couvercle", 50)],
  fake: [
    "const lid = (await part.components()).find((each) => each.name === \"couvercle\");",
    "const shut = (await part.arrangements()).active;",
    "const open = await part.createArrangement({ name: \"ouvert\", from: shut });",
    "await part.setComponentProperties(lid.id, { individuallyPositioned: true });",
    "await part.useArrangement(open);",
    "await part.placeComponent(lid.id, { origin: [0, 0, 70] });",
    "await part.useArrangement(shut);",
  ].join("\n"),
};
