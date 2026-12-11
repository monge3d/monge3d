// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { methodLines } from "../reference";
import type { ReferenceTopic } from "./index";

const METHODS = ["bodies", "visibility", "hide", "show", "showOnly", "showAll", "layers", "setWorkLayer", "setLayerStatus", "moveToLayer", "setLayerDefaults", "renameBody", "renameComponent", "attributes", "setAttributes", "removeAttributes"];

export const SCREWS_LAYER = `// A plate and four screws, each screw a body of its own, every body given a title.
const plate = await part.addFeature("block", { dx: 100, dy: 60, dz: 10 });
const screws = [];
for (const [x, y] of [[10, 10], [90, 10], [10, 50], [90, 50]]) screws.push(await part.addFeature("cylinder", { point: [x, y, 10], diameter: 6, height: 20, boolean: "none" }));
for (const body of await part.bodies()) await part.renameBody(body.name, body.feature === plate ? "Plate" : \`Screw \${screws.indexOf(body.feature) + 1}\`);
// The screws on layer 20, then that layer made invisible: the bodies stay visible, their layer hides them.
await part.moveToLayer(20, (await part.bodies()).filter((each) => screws.includes(each.feature)).map((each) => each.name));
await part.setLayerStatus(20, "invisible");
for (const body of await part.bodies()) print(\`\${body.title}: layer \${body.layer}, \${body.shown ? "shown" : "unseen"}\`);
const { work, statuses } = await part.layers();
print(\`work layer \${work}, \${JSON.stringify(statuses)}\`);`;

export const SHOW_ONLY = `// A base and a rib, two bodies: the base shown alone, then everything again; attributes of the part.
const base = await part.addFeature("block", { dx: 80, dy: 40, dz: 8 });
await part.addFeature("block", { origin: [0, 0, 8], dx: 8, dy: 40, dz: 40, boolean: "none" });
await part.renameBody((await part.bodies()).find((each) => each.feature === base).name, "Base");
await part.showOnly("Base");
const { bodies } = await part.visibility();
print(\`shown \${bodies.shown.length}, hidden \${bodies.hidden.length}\`);
await part.showAll();
await part.setAttributes({ Material: "S235JR", Mass: 1.25, Machined: true });
await part.removeAttributes("Machined");
const attributes = await part.attributes();
print(Object.keys(attributes).sort().map((title) => \`\${title}=\${attributes[title]}\`).join(", "));`;

export const HIDE_FEATURES = `// A plate, a datum plane and a sketch on it: hide both, read what is hidden, then show everything again.
await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
const plane = await part.addFeature("datumPlane", { plane: { type: "datum", name: "XY" }, distance: 30 });
const sketch = await part.addFeature("sketch", { plane: { type: "datum", name: "XY" }, entities: [{ id: 1, type: "point", x: 10, y: 10 }, { id: 2, type: "point", x: 50, y: 10 }, { id: 3, type: "line", p1: 1, p2: 2 }], constraints: [] });
await part.hide([{ feature: plane }, { feature: sketch }]);
print(JSON.stringify((await part.visibility()).features));
await part.showAll();
print(JSON.stringify((await part.visibility()).features));`;

const NOTES = [
  "What is shown, the layers, the names and the attributes of the user of the current part. Every change is kept in the part, saved with it and undone like any other.",
  '- Bodies: part.bodies() gives each body\'s name (what designates it), its title (the name the user gave it, shown in the part navigator), its feature, layer, `visible` and `shown`, and material. A body is given by its name or its title: "Plate" finds the body titled Plate.',
  '- Hide and show: part.hide(objects), part.show(objects), part.showOnly(objects), part.showAll(); objects are body names or titles, features as { feature: id } (below), and components as { component: id } (id from part.components()) or { component: [ids down to a nested one] }. showOnly hides every other body and component of the part.',
  "- part.visibility() reads what is shown and hidden. A body hidden has `visible` false; a body visible on an invisible layer is unseen too (`shown` false): show() answers those it could not bring into view, part.setLayerStatus(layer, \"selectable\") does.",
  '- Layers 1 to 256. part.layers() gives the work layer, the status of each layer that is not selectable, what each layer holds and the defaults by kind. part.setWorkLayer(n): new features go there. part.setLayerStatus(layers, "selectable" | "visibleOnly" | "invisible"), the work layer always selectable. part.moveToLayer(n, { bodies: [names], features: [ids] }); a list alone is of bodies.',
  "- Names: part.renameBody(body, title), part.renameComponent(id, name), part.renameFeature(id, name). The part takes the name of its file: part.saveAs renames it.",
  '- Attributes of the user, by title, each a text, a number or true / false: part.attributes(), part.setAttributes({ Material: "S235", Mass: 1.2 }), part.removeAttributes(["Mass"]); give a component\'s id as the last argument for that component\'s own.',
  "- Sketches, datum planes, axes, points and coordinate systems, curves and images are hidden as { feature: id } in hide, show and showOnly (id from part.features()): the part keeps it, saved with the file and undone as one step. part.visibility().features lists them as shown, hidden, and byDefault (sketches with no setting). part.showAll() also shows every sketch and the hidden axes and planes of the absolute system.",
  "- Not available to journals: layer categories, attributes of a body, colours and materials of display (another topic).",
];

export const topic: ReferenceTopic = {
  name: "layers",
  summary: "hiding and showing bodies and components, layers, titles of bodies and components, attributes of the user",
  workshop: "hide, show, names, attributes",
  text: () => [...NOTES, "Methods:", ...methodLines(METHODS), "example, the screws of a plate on a layer of their own, made invisible:", "```js", SCREWS_LAYER, "```", "example, a datum plane and a sketch hidden, then everything shown again:", "```js", HIDE_FEATURES, "```", "example, one body shown alone, then the attributes of the part:", "```js", SHOW_ONLY, "```"].join("\n"),
  examples: [
    {
      title: "the screws of a plate on a layer of their own, made invisible",
      code: SCREWS_LAYER,
      printed: ["Plate: layer 1, shown", "Screw 1: layer 20, unseen", "Screw 2: layer 20, unseen", "Screw 3: layer 20, unseen", "Screw 4: layer 20, unseen", 'work layer 1, {"20":"invisible"}'],
    },
    { title: "a datum plane and a sketch hidden, then everything shown again", code: HIDE_FEATURES, printed: ["{\"shown\":[],\"hidden\":[2,3],\"byDefault\":[]}", "{\"shown\":[2,3],\"hidden\":[],\"byDefault\":[]}"] },
    { title: "one body shown alone, then the attributes of the part", code: SHOW_ONLY, printed: ["shown 1, hidden 1", "Mass=1.25, Material=S235JR"] },
  ],
};
