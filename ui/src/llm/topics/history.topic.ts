// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { methodLines } from "../reference";
import type { ReferenceTopic, TopicExample } from "./index";

const METHODS = [
  "reorderFeature", "makeCurrent", "dependents", "groups", "groupFeatures", "editGroup", "ungroup", "copyBodies", "pasteBodies",
  "namedViews", "saveView", "deleteView", "sections", "saveSection", "renameSection", "deleteSection",
  "family", "setFamily", "familyMembers", "verifyFamily", "createFamilyParts", "updateFamilyParts",
  "importIges", "importDxf", "export3mf", "measureRadius", "measureAxis", "measureCurvature", "addMeasuredExpression",
];

/** A plate 60 x 40 x 10 with two holes of 8, the second hole moved before the first, rolled back to the block and forward again, then grouped. */
export const REORDERED = `const block = await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
const left = await part.addFeature("cylinder", { point: [15, 20, -1], diameter: 8, height: 12, boolean: "subtract" });
const right = await part.addFeature("cylinder", { point: [45, 20, -1], diameter: 8, height: 12, boolean: "subtract" });
await part.reorderFeature(right, { before: left });
print(\`order \${(await part.features()).map((each) => each.id).join(" ")}\`);
// Rolled back, the part is what it was after that feature; a new feature would be inserted there.
await part.makeCurrent(block);
print(\`rolled back to the block: \${(await part.measureBody()).volume.toFixed(1)}\`);
await part.makeCurrent(0);
print(\`last feature current again: \${(await part.measureBody()).volume.toFixed(1)}\`);
await part.groupFeatures("Holes", [left, right]);
for (const group of await part.groups()) print(\`\${group.name}: \${group.features.join(" ")}\`);`;

/** A block whose width is an expression: a view and a section saved, a family of two widths verified, one member made. */
export const FAMILY = `await part.addExpression("w", "60", "length");
await part.addFeature("block", { dx: "w", dy: 40, dz: 10 });
await part.saveView("Front", { orientation: "front", half: 60 });
await part.saveSection("Middle", { origin: [0, 20, 0], normal: [0, 1, 0], xAxis: [1, 0, 0] });
await part.setFamily({ columns: ["w"], rows: [{ name: "W40", values: ["40"] }, { name: "W80", values: ["80"] }] });
for (const row of await part.verifyFamily()) print(\`\${row.name}: \${row.valid ? "valid" : row.message}\`);
const made = await part.createFamilyParts(["W80"]);
print(\`made \${made.members.map((each) => each.name).join(", ")}\`);
print(\`views \${(await part.namedViews()).map((each) => each.name).join(", ")}; sections \${(await part.sections()).map((each) => each.name).join(", ")}\`);`;

/** The bore of a plate measured, its diameter kept as an expression that follows the part, and the part exported as 3MF. */
export const MEASURED = `await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
const hole = await part.addFeature("cylinder", { point: [30, 20, -1], diameter: 8, height: 12, boolean: "subtract" });
const bore = (await part.findFaces({ surface: ["cylinder"] })).names[0];
const rim = (await part.findEdges({ curve: ["circle"] })).names[0];
print(\`radius \${(await part.measureRadius(bore)).radius}, axis \${(await part.measureAxis(bore)).direction.map(Math.abs).join(" ")}, curvature of the rim \${(await part.measureCurvature(rim)).maximum.toFixed(3)}\`);
const name = await part.addMeasuredExpression({ measure: "diameter", of: bore });
const value = async () => (await part.expressions()).find((each) => each.name === name).value;
print(\`\${name} = \${await value()}\`);
await part.editFeature(hole, { point: [30, 20, -1], diameter: 10, height: 12, boolean: "subtract" });
print(\`\${name} = \${await value()}\`);
print(\`3MF: \${(await part.export3mf("plate.3mf")) > 1000 ? "written" : "empty"}\`);`;

/** A rectangle 20 x 10 of a DXF file made a sketch, then a body 5 high. */
export const DXF = `const line = (x1, y1, x2, y2) => ["0", "LINE", "8", "0", "10", x1, "20", y1, "30", 0, "11", x2, "21", y2, "31", 0];
const dxf = ["0", "SECTION", "2", "ENTITIES", ...line(0, 0, 20, 0), ...line(20, 0, 20, 10), ...line(20, 10, 0, 10), ...line(0, 10, 0, 0), "0", "ENDSEC", "0", "EOF"].join("\\n");
const sketch = await part.importDxf(dxf);
await part.addFeature("extrude", { sketch, end: 5 });
print(\`volume \${(await part.measureBody()).volume.toFixed(1)}\`);`;

export const HISTORY_EXAMPLES: readonly TopicExample[] = [
  { title: "two holes reordered, the part rolled back to the block and forward, the holes grouped", code: REORDERED, printed: ["order 1 3 2", "rolled back to the block: 24000.0", "last feature current again: 22994.7", "Holes: 2 3"] },
  { title: "a view, a section and a family of two widths", code: FAMILY, printed: ["W40: valid", "W80: valid", "made W80", "views Front; sections Middle"] },
  { title: "a bore measured, its diameter kept as an expression, the part exported as 3MF", code: MEASURED, printed: ["radius 4, axis 0 0 1, curvature of the rim 0.250", "p5 = 8", "p5 = 10", "3MF: written"] },
  { title: "the rectangle of a DXF file made a body", code: DXF, printed: ["volume 1000.0"] },
];

const NOTES = [
  "History and the part as a whole. Features, groups, views, sections and families are of the current part; an id that is not a feature, a group, a view, a section or a family row is refused with the list of those the part has.",
  "1. Order: part.reorderFeature(id, { before: other }) or { after: other } moves a feature in the history; the part is rebuilt, and a move that would put a feature before what it uses is refused. part.makeCurrent(id) rolls the part back to just after a feature (the later ones stay in the history, unbuilt, and a feature added now is inserted there); part.makeCurrent(0) makes the last one current again. Leave it so before ending a journal. part.dependents(id) lists what depends on a feature: read it before removeFeature.",
  "2. Groups: part.groupFeatures(name, ids, { groups, parent }) answers the group id; a group holds features and other groups (groups: ids or names), each in one group at most; made with parent, it goes inside that group and takes from it the members listed. part.groups() lists them, a group's `groups` being those it holds; part.editGroup(group, { name, features, groups }) and part.ungroup(group) take the id or the name; ungrouping moves its features and groups up into the group that held it.",
  "3. Bodies: part.copyBodies(names) keeps copies in the journal's clipboard; part.pasteBodies() adds them as bodies without history to the current part, which part.usePart may have changed since: that copies a body from a part to another.",
  "4. Saved views and sections (kept with the part, shown in its tree): part.saveView(name, { orientation: \"front\" | \"top\" | \"right\" | \"back\" | \"bottom\" | \"left\" | \"isometric\" | \"trimetric\" or a quaternion, centre, half }); a journal has no camera, so a view is saved from what it says, and nothing here moves the window's camera. part.saveSection(name, { type: \"one\" | \"two\" | \"box\", origin, normal, xAxis, offset, thickness, size }) cuts away the side `normal` points to; part.deleteView, part.renameSection and part.deleteSection take the name whatever its case.",
  "5. Part families: the columns are constant expressions of the part, a row a member with one text per column (\"40\", or a formula); part.setFamily({ columns, rows, features?, folder? }) keeps the table (null takes it away), part.family() reads it, part.verifyFamily(rows?) builds each member without keeping it and says which feature fails, part.createFamilyParts(rows?) and part.updateFamilyParts(rows?) make or refresh the members (every row without names), part.familyMembers(rows?) lists them with the document of those open. A journal writes no file: the window writes the member files.",
  "6. Files: part.importIges(text) adds an IGES file's bodies as the STEP one does; part.importDxf(text, { layers, unitLength, plane }) adds a sketch of its curves in mm (a closed loop of lines gives a profile to extrude, a sketch plane the default XY) and answers the sketch id; part.export3mf(name, { tolerance, angle, unit }) hands a 3MF package to the user as the other exports do.",
  "7. Measures: part.measureRadius(face or edge name), part.measureAxis(name) (a point and a direction, or the centre of a sphere) and part.measureCurvature(name) (an edge: samples with curvature in 1/mm, minimum, maximum, the smallest radius being 1 / maximum; a face: the range of each curvature) take names as part.names() gives them. part.addMeasuredExpression({ measure: \"length\" | \"radius\" | \"diameter\" | \"distance\" | \"angle\" | \"centroid\", of, to, name, associative }) keeps a measure as an expression (p1, p2... by default), measured again when the part changes unless associative is false; centroid is a point expression of a body.",
  "Not here: Undo and Redo (a journal is one step of Undo; to go back, edit or remove what was added), applying a view to the window's camera, and the part's files written to disk.",
];

export const topic: ReferenceTopic = {
  name: "history",
  summary: "reordering and rolling back features, groups, copying bodies, saved views and sections, part families, IGES and DXF import, 3MF, radius and curvature, measures as expressions",
  workshop: "history",
  text: () => [...NOTES, "Methods:", ...methodLines(METHODS), ...HISTORY_EXAMPLES.flatMap((each) => [`example, ${each.title}:`, "```js", each.code, "```"])].join("\n"),
  examples: HISTORY_EXAMPLES,
};
