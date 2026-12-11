// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { methodLines } from "../reference";
import type { ReferenceTopic, TopicExample } from "./index";

const METHODS = ["addPmi", "pmi", "removePmi", "findFaces", "findEdges"];

export const PLATE_DIMENSIONS = `const b = await part.addFeature("block", { origin: [0, 0, 0], dx: 80, dy: 50, dz: 10 });
await part.addFeature("cylinder", { point: [40, 25, -1], axis: { type: "datum", name: "Z" }, diameter: 12, height: 12, boolean: "subtract" });
await part.addFeature("edgeBlend", { edges: [\`edge(box:\${b}:xmax|box:\${b}:ymax)\`], radius: 5 });
const face = (side) => ({ type: "face", name: \`box:\${b}:\${side}\` });
// The length between the two end faces, 80 +/- 0.1.
await part.addPmi("linear", { refs: [face("xmin"), face("xmax")], tolerance: { type: "equalBilateral", upper: 0.1 } });
// The hole, a diameter; the rounded corner, a radius: their faces found by radius.
const hole = (await part.findFaces({ surface: ["cylinder"], radius: { min: 5.99, max: 6.01 } })).names[0];
await part.addPmi("radial", { refs: [{ type: "face", name: hole }], method: "diameter", precision: 1 });
const round = (await part.findFaces({ surface: ["cylinder"], radius: { min: 4.99, max: 5.01 } })).names[0];
await part.addPmi("radial", { refs: [{ type: "face", name: round }], method: "radius" });
for (const each of await part.pmi()) print(\`\${each.name}: \${each.type} \${each.method} \${each.value}\`);`;

export const DATUMS_AND_FRAMES = `const b = await part.addFeature("block", { origin: [0, 0, 0], dx: 80, dy: 50, dz: 10 });
await part.addFeature("cylinder", { point: [40, 25, -1], axis: { type: "datum", name: "Z" }, diameter: 12, height: 12, boolean: "subtract" });
const face = (side) => ({ type: "face", name: \`box:\${b}:\${side}\` });
// Datum A on the bottom, B on the end at x = 0: the letters come in order.
const a = await part.addPmi("datumFeature", { refs: [face("zmin")] });
const bDatum = await part.addPmi("datumFeature", { refs: [face("xmin")] });
await part.addPmi("featureControlFrame", { refs: [face("zmax")], characteristic: "flatness", tolerance: 0.05 });
await part.addPmi("featureControlFrame", { refs: [face("zmax")], characteristic: "parallelism", tolerance: 0.1, datums: [a.letter] });
// The hole's diameter, with its position frame stacked under it.
const hole = (await part.findFaces({ surface: ["cylinder"], radius: { min: 5.99, max: 6.01 } })).names[0];
const size = await part.addPmi("radial", { refs: [{ type: "face", name: hole }] });
await part.addPmi("featureControlFrame", { dimension: size.name, characteristic: "position", zone: "diameter", tolerance: 0.2, material: "M", datums: [a.letter, bDatum.letter] });
for (const each of await part.pmi())
  print(\`\${each.name}: \${each.type} \${each.letter ?? each.characteristic ?? each.value} \${each.tolerance ?? ""} \${(each.datums ?? []).join(" ")}\`.trim());`;

export const NOTE_AND_FINISH = `const b = await part.addFeature("block", { origin: [0, 0, 0], dx: 80, dy: 50, dz: 10 });
// A note without leader, two lines; a label pointing at the top face.
await part.addPmi("note", { text: "BREAK SHARP EDGES\\nISO 2768-mK" });
await part.addPmi("note", { text: "GROUND", refs: [{ type: "face", name: \`box:\${b}:zmax\` }] });
// Ra 0.8 by removal of material on the top face.
await part.addPmi("surfaceFinish", { refs: [{ type: "face", name: \`box:\${b}:zmax\` }], symbol: "removal", ra: 0.8 });
for (const each of await part.pmi()) print(\`\${each.name}: \${each.type} \${each.text?.replace(/\\n/g, " / ") ?? \`\${each.symbol} Ra \${each.ra}\`} on \${each.on.join(", ") || "nothing"}\`);`;

export const DATUM_TARGETS = `const b = await part.addFeature("block", { origin: [0, 0, 0], dx: 80, dy: 50, dz: 10 });
const bottom = { type: "face", name: \`box:\${b}:zmin\` };
// Three point targets of datum A on the bottom face, each at a point of the model on it; numbered A1, A2, A3.
for (const at of [[10, 10, 0], [70, 10, 0], [40, 40, 0]]) await part.addPmi("datumTarget", { refs: [bottom], letter: "A", target: "point", at });
// An area target of datum B, a circle of 6 on the front face.
await part.addPmi("datumTarget", { refs: [{ type: "face", name: \`box:\${b}:ymin\` }], letter: "B", target: "area", area: "circle", width: 6, at: [40, 0, 5] });
// A note laid on the plane of the front face rather than the plane inferred.
await part.addPmi("note", { text: "TARGETS PER ISO 5459", planeOn: { type: "face", name: \`box:\${b}:ymin\` } });
for (const each of await part.pmi()) print(\`\${each.name}: \${each.type} \${each.letter ?? ""}\${each.number ?? ""} \${each.target ?? each.text} on \${each.on.join(", ") || "nothing"}\`);`;

export const PMI_EXAMPLES: readonly TopicExample[] = [
  {
    title: "a plate dimensioned: a toleranced length, a hole's diameter, a corner's radius",
    code: PLATE_DIMENSIONS,
    printed: ["Linear (1): linear inferred 80", "Radial (1): radial diameter 12", "Radial (2): radial radius 5"],
  },
  {
    title: "datums, a flatness and a parallelism, and a position frame stacked under the hole's diameter",
    code: DATUMS_AND_FRAMES,
    printed: [
      "Datum Feature Symbol (1): datumFeature A",
      "Datum Feature Symbol (2): datumFeature B",
      "Feature Control Frame (1): featureControlFrame flatness 0.05",
      "Feature Control Frame (2): featureControlFrame parallelism 0.1 A",
      "Radial (1): radial 12",
      "Feature Control Frame (3): featureControlFrame position 0.2 A B",
    ],
  },
  {
    title: "a general note, a label on a face, and a surface finish",
    code: NOTE_AND_FINISH,
    printed: ["Note (1): note BREAK SHARP EDGES / ISO 2768-mK on nothing", "Note (2): note GROUND on box:1:zmax", "Surface Finish Symbol (1): surfaceFinish removal Ra 0.8 on box:1:zmax"],
  },
  {
    title: "three point targets of datum A, an area target of datum B, a note on the plane of a face",
    code: DATUM_TARGETS,
    printed: [
      "Datum Target (1): datumTarget A1 point on box:1:zmin",
      "Datum Target (2): datumTarget A2 point on box:1:zmin",
      "Datum Target (3): datumTarget A3 point on box:1:zmin",
      "Datum Target (4): datumTarget B1 area on box:1:ymin",
      "Note (1): note  TARGETS PER ISO 5459 on nothing",
    ],
  },
];

const NOTES = [
  "PMI are annotations kept with the part on its 3D model: dimensions, datum feature symbols, feature control frames, notes and surface finish symbols (ISO). They are not features: part.addPmi adds one, part.pmi() reads them all, part.removePmi(name) deletes one; describe_part lists them under pmi with what each reads.",
  'Each is on faces or edges given as { type: "face" | "edge", name }, the names of describe_part, findFaces and findEdges (a hole or a round found by its radius). The program infers its annotation plane and lays it out as on a drawing; `alternate: 1` takes the next candidate plane. A dimension is never given a value: the engine measures it, again each time it is read, so it follows the model; one whose face is gone is retained (`retained` says why).',
  "Dimensions: linear between two faces or edges, or along one straight edge (method inferred, horizontal, vertical or pointToPoint); radial on one cylindrical face, circular edge or sphere (method diameter, the default, or radius); angular between two edges or planar faces not parallel; thickness between two objects; chamfer on the face of a 45 degree chamfer; arcLength on an arc edge; ordinate (horizontal or vertical) from its first object to its second; holeCallout on a face of a hole. tolerance: { type: equalBilateral (upper), bilateral or unilateralPlus / unilateralMinus (upper, lower), limitsTwoLines, basic }, deviations in mm; precision the decimals.",
  'datumFeature: on faces, or on a dimension of a feature of size (`dimension`: its name); its letter is the next free one (A, B... no I, O, Q) unless `letter` gives one, and a letter names one symbol only. featureControlFrame: characteristic (straightness, flatness, circularity, cylindricity, lineProfile, surfaceProfile, parallelism, perpendicularity, angularity, position, concentricity, symmetry, circularRunout, totalRunout), tolerance in mm, zone "diameter" for a cylindrical zone, material "M" or "L", up to three datums by letter in order of precedence ({ letter, modifier: "M" } for a modifier). On faces, or stacked under a dimension (`dimension`), as a position on a hole\'s diameter. Form tolerances (straightness, flatness, circularity, cylindricity) take no datum; the engine refuses one and says why.',
  'note: { text } with lines separated by "\\n"; with refs, a label with a leader to the first face or edge. surfaceFinish: on faces, symbol basic, removal (machined) or noRemoval, ra in micrometres, lay, process, allAround.',
  'datumTarget: on one face, { refs: [face], letter, target: "point" | "line" | "area", at }, `at` a point of the model on that face (its middle by default); an area is circle (width its diameter) or rectangle (width, height), in mm; the number follows the targets of its letter, A1, A2. `planeOn: { type: "face", name }` lays any PMI on the plane of that planar face; adding a PMI again under its name with planeOn moves it to that plane.',
  "Names are given in order of creation, \"Linear (1)\", \"Datum Feature Symbol (2)\"; `name` names it yourself, and a name already kept replaces that PMI (to change a tolerance, add it again under its name). `views` names the model views that show it (every view by default).",
  "Not done by a journal: frames with more than one row or with modifiers other than M and L, balloons and weld symbols on the model, placing a PMI at a point of your choice (the program places each one). Say so rather than draw them with sketches or notes.",
];

export const topic: ReferenceTopic = {
  name: "pmi",
  summary: "PMI on the 3D model: dimensions, datums, feature control frames, notes, surface finish, and reading them back",
  workshop: "PMI",
  text: () => [...NOTES, "Methods:", ...methodLines(METHODS), ...PMI_EXAMPLES.flatMap((each) => [`example, ${each.title}:`, "```js", each.code, "```"])].join("\n"),
  examples: PMI_EXAMPLES,
};
