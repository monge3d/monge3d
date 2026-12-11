// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { apart, components, constraintBetween, constraints } from "../checks.js";

/** A plate 60 x 40 x 10 (sketch 1, extrude 2 of its own part), placed twice in the assembly, the second 30 mm up and 20 aside, unconstrained. */
const START = `const assembly = await part.currentPart();
const plate = await part.newPart("plaque");
const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 60, height: 40 }] });
await part.addFeature("extrude", { sketch: s, end: 10 });
await part.usePart(assembly);
await part.addComponent(plate, "dessous");
await part.addComponent(plate, "dessus", { origin: [20, 0, 30] });`;

export default {
  id: "plaques-face-a-face",
  prompt: "Assemble les deux plaques face à face : la plaque « dessous » fixe, la plaque « dessus » posée sur elle par sa grande face, sans la tourner.",
  start: START,
  checks: [components(2, ["dessous", "dessus"]), constraintBetween("touchAlign", { orientation: "touch" }), constraints(2, { types: ["fix", "touchAlign"] }), apart("dessous", "dessus", "z", [9.99, 10.01])],
  fake: [
    "const [lower, upper] = await part.components();",
    "await part.addConstraint({ type: \"fix\", a: { occurrence: [lower.id] } });",
    "await part.addConstraint({",
    '  type: "touchAlign",',
    '  orientation: "touch",',
    '  a: { occurrence: [upper.id], ref: { type: "face", name: "extrude:2:start" } },',
    '  b: { occurrence: [lower.id], ref: { type: "face", name: "extrude:2:end" } },',
    "});",
  ].join("\n"),
};
