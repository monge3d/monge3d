// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { apart, components } from "../checks.js";

/** A frame 60 x 40 x 10, a part of its own made by an earlier run, placed once in the assembly as "cadre". */
const START = `const frame = await part.newPart("cadre_frame");
const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 60, height: 40 }] });
await part.addFeature("extrude", { sketch: s, end: 10 });
await part.usePart(await part.displayedPart());
await part.addComponent(frame, "cadre");`;

/** Both components show the frame part made before, named after it: not a copy built again. */
const sameFrame = {
  name: "cadre and cadre2 show the part cadre_frame made before",
  test: async ({ state, client }) => {
    const found = (state.assembly?.components ?? []).filter((each) => each.name === "cadre" || each.name === "cadre2");
    if (found.length !== 2) return `components ${found.map((each) => each.name).join(", ")}`;
    if (found.some((each) => each.partName !== "cadre_frame")) return `parts ${found.map((each) => JSON.stringify(each.partName)).join(", ")}`;
    if (found[0].doc !== found[1].doc) return "two different parts";
    const features = (await client.documentState(found[0].doc)).features.length;
    return features === 2 || `the frame part has ${features} features`;
  },
};

export default {
  id: "cadre-reutilise",
  prompt: "Ajoute un deuxième exemplaire du cadre, nommé « cadre2 », 100 mm plus loin en x. Ne reconstruis pas la pièce du cadre : elle est déjà ouverte.",
  start: START,
  checks: [components(2, ["cadre", "cadre2"]), sameFrame, apart("cadre", "cadre2", "x", [99.99, 100.01])],
  fake: [
    "const open = await part.openDocuments();",
    "print(open.map((each) => each.doc + \" \" + each.name + \" \" + each.kind).join(\", \"));",
    'await part.addComponent("cadre_frame", "cadre2", { origin: [100, 0, 0] });',
  ].join("\n"),
};
