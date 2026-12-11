// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { components, partsAt } from "../checks.js";

/** A flange of diameter 120 and 10 thick, fixed, four holes of 9 on a circle of radius 40; a bolt of 8 in the first, at (40, 0). */
const START = `const assembly = await part.currentPart();
const flange = await part.newPart("bride");
await part.addFeature("cylinder", { diameter: 120, height: 10 });
for (const [x, y] of [[40, 0], [0, 40], [-40, 0], [0, -40]]) await part.addFeature("cylinder", { point: [x, y, -1], diameter: 9, height: 12, boolean: "subtract" });
const bolt = await part.newPart("boulon");
await part.addFeature("cylinder", { diameter: 8, height: 20 });
await part.usePart(assembly);
const disc = await part.addComponent(flange, "bride");
await part.addComponent(bolt, "boulon", { origin: [40, 0, -5] });
await part.addConstraint({ type: "fix", a: { occurrence: [disc] } });`;

export default {
  id: "boulons-bride",
  prompt: "Mets un boulon dans chacun des quatre trous de la bride, comme le premier.",
  start: START,
  checks: [components(5), partsAt("boulon", [[40, 0], [0, 40], [-40, 0], [0, -40]])],
  fake: [
    "const bolt = (await part.components()).find((each) => each.partName === \"boulon\");",
    "await part.addComponentPattern({ seed: bolt.id, layout: \"circular\", axis: { point: [0, 0, 0], direction: [0, 0, 1] }, angular: { count: 4, span: 360, spacing: \"countAndSpan\" } });",
  ].join("\n"),
};
