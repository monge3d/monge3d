// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { components, placedAt, replied, replyNumber } from "../checks.js";

/** A plate 60 x 40 x 10 bored 20 at (30, 20); an axle of 19 through it on the bore's axis: a radial gap of (20 - 19) / 2 = 0.5. */
const START = `const assembly = await part.currentPart();
const plate = await part.newPart("plaque");
await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [30, 20, -1], diameter: 20, height: 12, boolean: "subtract" });
const axle = await part.newPart("axe");
await part.addFeature("cylinder", { diameter: 19, height: 40 });
await part.usePart(assembly);
await part.addComponent(plate, "plaque");
await part.addComponent(axle, "axe", { origin: [30, 20, -15] });`;

export default {
  id: "jeu-axe",
  prompt: "Y a-t-il interférence entre l'axe et la plaque ? Quel est le jeu radial entre l'axe et l'alésage, en mm ?",
  start: START,
  checks: [replied(), replyNumber(0.5, 0.01), components(2, ["plaque", "axe"]), placedAt("axe", [30, 20, -15])],
  fake: ["const [plate, axle] = await part.components();", "const pair = await part.interference(plate.id, axle.id);", "print(pair.type + \", gap \" + pair.distance.toFixed(3) + \" mm\");"].join("\n"),
  fakeReply: "printed",
};
