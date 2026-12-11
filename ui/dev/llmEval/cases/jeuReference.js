// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { components, referenceSetShown } from "../checks.js";

/** A part of two bodies, a block and a separate cylinder, as one component of an assembly. */
const START = `const assembly = await part.currentPart();
const support = await part.newPart("support");
await part.addFeature("block", { dx: 40, dy: 20, dz: 10 });
await part.addFeature("cylinder", { point: [60, 10, 0], diameter: 10, height: 10, boolean: "none" });
await part.usePart(assembly);
await part.addComponent(support, "support");`;

export default {
  id: "jeu-reference",
  prompt: "La pièce du composant « support » a deux corps, un bloc et un cylindre. Crée dans cette pièce un reference set nommé « bloc seul » qui ne contient que le bloc, et fais-le afficher par le composant.",
  start: START,
  checks: [components(1, ["support"]), referenceSetShown("support", "bloc seul", 1)],
  fake: [
    "const [support] = await part.components();",
    "const assembly = await part.displayedPart();",
    "await part.usePart(support.doc);",
    "const bodies = (await part.names()).bodies.map((each) => each.name);",
    "await part.createReferenceSet({ name: \"bloc seul\", bodies: [bodies[0]] });",
    "await part.usePart(assembly);",
    "await part.setComponentProperties(support.id, { referenceSet: \"bloc seul\" });",
  ].join("\n"),
};
