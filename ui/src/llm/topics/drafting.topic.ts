// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { methodLines } from "../reference";
import type { ReferenceTopic, TopicExample } from "./index";

const METHODS = ["newDrawing", "addSheet", "editSheet", "drawing", "addView", "removeView", "viewCurves", "addDimension", "removeDimension", "updateViews", "editView", "copyView", "removeSheet", "editDimension", "titleBlock", "setTitleBlock", "addAnnotation", "annotations", "editAnnotation", "removeAnnotation", "addCenterlines", "addBalloons", "exportDrawing", "usePart"];

/** The part every example draws: a plate 100 x 60 x 20 from the origin, a through hole of 20 at its centre. */
export const PLATE = `await part.addFeature("block", { dx: 100, dy: 60, dz: 20 });
await part.addFeature("cylinder", { point: [50, 30, -1], diameter: 20, height: 22, boolean: "subtract" });`;

export const THREE_VIEWS = `${PLATE}
const { sheet } = await part.newDrawing({ size: "A3", scale: 1, projection: "first" });
// The front view sees X to the right and Z up: the plate spans x 60 to 160 and y 200 to 220 of the sheet.
const front = await part.addView({ type: "base", sheet, orientation: "front", origin: [60, 200] });
// First angle: the view from above goes below the front, the view from the left on its right.
await part.addView({ type: "projected", parent: front, side: "below", distance: 90 });
await part.addView({ type: "projected", parent: front, side: "right", distance: 180 });
const d = await part.drawing();
print(d.sheets.map((s) => \`\${s.size} \${s.width} x \${s.height}, scale \${s.scale}, \${s.views} views\`).join("; "));
print(d.views.map((v) => \`\${v.type} \${v.orientation ?? "from " + v.parent} at \${v.scale}\`).join(", "));`;

export const DIMENSIONS = `${PLATE}
await part.newDrawing({ size: "A3", scale: 1 });
const top = await part.addView({ type: "base", orientation: "top", origin: [80, 150] });
// Pick the curves by where they lie on the sheet; a curve's ref is what a dimension takes.
const { curves } = await part.viewCurves(top);
const lines = curves.filter((c) => c.type === "line");
const vertical = lines.filter((c) => Math.abs(c.start[0] - c.end[0]) < 1e-6).sort((a, b) => a.start[0] - b.start[0]);
const horizontal = lines.filter((c) => Math.abs(c.start[1] - c.end[1]) < 1e-6).sort((a, b) => a.start[1] - b.start[1]);
const [left, right] = [vertical[0], vertical[vertical.length - 1]];
const [bottom, upper] = [horizontal[0], horizontal[horizontal.length - 1]];
const hole = curves.find((c) => c.type === "circle");
const width = await part.addDimension({ view: top, references: [left.ref, right.ref], position: [(left.start[0] + right.start[0]) / 2, upper.start[1] + 10] });
const depth = await part.addDimension({ view: top, references: [bottom.ref, upper.ref], position: [right.start[0] + 12, (bottom.start[1] + upper.start[1]) / 2] });
const bore = await part.addDimension({ view: top, references: [hole.ref], type: "diameter", position: [hole.center[0] + 25, hole.center[1] + 20] });
print([width, depth, bore].map((each) => \`\${each.type} \${each.value} "\${each.text}"\`).join(", "));`;

export const SECTION_AND_DETAIL = `${PLATE}
await part.newDrawing({ size: "A3", scale: 1 });
const top = await part.addView({ type: "base", orientation: "top", origin: [60, 180] });
// A section line through one point of its parent (mm at full scale, the parent's own frame: X and Y of the part for a top view),
// straight across the side the section goes: below or above cut along x.
const section = await part.addView({ type: "section", parent: top, line: { points: [[50, 30]] }, side: "below", distance: 100 });
// A detail of the hole's edge at 2:1: its centre on the parent, its own centre at origin on the sheet.
await part.addView({ type: "detail", parent: top, center: [60, 30], radius: 15, origin: [330, 200], scale: 2 });
const cut = await part.viewCurves(section);
print(\`cut \${cut.cutAreas.reduce((a, b) => a + b, 0)} mm2\`);
print((await part.drawing()).views.map((v) => \`\${v.type}\${v.label ? " " + v.label : ""} at \${v.scale}\`).join(", "));`;

export const RESCALE = `${PLATE}
const { sheet } = await part.newDrawing({ size: "A4", scale: 1 });
const top = await part.addView({ type: "base", orientation: "top", origin: [40, 120] });
const { curves } = await part.viewCurves(top);
const circle = curves.find((c) => c.type === "circle");
await part.addDimension({ view: top, references: [circle.ref], position: [circle.center[0] + 20, circle.center[1] + 15] });
// The views drawn at the sheet's scale follow it; a dimension keeps the size of the part.
await part.editSheet(sheet, { scale: "1:2" });
const d = await part.drawing();
print(\`views at \${d.views.map((v) => v.scale).join(", ")}, \${d.dimensions.map((each) => each.type + " " + each.value).join(", ")}\`);`;

export const TITLE_AND_NOTES = `${PLATE}
await part.newDrawing({ size: "A3", scale: 1 });
const top = await part.addView({ type: "base", orientation: "top", origin: [60, 150] });
// Only the fields marked editable are typed; scale, size and sheet come from the drawing.
await part.setTitleBlock({ title: "Plate", creator: "A. Martin", drawingNumber: "PL-001" });
const marks = await part.addCenterlines([top]);
await part.addAnnotation("note", { text: "BREAK SHARP EDGES", origin: [30, 60] });
// A hole callout's leader ends on the circle of the hole, where \`at\` falls on it.
const hole = (await part.viewCurves(top)).curves.find((c) => c.type === "circle");
await part.addAnnotation("holeCallout", { view: top, leaders: [{ reference: hole.ref, at: [hole.center[0] + hole.radius, hole.center[1]] }], origin: [hole.center[0] + 40, hole.center[1] + 40] });
const fields = await part.titleBlock();
print(fields.filter((f) => ["title", "creator", "drawingNumber"].includes(f.key)).map((f) => \`\${f.key} \${f.value}\`).join(", "));
print(\`centre lines: \${marks.map((m) => m.kind).join(", ")}\`);
print((await part.annotations()).map((a) => a.kind + (a.lines ? " " + a.lines.join(" / ") : a.text ? " " + a.text : "")).join("; "));`;

export const PARTS_LIST = `// A parts list is of an assembly: two components of one block.
const assembly = await part.currentPart();
const block = await part.newPart("block");
await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
await part.usePart(assembly);
await part.addComponent(block, "lower");
await part.addComponent(block, "upper", { origin: [0, 0, 30] });
await part.newDrawing({ size: "A3", scale: 1 });
const top = await part.addView({ type: "base", orientation: "front", origin: [100, 150] });
// A parts list on the sheet first, then a balloon for each item the view shows.
const list = await part.addAnnotation("partsList", {});
const balloons = await part.addBalloons(top);
print(list.parts.map((p) => \`\${p.item} \${p.name} x\${p.quantity}\`).join(", "));
print(\`balloons \${balloons.map((b) => b.item).join(", ")}\`);`;

export const EDIT_DIMENSION = `${PLATE}
await part.newDrawing({ size: "A4", scale: 1 });
const top = await part.addView({ type: "base", orientation: "top", origin: [40, 120] });
const hole = (await part.viewCurves(top)).curves.find((c) => c.type === "circle");
const bore = await part.addDimension({ view: top, references: [hole.ref], position: [hole.center[0] + 25, hole.center[1] + 20] });
// Its text typed, then the view renamed and moved; the dimension keeps its value.
const shown = await part.editDimension(bore.id, { text: "Ø20 H7" });
await part.editView(top, { name: "Top of plate", origin: [50, 130] });
print(\`\${shown.type} \${shown.value} "\${shown.text}", view \${(await part.drawing()).views[0].name}\`);`;

export const DRAFTING_EXAMPLES: readonly TopicExample[] = [
  { title: "a drawing of a plate in three views, first angle, on A3 at 1:1", code: THREE_VIEWS, printed: ["A3 420 x 297, scale 1, 3 views", "base front at 1, projected from 1 at 1, projected from 1 at 1"] },
  { title: "the width, depth and hole diameter dimensioned on a top view", code: DIMENSIONS, printed: ['horizontal 100 "100", vertical 60 "60", diameter 20 "Ø20"'] },
  { title: "a section through the hole and a detail at 2:1", code: SECTION_AND_DETAIL, printed: ["cut 1600 mm2", "base at 1, section A at 1, detail B at 2"] },
  { title: "the sheet rescaled to 1:2, its views and dimension following", code: RESCALE, printed: ["views at 0.5, diameter 20"] },
  { title: "the title block filled, centre marks, a note and a hole callout", code: TITLE_AND_NOTES, printed: ["title Plate, creator A. Martin, drawingNumber PL-001", "centre lines: centerMark", "centerMark; note BREAK SHARP EDGES; holeCallout Ø20 THRU"] },
  { title: "a parts list and its balloons", code: PARTS_LIST, printed: ["1 block x2", "balloons 1"] },
  { title: "a dimension's text typed, its view renamed and moved", code: EDIT_DIMENSION, printed: ['diameter 20 "Ø20 H7", view Top of plate'] },
];

const NOTES = [
  "A drawing is a document of its own that shows one part. Order of work:",
  "1. On the part: part.newDrawing({ size, orientation, scale, projection }) makes its drawing (A3 landscape, scale 1, first angle by default; size A0 to A4 or { width, height } mm; scale 0.5 or \"1:2\") with one sheet, shows it, and makes it the current document: every call after acts on the drawing. part.usePart(doc) goes back to the part, by the doc newDrawing or currentPart() answered.",
  '2. Views: part.addView({ type: "base", orientation, origin, scale? }) on the first sheet unless sheet is given. orientation top (X right, Y up), front (X right, Z up), right (Y, Z), back, left, bottom, isometric, trimetric. origin is the point of the sheet in mm where the point (0, 0) of the part falls in that view: a part spanning 0 to L along the view\'s x lies from origin x to origin x + L x scale. The sheet is y up from its lower left corner; the title block fills its lower right corner.',
  '3. Projected views: { type: "projected", parent, side: right | left | above | below, distance } (mm on the sheet from the parent\'s origin to its own). In first angle (ISO) the view from above goes below, the view from the left on the right; in third angle on the side it is seen from. Leave the size of the part times the scale, plus a gap, as distance.',
  '4. Section views: { type: "section", parent, line: { points }, side, distance }; points in mm of the parent at full scale, in its own frame (for a top view, X and Y of the part). One point: a straight cut through it, across the side (below or above: a cut along x). Several points: a stepped cut. Labels A, B... come by themselves; viewCurves(section).cutAreas gives the areas of the cut.',
  '5. Detail views: { type: "detail", parent, center, radius, origin, scale } (center and radius on the parent at full scale; origin on the sheet where the centre falls; scale 2 or "2:1"); boundary: "rectangular" with size [w, h] instead of radius.',
  "6. Dimensions: part.viewCurves(view) lists the visible curves of a view in sheet mm (lines start and end, circles center and radius, scaled). Pick them by position, then part.addDimension({ view, references: [a.ref, b.ref], position, type? }): two parallel lines give their distance (horizontal or vertical as they lie), one line its length, a circle its diameter (type radius for a radius), two lines at an angle the angle; { ...c.ref, point: \"start\" | \"end\" | \"center\" } takes a point of a curve. position is where the text goes on the sheet. The answer is the dimension with its value in mm of the part, whatever the scale.",
  "7. Reading: part.drawing() lists sheets (size, scale), views (type, scale drawn at, parent, label) and dimensions (type, value, text); describe_part shows the same. After the part changes, part.updateViews() redraws what is out of date.",
  "8. Sheets: part.addSheet(fields) adds one, part.editSheet(id, changes) changes its size, scale (views drawn at it follow) or projection (refused while it holds a projected view). part.exportDrawing(\"pdf\" | \"svg\" | \"dxf\") hands the file.",
  "9. Editing: part.editView(view, { name, origin, scale, orientation, options: { hidden, smooth, label }, sheet }) changes a view; part.copyView(view, { sheet, origin }) copies a base or projected one; part.editDimension(id, { position, text, precision, tolerance, before, after }) changes a dimension (text null writes the value again; a parts list is of an assembly drawing); part.removeSheet(id).",
  "10. Title block: part.titleBlock() lists its fields (key, label, value, editable); part.setTitleBlock({ title, creator, approver, drawingNumber, material, ... }) types those marked editable, null gives one its default back. Scale, size, projection and sheet come from the drawing.",
  '11. Annotations: part.addAnnotation(kind, fields) answers it laid out; part.annotations() reads them all (a note\'s text with its references read, a hole callout\'s lines, a parts list\'s rows), part.editAnnotation(id, changes) and part.removeAnnotation(id). note { text, origin, leaders? } (text may hold <W@title> or <X@expression>). Leaders end on a curve of a view: [{ reference: curve.ref, at: [x, y] }], at a point of the sheet on that curve; or [{ point: [x, y] }]. part.addCenterlines(views?) puts centre marks on holes and centrelines on cylinders seen from the side; by hand, centerMark { view, references: [circle.ref] }, centerline { view, references: [line.ref, line.ref] }, boltCircle and circularCenterline on three centres at least. holeCallout { view, leaders: [{ reference: circle.ref, at }], origin }. Tables: partsList {} on the first sheet, then part.addBalloons(view) for every item, or balloon { view, leaders }; tabularNote, revisionTable, holeTable { view, references: [origin point ref] }. crosshatch { view, boundary: { point: [x, y] } } fills the region around a point of the sheet (pattern general, steel, bronze, lead; distance, angle). Symbols: featureControlFrame, datumFeature, datumTarget, surfaceFinish, weld take the fields of their dialogs, as part.addPmi does on the model.',
  "Not in the journal: the sketch of a sheet, breaks and break-out sections, and the borders and zones: say they are made by hand in the drawing.",
];

export const topic: ReferenceTopic = {
  name: "drafting",
  summary: "drawings of a part: sheets, base, projected, section and detail views, dimensions, reading a sheet",
  workshop: "drafting",
  text: () => [...NOTES, "Methods:", ...methodLines(METHODS), ...DRAFTING_EXAMPLES.flatMap((each) => [`example, ${each.title}:`, "```js", each.code, "```"])].join("\n"),
  examples: DRAFTING_EXAMPLES,
};
