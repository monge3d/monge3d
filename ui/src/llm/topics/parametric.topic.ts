// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReferenceTopic, TopicExample } from "./index";

/** A wheel of N spokes: one spoke and a circular pattern whose count and pitch are expressions. */
export const SPOKED_WHEEL = `await part.addExpression("R", "100", "length");
await part.addExpression("t", "6", "length");
await part.addExpression("w", "10", "length");
await part.addExpression("hubD", "30", "length");
await part.addExpression("spokeD", "3", "length");
await part.addExpression("N", "16");
const Y = { type: "datum", name: "Y" };
await part.addFeature("cylinder", { point: [0, 0, 0], axis: Y, diameter: "hubD", height: "w" });
const spoke = await part.addFeature("cylinder", { point: [0, "w / 2", 0], axis: { type: "datum", name: "X" }, diameter: "spokeD", height: "R + t / 2", boolean: "unite" });
await part.addFeature("pattern", { features: [spoke], layout: "circular", axis: Y, angular: { count: "N", pitch: "360 / N" } });
const rim = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [
  { type: "rectangle", width: "t", height: "w", corner: ["R", 0] },
] });
await part.addFeature("revolve", { sketch: rim, axis: Y, boolean: "unite" });
const tried = await part.flex({ N: 12 });
print(\`N 16 -> 12: \${tried.before.solids} -> \${tried.after.solids} solid, followed \${tried.followed}, lighter \${tried.after.volume < tried.before.volume}, failed \${tried.failed.length}\`);`;

/** A plate drilled on a grid: one hole and a linear pattern in two directions, counts and pitches expressions. */
export const HOLE_GRID = `await part.addExpression("L", "120", "length");
await part.addExpression("W", "80", "length");
await part.addExpression("T", "8", "length");
await part.addExpression("e", "15", "length");
await part.addExpression("hd", "6", "length");
await part.addExpression("nx", "4");
await part.addExpression("ny", "3");
const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [
  { type: "rectangle", width: "L", height: "W", corner: [0, 0] },
] });
const plate = await part.addFeature("extrude", { sketch: s, end: "T" });
const at = await part.addProfileSketch({ plane: { type: "face", name: \`extrude:\${plate}:end\` }, shapes: [
  { type: "points", at: [["e", "e"]] },
] });
const hole = await part.addFeature("hole", { sketch: at, diameter: "hd", depthLimit: "throughBody" });
await part.addFeature("pattern", { features: [hole], layout: "linear",
  direction1: { direction: { type: "datum", name: "X" }, count: "nx", pitch: "(L - 2 * e) / (nx - 1)" },
  direction2: { direction: { type: "datum", name: "Y" }, count: "ny", pitch: "(W - 2 * e) / (ny - 1)" } });
const tried = await part.flex({ nx: 5, ny: 4 });
print(\`12 -> 20 holes: followed \${tried.followed}, \${tried.after.faces - tried.before.faces} faces more, failed \${tried.failed.length}\`);`;

const EXAMPLES: readonly TopicExample[] = [
  { title: "a wheel of N spokes, then N tried at 12", code: SPOKED_WHEEL, printed: ["N 16 -> 12: 1 -> 1 solid, followed true, lighter true, failed 0"] },
  { title: "a plate drilled on a grid, then the counts tried higher", code: HOLE_GRID, printed: ["12 -> 20 holes: followed true, 8 faces more, failed 0"] },
];

const text = (): string =>
  [
    "A parametric part follows its design values: change one and every feature it drives rebuilds.",
    "- Intent first. For a new part or assembly, say in two or three lines of the answer its master values and what each drives (wheel diameter -> spoke length, spoke count -> angular pitch), the references everything stands on (datum planes and axes, a master sketch), and its repetitions and symmetries; then build in that order, the references first.",
    "- A design value is one expression; a size or place that follows from it is a formula of it (\"R + t / 2\"), never a number computed in JavaScript.",
    '- A repeated shape is one feature and a pattern ("pattern": layout "linear" with direction1 and direction2, "circular" with axis and angular, "along" a curve), its count and pitch expressions, or a mirror ("mirrorFeature"); never a JavaScript loop that adds N features: those are N features no expression links.',
    "- Place a feature on what exists: a face of the body, a datum plane or axis, an edge; or by formulas of expressions.",
    "- Sketches as shapes with part.addProfileSketch: fully constrained, their sizes and places dimensions.",
    "- Check at the end: part.flex({ name: value, ... }) sets trial values, rebuilds, answers before and after (solids, volume, area, faces, edges), the features that failed and whether the part followed, then sets every formula back. Try each master value; a value that changes nothing drives nothing.",
    ...EXAMPLES.flatMap((each) => [`${each.title}:`, "```js", each.code, "```"]),
  ].join("\n");

export const topic: ReferenceTopic = {
  name: "parametric",
  summary: "design intent, expressions, patterns and mirrors in place of copies, and part.flex to check a part follows its values",
  text,
  examples: EXAMPLES,
};
