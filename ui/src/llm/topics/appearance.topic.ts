// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { methodLines } from "../reference";
import type { ReferenceTopic } from "./index";

const METHODS = ["setDisplay", "visualMaterials", "setVisualMaterial", "looks", "materials", "assignMaterial", "saveMaterial", "removeMaterial", "setDensity"];

export const PAINTED_PLATE = `// A plate 80 x 50 x 10 with a hole: the body red, its top face translucent blue, the bore in brushed steel.
const plate = await part.addFeature("block", { dx: 80, dy: 50, dz: 10 });
await part.addFeature("cylinder", { point: [40, 25, -1], diameter: 10, height: 12, boolean: "subtract" });
const [body] = (await part.findBodies()).names;
await part.setDisplay(body, { color: "Red" });
await part.setDisplay(\`box:\${plate}:zmax\`, { color: "#3366cc", translucency: 40 });
const bore = (await part.findFaces({ surface: ["cylinder"] })).names;
await part.setVisualMaterial(bore, "Brushed Steel");
const look = (await part.looks()).bodies[0];
print(\`\${look.color}, \${look.faces.length} faces of their own: \${look.faces.map((each) => [each.color, each.translucency, each.visualMaterial].filter(Boolean).join(" ")).join(", ")}\`);`;

export const PAINTED_SCREWS = `// Two screws and a plate in an assembly: the screws red, the plate anodized blue, read back.
const assembly = await part.currentPart();
const screw = await part.newPart("vis");
await part.addFeature("cylinder", { point: [0, 0, 0], diameter: 6, height: 20 });
const plate = await part.newPart("platine");
await part.addFeature("block", { dx: 60, dy: 30, dz: 8 });
await part.usePart(assembly);
await part.addComponent(plate, "platine");
await part.addComponent(screw, "vis-1", { origin: [15, 15, 8] });
await part.addComponent(screw, "vis-2", { origin: [45, 15, 8] });
const all = await part.components();
const screws = all.filter((each) => each.partName === "vis").map((each) => ({ component: each.id }));
await part.setDisplay(screws, { color: "Red" });
await part.setVisualMaterial({ component: all.find((each) => each.name === "platine").id }, "Anodized Aluminium Blue");
print((await part.looks()).components.map((each) => \`\${each.name} \${each.color ?? each.visualMaterial}\`).join(", "));`;

export const ALUMINIUM_MASS = `// A plate 100 x 60 x 10 in aluminium 6061, its mass by the library's density; then a material of its own.
await part.addFeature("block", { dx: 100, dy: 60, dz: 10 });
const alu = (await part.materials()).find((each) => /6061/.test(each.name));
await part.assignMaterial(alu.name);
const { volume, mass } = await part.measureBody();
print(\`\${alu.name}: \${alu.density} kg/m3, \${volume.toFixed(0)} mm3, \${(mass * 1000).toFixed(1)} g\`);
await part.saveMaterial({ name: "Cast aluminium", from: alu.name, density: 2650 });
await part.assignMaterial("Cast aluminium", [(await part.looks()).bodies[0].body]);
const look = (await part.looks()).bodies[0];
print(\`\${look.material} (\${look.materialSource}): \${look.density} kg/m3, \${((await part.measureBody()).mass * 1000).toFixed(1)} g\`);`;

const NOTES = [
  "How objects look (colour, translucency, line font and width, visual materials) and what bodies are made of (physical materials, density). The words color, colour, paint, transparency, opacity, finish, appearance and texture all mean this topic.",
  'Colours are those of the Edit Object Display palette, by name: Default, Red, Orange, Yellow, Green, Cyan, Blue, Purple, Light Gray, Dark Gray, or "#rrggbb"; null or "Default" takes the colour away. No [r, g, b] list.',
  "Translucency goes from 0 (opaque) to 100. A face takes a colour and a translucency; an edge or a curve a font (solid, dashed, phantom, centerline, dotted, longDashed, dottedDashed) and a width in mm.",
  'Objects: a body, face or edge by its name (part.findBodies(), part.findFaces(), part.names()), { feature: id } for a sketch, datum or curve (a feature that made bodies stands for its bodies), { component: id } or { component: [id, id] } for a component of the assembly, { component: id, faces: [names of its part] } for faces of a component. A list does several in one step.',
  'In an assembly, setDisplay on { component } colours that component as the assembly shows it, over the colours of its part, which stays as it is; to colour the part itself everywhere it is used, part.setWorkPart(id) and set its bodies.',
  "Visual materials (part.visualMaterials()) are how a body shows in shaded views and renders: metals, plastics, paints, glass. A physical material (part.materials()) gives density, moduli and strengths, and a body without a visual material takes its colour.",
  "Mass: part.measureBody() weighs by the density of each body's material, kg; quote the material and its density from part.materials(), never from memory. A body without a material weighs 7830.64 kg/m3 unless part.setDensity gives it one.",
  "part.looks() reads it all back, per body (colour, translucency, visual material, faces of their own, material, density) and per component with a display of its own.",
];

export const topic: ReferenceTopic = {
  name: "appearance",
  summary: "colours, translucency, line display, visual materials, physical materials and density",
  workshop: "colours, materials",
  text: () =>
    [
      ...NOTES,
      "Methods:",
      ...methodLines(METHODS),
      "example, a plate painted, a face translucent, the bore in a visual material:",
      "```js",
      PAINTED_PLATE,
      "```",
      "example, the screws of an assembly painted red:",
      "```js",
      PAINTED_SCREWS,
      "```",
      "example, a plate in aluminium 6061 and its mass, then a material of its own:",
      "```js",
      ALUMINIUM_MASS,
      "```",
    ].join("\n"),
  examples: [
    { title: "a plate painted, a face translucent, the bore in a visual material", code: PAINTED_PLATE, printed: ["Red, 2 faces of their own: #3366cc 40, Brushed Steel"] },
    { title: "the screws of an assembly painted red", code: PAINTED_SCREWS, printed: ["platine Anodized Aluminium Blue, vis-1 Red, vis-2 Red"] },
    { title: "a plate in aluminium 6061 and its mass, then a material of its own", code: ALUMINIUM_MASS, printed: ["Aluminium 6061-T6: 2700 kg/m3, 60000 mm3, 162.0 g", "Cast aluminium (body): 2650 kg/m3, 159.0 g"] },
  ],
};
