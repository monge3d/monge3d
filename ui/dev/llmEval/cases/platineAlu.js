// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { materialOf, repliedMass } from "../checks.js";

/** A plate 120 x 80 x 10 with a bore of 20, of no material. */
const START = `await part.addFeature("block", { dx: 120, dy: 80, dz: 10 });
await part.addFeature("cylinder", { point: [60, 40, -1], diameter: 20, height: 12, boolean: "subtract" });`;

export default {
  id: "platine-alu",
  prompt: "Mets la platine en aluminium 6061 et donne-moi sa masse.",
  start: START,
  checks: [materialOf(/6061/), repliedMass(/6061/)],
  fake: ['const alu = (await part.materials()).find((each) => /6061/.test(each.name));', "await part.assignMaterial(alu.name);", "const { mass } = await part.measureBody();", "print(`${alu.name}: ${(mass * 1000).toFixed(1)} g`);"].join("\n"),
  fakeReply: "printed",
};
