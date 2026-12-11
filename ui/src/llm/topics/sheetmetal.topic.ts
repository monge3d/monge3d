// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { methodLines } from "../reference";
import type { ReferenceTopic, TopicExample } from "./index";

const METHODS = ["setSheetMetalPreferences", "sheetMetalPreferences", "addProfileSketch", "flatPattern", "exportFlatPattern", "findFaces", "findEdges", "measureDistance"];

export const L_BRACKET = `await part.setSheetMetalPreferences({ thickness: 2, radius: 2 });
// The base tab: a closed profile made 2 thick upward; a loop inside it is a cutout.
const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 60, height: 40, corner: [0, 0] }, { type: "circles", diameter: 6, at: [[20, 20]] }] });
const tab = await part.addFeature("sheetTab", { sketch: s });
// The edge between the top face and the side of curve 102 (x = 60); the flange turns up, toward the top face.
const flange = await part.addFeature("sheetFlange", { edge: { type: "edge", name: \`edge(tab:\${tab}:end|tab:\${tab}:side:102)\` }, length: 30 });
// A hole through the flange after it is made: the flat pattern carries it.
await part.addFeature("cylinder", { point: [50, 20, 20], axis: { type: "datum", name: "X" }, diameter: 6, height: 20, boolean: "subtract" });
await part.addFeature("sheetFlatPattern", {});
const blank = await part.flatPattern();
print(\`blank \${blank.width.toFixed(2)} x \${blank.height.toFixed(2)}, \${blank.bends.map((each) => each.label).join(", ")}, \${blank.interiorCutouts} cutouts\`);`;

export const TRAY = `await part.setSheetMetalPreferences({ thickness: 2, radius: 2 });
// The base 100 x 60 with a square relief of 3 at each corner, drawn in its profile: sides 101, 104, 107 and 110 are its edges.
const notched = [[3, 0], [97, 0], [97, 3], [100, 3], [100, 57], [97, 57], [97, 60], [3, 60], [3, 57], [0, 57], [0, 3], [3, 3]];
const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "polygon", points: notched }] });
const tab = await part.addFeature("sheetTab", { sketch: s });
// bendOutside: each bend starts at its edge and the base keeps its size; each web runs 15 past its bend.
for (const side of [101, 104, 107, 110])
  await part.addFeature("sheetFlange", { edge: { type: "edge", name: \`edge(tab:\${tab}:end|tab:\${tab}:side:\${side})\` }, length: 15, lengthReference: "web", inset: "bendOutside" });
const flat = await part.addFeature("sheetFlatSolid", {});
const formed = await part.measureBody(String(tab));
const laid = await part.measureBody(String(flat));
print(\`formed \${formed.volume.toFixed(0)} mm3, flat \${laid.volume.toFixed(0)} mm3\`);`;

export const HEM = `await part.setSheetMetalPreferences({ thickness: 2, radius: 2 });
const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 100, height: 50, corner: [0, 0] }] });
const tab = await part.addFeature("sheetTab", { sketch: s });
await part.addFeature("sheetFlange", { edge: { type: "edge", name: \`edge(tab:\${tab}:end|tab:\${tab}:side:103)\` }, length: 20, lengthReference: "web", inset: "bendOutside" });
// The edges of a flange are named by faces that come from its tool: take the straight edge nearest a point.
const edgeNear = async (at) => {
  let best = null;
  for (const name of (await part.findEdges({ curve: ["line"] })).names) {
    const { distance } = await part.measureDistance({ type: "edge", name }, { type: "point", at });
    if (!best || distance < best.distance) best = { name, distance };
  }
  return { type: "edge", name: best.name };
};
// The outer edge of the flange's free end (y = 54, z = 24): the hem folds outward, 8 long past its half turn.
await part.addFeature("sheetHem", { edge: await edgeNear([50, 54, 24]), length: 8, inset: "bendOutside" });
// The two corners of the base on y = 0, edges across the thickness, rounded 5.
await part.addFeature("sheetBreakCorner", { edges: [104, 102].map((side) => ({ type: "edge", name: \`edge(tab:\${tab}:side:101|tab:\${tab}:side:\${side})\` })), radius: 5 });
await part.addFeature("sheetFlatPattern", {});
const blank = await part.flatPattern();
print(\`blank \${blank.width.toFixed(2)} x \${blank.height.toFixed(2)}, \${blank.bends.length} bends\`);`;

export const BEND_AND_JOG = `await part.setSheetMetalPreferences({ thickness: 2, radius: 2 });
const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 120, height: 40, corner: [0, 0] }] });
await part.addFeature("sheetTab", { sketch: s });
// One straight line on a face of the sheet, or on a plane parallel to it, across the face.
const across = (x) =>
  part.addFeature("sketch", { plane: { type: "datum", name: "XY" }, entities: [{ id: 1, type: "point", x, y: 0 }, { id: 2, type: "point", x, y: 40 }, { id: 3, type: "line", p1: 1, p2: 2 }], constraints: [] });
await part.addFeature("sheetBend", { sketch: await across(90), angle: 90 });
await part.addFeature("sheetJog", { sketch: await across(40), height: 10 });
await part.addFeature("sheetFlatPattern", {});
const blank = await part.flatPattern();
print(\`blank \${blank.width.toFixed(2)} x \${blank.height.toFixed(2)}, \${blank.bends.length} bends\`);`;

export const SHEET_METAL_EXAMPLES: readonly TopicExample[] = [
  { title: "an L bracket in 2 mm sheet, a hole in each leg, and its blank", code: L_BRACKET, printed: ["blank 88.18 x 40.00, 1 UP 90° R2, 2 cutouts"] },
  { title: "a tray: four flanges outside a base with its corners relieved, and its flat solid", code: TRAY },
  { title: "a flange hemmed at its free end, two corners of the base rounded", code: HEM },
  { title: "a bend and a jog along sketch lines", code: BEND_AND_JOG },
];

const NOTES = [
  "A sheet metal part has one sheet metal body, made by its base tab (or a base sheetContourFlange); every later sheet feature works on it. Order of work:",
  "1. part.setSheetMetalPreferences({ thickness, radius, neutralFactor, reliefDepth, reliefWidth }): numbers in mm, radius the inside bend radius; defaults 1, 1, 0.33, 3, 3. A feature that leaves a value out follows the preference at each rebuild: to change the thickness of a whole part, change the preference, not the features.",
  '2. Base tab: sheetTab { sketch } of a closed profile (part.addProfileSketch), swept upward by the thickness (reverse: true downward); loops inside are cutouts. Its faces: tab:<id>:start (on the sketch), tab:<id>:end (the other side), tab:<id>:side:<curve> (the curves of addProfileSketch: a rectangle 101 bottom, 102 right, 103 top, 104 left; a polygon\'s side from point k is 100 + k). An edge is edge(<its two faces, sorted>): the top edge of side 102 is edge(tab:<id>:end|tab:<id>:side:102), the vertical corner of sides 101 and 104 edge(tab:<id>:side:101|tab:<id>:side:104).',
  '3. Flanges: sheetFlange { edge, length, angle = 90, lengthReference, inset, widthOption }. The edge lies between a flat face and a face of the thickness; the flange turns toward that flat face (an edge on tab:<id>:end turns up). inset: materialInside (default: the outer face of the flange flush with the edge, the base cut back by radius + thickness), materialOutside (its inner face flush), bendOutside (the bend starts at the edge, the base whole). lengthReference: inside (default, from the inner faces\' virtual sharp), outside (from the outer faces\': the overall height), web (the straight part past the bend). widthOption full, or atCenter / atEnd / fromEnd / fromBothEnds with width, distance: a relief (reliefDepth, reliefWidth, square or round) is cut at an end inside the edge.',
  "   A flange's own faces are flange:<id>:bend:..., flange:<id>:web:...: find its edges by geometry, the straight edge nearest a point (measureDistance), and a bend by its inner curved face, a cylinder of the bend radius.",
  "4. Bends and jogs: sheetBend { sketch, angle } along one straight sketch line across a flat face (on its plane or one parallel); sheetJog { sketch, height } two opposite bends lifting the side beyond by height (outside: between outer faces). Both keep the flat: the face unbent is the face as it was. sheetContourFlange { sketch } sweeps an open profile of lines and arcs (type base with width, or secondary from an edge); each corner becomes a bend.",
  "5. Hems: sheetHem { edge, length, inset } folds an edge back by a half turn, length straight past the bend.",
  "6. Cutouts: loops in the tab's sketch, or any subtract (extrude, cylinder, hole) through a web after it is made, square to the sheet; the flat pattern carries them. Not across a bend.",
  '7. Corners: sheetClosedCorner { bends: [two inner bend faces], type: "closeAndRelief" (default: the webs meet a gap apart) | "relief" (the relief alone), treatment circular (diameter) | u | v | open }, two 90 degree bends of adjacent edges of one web. A second closed corner on a bend another one used fails ("the new material does not touch the body"): for a box, draw the corner reliefs as notches in the profile of the tab, as below. sheetBreakCorner { edges, method: "blend" (radius) | "chamfer" (distance) } on edges across the thickness.',
  "8. Flat: sheetFlatSolid {} adds the part unbent as a second body; sheetFlatPattern {} adds its outline, bend lines and labels (no body). Both stay last and follow the part. part.flatPattern() then answers the blank width x height, the bends (\"1 UP 90° R2\") and cutouts; describe_part shows the blank too. sheetUnbend { bends } and sheetRebend {} unfold and fold back bends in the history.",
  "9. Export: part.exportFlatPattern(fileName?, { kinds }) writes the DXF of the last flat pattern, the blank's lower left corner at the origin.",
  "Bend allowance: the flat length of a bend is (radius + neutralFactor x thickness) x angle in radians: at radius 2, thickness 2, 0.33 and 90 degrees, (2 + 0.66) x pi/2 = 4.178. Blank of an L of outer legs a and b, both from the outer sharp: a + b - 2 (radius + thickness) + 4.178. A formed bend holds (radius + thickness/2) x thickness x angle x width of material, so the formed body weighs that much over the flat solid only for a neutral factor below 0.5.",
  "No louver, lance, bead, dimple, gusset or stamping feature: say so rather than build one from solids.",
];

export const topic: ReferenceTopic = {
  name: "sheetmetal",
  summary: "sheet metal parts: preferences, base tab, flanges, bends, hems, cutouts, corners, flat pattern and its blank",
  workshop: "sheet metal",
  text: () => [...NOTES, "Methods:", ...methodLines(METHODS), ...SHEET_METAL_EXAMPLES.flatMap((each) => [`example, ${each.title}:`, "```js", each.code, "```"])].join("\n"),
  examples: SHEET_METAL_EXAMPLES,
};
