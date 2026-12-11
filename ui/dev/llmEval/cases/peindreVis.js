// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { components, componentsRed, othersUncoloured } from "../checks.js";

/** A plate 60 x 30 x 8 with two screws of 6 standing on it, each a component of the part vis. */
const START = `const assembly = await part.currentPart();
const plate = await part.newPart("platine");
await part.addFeature("block", { dx: 60, dy: 30, dz: 8 });
const screw = await part.newPart("vis");
await part.addFeature("cylinder", { point: [0, 0, 0], diameter: 6, height: 20 });
await part.usePart(assembly);
await part.addComponent(plate, "platine");
await part.addComponent(screw, "vis-1", { origin: [15, 15, 8] });
await part.addComponent(screw, "vis-2", { origin: [45, 15, 8] });`;

export default {
  id: "peindre-vis",
  prompt: "Dans l'assemblage, peins les vis en rouge.",
  start: START,
  checks: [components(3, ["platine", "vis-1", "vis-2"]), componentsRed("vis"), othersUncoloured("vis")],
  fake: ['const screws = (await part.components()).filter((each) => each.partName === "vis").map((each) => ({ component: each.id }));', 'await part.setDisplay(screws, { color: "Red" });'].join("\n"),
  fakeReply: "Les deux vis sont en rouge.",
};
