// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Journals api_reference hands a model. Each one runs on a new part in `dev/llmExamples.test.js`,
// which measures what it builds.

export interface FeatureExample {
  feature: string;
  title: string;
  code: string;
}

const XY = 'const XY = { type: "datum", name: "XY" };';

/** A 40 x 25 x 20 block from a sketch: lines 11 to 14 make the faces extrude:2:side:11 to :14. */
const BLOCK = `${XY}
const sketch = await part.addFeature("sketch", {
  plane: XY,
  entities: [
    { id: 1, type: "point", x: 40, y: 0 },
    { id: 2, type: "point", x: 40, y: 25 },
    { id: 3, type: "point", x: 0, y: 25 },
    { id: 11, type: "line", p1: 0, p2: 1 },
    { id: 12, type: "line", p1: 1, p2: 2 },
    { id: 13, type: "line", p1: 2, p2: 3 },
    { id: 14, type: "line", p1: 3, p2: 0 },
  ],
  constraints: [],
});
const block = await part.addFeature("extrude", { sketch, end: 20 });`;

export const FEATURE_EXAMPLES: readonly FeatureExample[] = [
  {
    feature: "sketch",
    title: "a plate with a hole, fully constrained, its dimensions expressions",
    code: `await part.addExpression("w", "60", "length");
await part.addExpression("h", "40", "length");
await part.addExpression("d", "12", "length");
await part.addExpression("t", "8", "length");
const sketch = await part.addFeature("sketch", {
  plane: { type: "datum", name: "XY" },
  entities: [
    { id: 1, type: "point", x: 60, y: 0 },
    { id: 2, type: "point", x: 60, y: 40 },
    { id: 3, type: "point", x: 0, y: 40 },
    { id: 11, type: "line", p1: 0, p2: 1 },
    { id: 12, type: "line", p1: 1, p2: 2 },
    { id: 13, type: "line", p1: 2, p2: 3 },
    { id: 14, type: "line", p1: 3, p2: 0 },
    { id: 4, type: "point", x: 30, y: 20 },
    { id: 15, type: "circle", center: 4, radius: 6 },
  ],
  constraints: [
    { id: 21, type: "horizontal", refs: [11] },
    { id: 22, type: "horizontal", refs: [13] },
    { id: 23, type: "vertical", refs: [12] },
    { id: 24, type: "vertical", refs: [14] },
    { id: 25, type: "length", refs: [11], value: "w" },
    { id: 26, type: "length", refs: [12], value: "h" },
    { id: 27, type: "hdistance", refs: [4, 0], value: "w / 2" },
    { id: 28, type: "vdistance", refs: [4, 0], value: "h / 2" },
    { id: 29, type: "diameter", refs: [15], value: "d" },
  ],
});
await part.addFeature("extrude", { sketch, end: "t" });`,
  },
  {
    feature: "sketch",
    title: "a slot of two lines and two arcs, tangent",
    code: `await part.addExpression("L", "50", "length");
await part.addExpression("r", "8", "length");
const sketch = await part.addFeature("sketch", {
  plane: { type: "datum", name: "XY" },
  entities: [
    { id: 1, type: "point", x: 50, y: 0 },
    { id: 2, type: "point", x: 0, y: -8 },
    { id: 3, type: "point", x: 50, y: -8 },
    { id: 4, type: "point", x: 50, y: 8 },
    { id: 5, type: "point", x: 0, y: 8 },
    { id: 11, type: "line", p1: 2, p2: 3 },
    { id: 12, type: "arc", center: 1, p1: 3, p2: 4 },
    { id: 13, type: "line", p1: 4, p2: 5 },
    { id: 14, type: "arc", center: 0, p1: 5, p2: 2 },
  ],
  constraints: [
    { id: 21, type: "tangent", refs: [11, 12] },
    { id: 22, type: "tangent", refs: [12, 13] },
    { id: 23, type: "tangent", refs: [13, 14] },
    { id: 24, type: "tangent", refs: [14, 11] },
    { id: 25, type: "horizontal", refs: [11] },
    { id: 26, type: "horizontalAlignment", refs: [1, 0] },
    { id: 27, type: "hdistance", refs: [1, 0], value: "L" },
    { id: 28, type: "radius", refs: [12], value: "r" },
  ],
});
await part.addFeature("extrude", { sketch, end: 5 });`,
  },
  {
    feature: "extrude",
    title: "a block, a boss united to it and a hole cut through it",
    code: `${BLOCK.replace("end: 20", "end: 10")}
const boss = await part.addFeature("sketch", { plane: XY, entities: [{ id: 1, type: "point", x: 20, y: 12.5 }, { id: 2, type: "circle", center: 1, radius: 5 }], constraints: [] });
await part.addFeature("extrude", { sketch: boss, end: 30, boolean: "unite" });
const hole = await part.addFeature("sketch", { plane: XY, entities: [{ id: 1, type: "point", x: 8, y: 8 }, { id: 2, type: "circle", center: 1, radius: 3 }], constraints: [] });
await part.addFeature("extrude", { sketch: hole, end: 10, boolean: "subtract" });`,
  },
  {
    feature: "revolve",
    title: "a ring: a rectangle turned about the Y axis",
    code: `const sketch = await part.addFeature("sketch", {
  plane: { type: "datum", name: "XY" },
  entities: [
    { id: 1, type: "point", x: 10, y: 0 },
    { id: 2, type: "point", x: 20, y: 0 },
    { id: 3, type: "point", x: 20, y: 30 },
    { id: 4, type: "point", x: 10, y: 30 },
    { id: 11, type: "line", p1: 1, p2: 2 },
    { id: 12, type: "line", p1: 2, p2: 3 },
    { id: 13, type: "line", p1: 3, p2: 4 },
    { id: 14, type: "line", p1: 4, p2: 1 },
  ],
  constraints: [],
});
await part.addFeature("revolve", { sketch, axis: { type: "datum", name: "Y" } });`,
  },
  {
    feature: "hole",
    title: "two holes through a block, drilled at the points of a sketch",
    code: `await part.addExpression("hd", "6", "length");
await part.addFeature("block", { dx: 40, dy: 30, dz: 10 });
const places = await part.addFeature("sketch", {
  plane: { type: "datum", name: "XY" },
  entities: [{ id: 1, type: "point", x: 10, y: 15 }, { id: 2, type: "point", x: 30, y: 15 }],
  constraints: [],
});
await part.addFeature("hole", { sketch: places, diameter: "hd", depthLimit: "throughBody" });`,
  },
  {
    feature: "edgeBlend",
    title: "one vertical edge of a block rounded",
    code: `${BLOCK}
await part.addFeature("edgeBlend", { edges: [\`edge(extrude:\${block}:side:11|extrude:\${block}:side:12)\`], radius: 3 });`,
  },
  {
    feature: "chamfer",
    title: "one top edge of a block chamfered",
    code: `${BLOCK}
await part.addFeature("chamfer", { edges: [\`edge(extrude:\${block}:end|extrude:\${block}:side:11)\`], distance: 2 });`,
  },
  {
    feature: "pattern",
    title: "a hole repeated three times along X",
    code: `await part.addFeature("block", { dx: 60, dy: 20, dz: 10 });
const place = await part.addFeature("sketch", { plane: { type: "datum", name: "XY" }, entities: [{ id: 1, type: "point", x: 10, y: 10 }], constraints: [] });
const hole = await part.addFeature("hole", { sketch: place, diameter: 6, depthLimit: "throughBody" });
await part.addFeature("pattern", { features: [hole], layout: "linear", direction1: { direction: { type: "datum", name: "X" }, count: 3, pitch: 20 } });`,
  },
  {
    feature: "mirrorFeature",
    title: "a hole mirrored about the YZ plane",
    code: `await part.addFeature("block", { origin: [-30, -20, 0], dx: 60, dy: 40, dz: 10 });
const place = await part.addFeature("sketch", { plane: { type: "datum", name: "XY" }, entities: [{ id: 1, type: "point", x: 15, y: 0 }], constraints: [] });
const hole = await part.addFeature("hole", { sketch: place, diameter: 8, depthLimit: "throughBody" });
await part.addFeature("mirrorFeature", { features: [hole], plane: { type: "datum", name: "YZ" } });`,
  },
  {
    feature: "shell",
    title: "a block hollowed, its top face removed",
    code: `const block = await part.addFeature("block", { dx: 40, dy: 30, dz: 20 });
await part.addFeature("shell", { faces: [\`box:\${block}:zmax\`], thickness: 2 });`,
  },
];

/** A snippet of the system prompt, run in the tests after the code of the snippets it names in `after`. */
export interface PromptSnippet {
  name: string;
  note: string;
  code: string;
  after: readonly string[];
}

/**
 * The sketch the other snippets build on: a w x h rectangle from its corner at the origin, its sides
 * curves 101 to 104 counter-clockwise from the bottom, and a circle of diameter d at its centre, curve 201.
 */
export const SKETCH_SNIPPET: PromptSnippet = {
  name: "sketch",
  note: "sketch: shape n's curves are 100n+1...: rectangle bottom, right, top, left; polygon side k joins points k, k+1; circles in order",
  code: `await part.addExpression("w", "60", "length");
await part.addExpression("h", "40", "length");
await part.addExpression("d", "12", "length");
await part.addExpression("t", "8", "length");
const XY = { type: "datum", name: "XY" };
const s = await part.addProfileSketch({ plane: XY, shapes: [
  { type: "rectangle", width: "w", height: "h", corner: [0, 0] },
  { type: "circle", diameter: "d", center: ["w / 2", "h / 2"] },
] });`,
  after: [],
};

/** The cheat sheet of the system prompt, in its order; each one runs against the real engine in `dev/llmExamples.test.js`. */
export const PROMPT_SNIPPETS: readonly PromptSnippet[] = [
  SKETCH_SNIPPET,
  {
    name: "extrude",
    note: "extrude: faces extrude:<id>:start, :end, :side:<curve id>",
    code: 'const plate = await part.addFeature("extrude", { sketch: s, end: "t" });',
    after: ["sketch"],
  },
  {
    name: "boss",
    note: "on the body: sketch on its face; unite",
    code: `const b = await part.addProfileSketch({ plane: { type: "face", name: \`extrude:\${plate}:end\` }, shapes: [
  { type: "circle", diameter: "d", center: ["w / 4", "h / 2"] },
] });
await part.addFeature("extrude", { sketch: b, end: "t", boolean: "unite" });`,
    after: ["sketch", "extrude"],
  },
  {
    name: "cut",
    note: 'cut through all: boolean "subtract"; "throughBody" is hole\'s only',
    code: `const c = await part.addProfileSketch({ plane: XY, shapes: [
  { type: "circle", diameter: "d" },
] });
await part.addFeature("extrude", { sketch: c, end: { type: "throughAll" }, boolean: "subtract" });`,
    after: ["sketch", "extrude"],
  },
  {
    name: "hole",
    note: "hole: drilled at each point",
    code: `const p = await part.addProfileSketch({ plane: XY, shapes: [
  { type: "points", at: [["w - 10", "h - 10"]] },
] });
await part.addFeature("hole", { sketch: p, diameter: "d / 2", depthLimit: "throughBody" });`,
    after: ["sketch", "extrude"],
  },
  {
    name: "edgeBlend",
    note: "edgeBlend (fillet), chamfer: an edge is named by its two faces, sorted",
    code: `await part.addExpression("r", "3", "length");
await part.addExpression("ch", "1", "length");
await part.addFeature("edgeBlend", { edges: [\`edge(extrude:\${plate}:side:101|extrude:\${plate}:side:102)\`], radius: "r" });
await part.addFeature("chamfer", { edges: [\`edge(extrude:\${plate}:end|extrude:\${plate}:side:103)\`], distance: "ch" });`,
    after: ["sketch", "extrude"],
  },
  {
    name: "shell",
    note: "shell (hollow): the faces listed are removed",
    code: "await part.addExpression(\"wall\", \"2\", \"length\");\nawait part.addFeature(\"shell\", { faces: [`extrude:${plate}:end`], thickness: \"wall\" });",
    after: ["sketch", "extrude"],
  },
  {
    name: "revolve",
    note: "revolve: a profile on XY turned about Y; a bore along Y is sketched on XZ",
    code: `const shaft = await part.addProfileSketch({ plane: XY, shapes: [
  { type: "polygon", points: [[0, 0], ["w / 2", 0], ["w / 2", "t"], ["d / 2", "t"], ["d / 2", "h"], [0, "h"]] },
] });
await part.addFeature("revolve", { sketch: shaft, axis: { type: "datum", name: "Y" } });
const bore = await part.addProfileSketch({ plane: { type: "datum", name: "XZ" }, shapes: [
  { type: "circle", diameter: "d / 2" },
] });
await part.addFeature("extrude", { sketch: bore, start: { type: "throughAll" }, end: { type: "throughAll" }, boolean: "subtract" });`,
    after: ["sketch"],
  },
  {
    name: "measure",
    note: "measure: volume, area, mass",
    code: 'const m = await part.measureBody();\nprint(m.volume.toFixed(1));',
    after: ["sketch", "extrude"],
  },
];

/** The journal of `snippet` as the tests run it: the snippets it builds on first. */
export const snippetJournal = (snippet: PromptSnippet): string =>
  [...snippet.after.map((name) => PROMPT_SNIPPETS.find((each) => each.name === name)?.code ?? ""), snippet.code].join("\n");

/** A whole parametric part: every dimension an expression, each sketch fully constrained. */
export const CONNECTING_ROD = `// A connecting rod: two bosses joined by a web, a bore through each.
await part.addExpression("L", "120", "length"); // centre distance
await part.addExpression("D1", "40", "length"); // big boss
await part.addExpression("D2", "28", "length"); // small boss
await part.addExpression("B1", "22", "length"); // big bore
await part.addExpression("B2", "12", "length"); // small bore
await part.addExpression("T", "16", "length"); // boss thickness
await part.addExpression("W", "14", "length"); // web width
await part.addExpression("Tw", "10", "length"); // web thickness
const XY = { type: "datum", name: "XY" };
// The web first: the two bosses, two solids, then unite with the one body they both meet.
const web = await part.addFeature("sketch", {
  plane: XY,
  entities: [
    { id: 1, type: "point", x: 0, y: -7 },
    { id: 2, type: "point", x: 120, y: -7 },
    { id: 3, type: "point", x: 120, y: 7 },
    { id: 4, type: "point", x: 0, y: 7 },
    { id: 11, type: "line", p1: 1, p2: 2 },
    { id: 12, type: "line", p1: 2, p2: 3 },
    { id: 13, type: "line", p1: 3, p2: 4 },
    { id: 14, type: "line", p1: 4, p2: 1 },
  ],
  constraints: [
    { id: 21, type: "horizontal", refs: [11] },
    { id: 22, type: "horizontal", refs: [13] },
    { id: 23, type: "vertical", refs: [12] },
    { id: 24, type: "vertical", refs: [14] },
    { id: 25, type: "midpoint", refs: [0, 14] },
    { id: 26, type: "length", refs: [14], value: "W" },
    { id: 27, type: "hdistance", refs: [2, 1], value: "L" },
  ],
});
await part.addFeature("extrude", { sketch: web, end: "Tw" });
const bosses = await part.addFeature("sketch", {
  plane: XY,
  entities: [
    { id: 1, type: "circle", center: 0, radius: 20 },
    { id: 2, type: "point", x: 120, y: 0 },
    { id: 3, type: "circle", center: 2, radius: 14 },
  ],
  constraints: [
    { id: 4, type: "horizontalAlignment", refs: [2, 0] },
    { id: 5, type: "hdistance", refs: [2, 0], value: "L" },
    { id: 6, type: "diameter", refs: [1], value: "D1" },
    { id: 7, type: "diameter", refs: [3], value: "D2" },
  ],
});
await part.addFeature("extrude", { sketch: bosses, end: "T", boolean: "unite" });
const bigEnd = await part.addFeature("sketch", { plane: XY, entities: [{ id: 1, type: "point", x: 0, y: 0 }], constraints: [{ id: 2, type: "coincident", refs: [1, 0] }] });
await part.addFeature("hole", { sketch: bigEnd, diameter: "B1", depthLimit: "throughBody" });
const smallEnd = await part.addFeature("sketch", {
  plane: XY,
  entities: [{ id: 1, type: "point", x: 120, y: 0 }],
  constraints: [
    { id: 2, type: "horizontalAlignment", refs: [1, 0] },
    { id: 3, type: "hdistance", refs: [1, 0], value: "L" },
  ],
});
await part.addFeature("hole", { sketch: smallEnd, diameter: "B2", depthLimit: "throughBody" });
const rod = await part.measureBody();
print(\`rod: \${rod.volume.toFixed(1)} mm3\`);
// Then: part.setExpression("L", "150") moves the small end, its boss, web and bore with it.`;

/** A plate drawn with `part.addProfileSketch`: its sizes and places only, every one a dimension of the sketch. */
export const PROFILE_PLATE = `await part.addExpression("L", "80", "length");
await part.addExpression("H", "50", "length");
await part.addExpression("D", "8", "length");
await part.addExpression("T", "6", "length");
const plate = await part.addProfileSketch({
  plane: { type: "datum", name: "XY" },
  shapes: [
    { type: "rectangle", width: "L", height: "H" },
    { type: "circles", diameter: "D", at: [["-L/2 + 10", 0], ["L/2 - 10", 0]] },
    { type: "slot", length: 20, width: 8, center: [0, "H/2 - 12"] },
  ],
});
await part.addFeature("extrude", { sketch: plate, end: "T" });`;

/**
 * An L bracket from a polygon, its inner corner rounded: the corner is the polygon's 4th point, where
 * side 103 (from point 3) meets side 104, so the vertical edge there is edge(side:103|side:104).
 */
export const PROFILE_BRACKET = `await part.addExpression("a", "80", "length");
await part.addExpression("b", "60", "length");
await part.addExpression("e", "8", "length");
await part.addExpression("r", "6", "length");
const L = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [
  { type: "polygon", points: [[0, 0], ["a", 0], ["a", "e"], ["e", "e"], ["e", "b"], [0, "b"]] },
] });
const bracket = await part.addFeature("extrude", { sketch: L, end: 50 });
await part.addFeature("edgeBlend", { edges: [\`edge(extrude:\${bracket}:side:103|extrude:\${bracket}:side:104)\`], radius: "r" });`;
