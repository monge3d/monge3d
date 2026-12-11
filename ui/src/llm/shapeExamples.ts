// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Journals of direct modelling, sheets and curves that api_reference hands a model. Each one runs in
// `dev/llmShapeExamples.test.js`, which measures what it builds.

import type { FeatureExample } from "./examples";

export interface ShapeExample extends FeatureExample {
  /** A journal whose part, exported as STEP and imported, is the body without history the example starts from. */
  start?: string;
  /** Other feature types whose reference shows the example. */
  also?: readonly string[];
}

/** A 60 x 40 x 10 plate, its corner at x 60 y 40 rounded r 5, a hole of 8 through at (20, 20). */
export const IMPORTED_PLATE = `await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
const corner = (await part.names()).edges.find((name) => name.includes("box:1:xmax") && name.includes("box:1:ymax"));
await part.addFeature("edgeBlend", { edges: [corner], radius: 5 });
await part.addFeature("cylinder", { point: [20, 20, -1], diameter: 8, height: 12, boolean: "subtract" });`;

/** The planar face parallel to XY lying highest (`sign` 1) or lowest (-1): on a plain plate, the top or the bottom. */
/** A plate 100 x 80 x 10, its four corners chamfered 2, found by the thickness, then the rim of its top. */
export const CORNER_EDGES = `const s = await part.addProfileSketch({ plane: { type: "datum", name: "XY" }, shapes: [{ type: "rectangle", width: 100, height: 80 }] });
await part.addFeature("extrude", { sketch: s, end: 10 });
const corners = await part.findEdges({ direction: "thickness" });
await part.addFeature("chamfer", { edges: corners.names, distance: 2 });
const top = (await part.findFaces({ normal: [0, 0, 1], extreme: [0, 0, 1] })).names[0];
const rim = await part.findEdges({ faces: [top] });
print(\`corners \${corners.names.length}, rim of the top \${rim.names.length}\`);`;

export const FACE_AT_Z = `const faceAtZ = async (sign) => (await part.findFaces({ normal: [0, 0, sign], extreme: [0, 0, sign] })).names[0];`;

const FILLET = 'const fillet = (await part.findFaces({ surface: ["cylinder"], radius: { min: 4.99, max: 5.01 } })).names;';
const HOLE = 'const hole = (await part.findFaces({ surface: ["cylinder"], radius: { min: 3.99, max: 4.01 } })).names;';

const RECTANGLE = 'const outline = await part.addFeature("rectangle", { point: [0, 0, 0], point2: [30, 20, 0] });\nconst sheet = await part.addFeature("boundedPlane", { section: { type: "curve", id: outline } });';

/** A path of a line, a quarter arc of radius 30 tangent to it and a second line: 50 + 15 pi + 50 long. */
const BENT_PATH = `const a = await part.addFeature("line", { points: [[0, 0, 0], [50, 0, 0]] });
const b = await part.addFeature("arc", { type: "centre", center: [50, 30, 0], startPoint: [50, 0, 0], endPoint: [80, 30, 0] });
const c = await part.addFeature("line", { points: [[80, 30, 0], [80, 80, 0]] });
const path = [a, b, c].map((id) => ({ type: "curve", id }));`;

export const SHAPE_EXAMPLES: readonly ShapeExample[] = [
  {
    feature: "deleteFace",
    title: "an imported plate: its fillet removed, the faces around it extended to close",
    start: IMPORTED_PLATE,
    code: `${FILLET}\nawait part.addFeature("deleteFace", { faces: fillet });`,
  },
  {
    feature: "deleteFace",
    title: "an imported plate: its hole of 8 removed",
    start: IMPORTED_PLATE,
    code: `${HOLE}\nawait part.addFeature("deleteFace", { faces: hole });`,
  },
  {
    feature: "resizeHole",
    title: "an imported plate: its hole of 8 opened to 12",
    start: IMPORTED_PLATE,
    code: `${HOLE}\nawait part.addFeature("resizeHole", { faces: hole, diameter: 12 });`,
  },
  {
    feature: "resizeBlend",
    title: "an imported plate: its fillet of 5 made 8",
    start: IMPORTED_PLATE,
    code: `${FILLET}\nawait part.addFeature("resizeBlend", { faces: fillet, radius: 8 });`,
  },
  {
    feature: "moveFace",
    title: "an imported plate made 5 thicker: its top face moved up along Z",
    start: IMPORTED_PLATE,
    code: `${FACE_AT_Z}\nawait part.addFeature("moveFace", { faces: [await faceAtZ(1)], motion: { direction: { type: "datum", name: "Z" }, distance: 5 } });`,
  },
  {
    feature: "offsetRegion",
    title: "an imported plate made 3 thicker: its bottom face offset outward",
    start: IMPORTED_PLATE,
    code: `${FACE_AT_Z}\nawait part.addFeature("offsetRegion", { faces: [await faceAtZ(-1)], distance: 3 });`,
  },
  {
    feature: "replaceFace",
    title: "an imported plate cut down to 6: its top face replaced by a datum plane",
    start: IMPORTED_PLATE,
    code: `${FACE_AT_Z}
const plane = await part.addFeature("datumPlane", { plane: { type: "datum", name: "XY" }, distance: 6 });
await part.addFeature("replaceFace", { faces: [await faceAtZ(1)], replacement: { type: "feature", id: plane } });`,
  },
  {
    feature: "boundedPlane",
    title: "a sheet: the face inside a closed rectangle of curves",
    also: ["rectangle"],
    code: RECTANGLE,
  },
  {
    feature: "thicken",
    title: "a sheet thickened 3 into a solid; the sheet stays a body of its own",
    code: `${RECTANGLE}\nawait part.addFeature("thicken", { body: String(sheet), offset2: 3 });`,
  },
  {
    feature: "sew",
    title: "two sheets sewn into one along their common edge",
    code: `${RECTANGLE}
const wall = await part.addFeature("rectangle", { point: [0, 0, 0], point2: [30, 0, 10], plane: { type: "datum", name: "XZ" } });
const side = await part.addFeature("boundedPlane", { section: { type: "curve", id: wall } });
await part.addFeature("sew", { target: String(sheet), tools: [String(side)] });`,
  },
  {
    feature: "trimSheet",
    title: "a sheet trimmed by a plane, the side of a point kept",
    code: `${RECTANGLE}
const cut = await part.addFeature("datumPlane", { plane: { type: "datum", name: "YZ" }, distance: 10 });
await part.addFeature("trimSheet", { body: String(sheet), boundary: [{ type: "feature", id: cut }], point: [5, 10, 0] });`,
  },
  {
    feature: "throughCurves",
    title: "a loft, ruled, from a square of 40 to a square of 20 30 higher: a solid frustum",
    also: ["rectangle"],
    code: `const low = await part.addFeature("rectangle", { point: [-20, -20, 0], point2: [20, 20, 0] });
const high = await part.addFeature("rectangle", { point: [-10, -10, 30], point2: [10, 10, 30] });
await part.addFeature("throughCurves", { sections: [{ type: "curve", id: low }, { type: "curve", id: high }], ruled: true });`,
  },
  {
    feature: "throughCurves",
    title: "a loft from a square of 40 to a circle of diameter 40, 50 higher: closed sections make a solid",
    also: ["circle"],
    code: `const square = await part.addFeature("rectangle", { point: [-20, -20, 0], point2: [20, 20, 0] });
const round = await part.addFeature("circle", { center: [0, 0, 50], radius: 20 });
await part.addFeature("throughCurves", { sections: [{ type: "curve", id: square }, { type: "curve", id: round }] });`,
  },
  {
    feature: "helix",
    title: "a spring: a wire of 2 along a helix of diameter 20, pitch 5, 3 turns about Z",
    also: ["tube"],
    code: `const helix = await part.addFeature("helix", { diameter: 20, pitch: 5, turns: 3 });
await part.addFeature("tube", { path: { type: "curve", id: helix }, outerDiameter: 2 });`,
  },
  {
    feature: "tube",
    title: "a bent tube 10 by 6 along a line, a tangent arc and a line",
    also: ["line", "arc"],
    code: `${BENT_PATH}\nawait part.addFeature("tube", { path, outerDiameter: 10, innerDiameter: 6 });`,
  },
  {
    feature: "sweepAlongGuide",
    title: "a rod: a circle of radius 3, normal to the path at its start, swept along a bent path",
    also: ["circle", "line", "arc"],
    code: `${BENT_PATH}
const section = await part.addFeature("circle", { center: [0, 0, 0], radius: 3, plane: { type: "datum", name: "YZ" } });
await part.addFeature("sweepAlongGuide", { section: { type: "curve", id: section }, guide: path });`,
  },
];

const DIRECT = 'Edits faces of a body whatever made it, a body imported without history included; api_reference({topic: "shapes"}) says how to find the faces';

/** Notes said in the reference of a feature type, after its parameters. */
export const SHAPE_NOTES: Record<string, readonly string[]> = {
  deleteFace: [`${DIRECT}. The faces go and those around extend until they close the part: a fillet, a hole, a boss's faces. Refused when they never meet.`],
  moveFace: [`${DIRECT}. The faces move by the motion and those around follow; motion { direction, distance } moves along an axis.`],
  offsetRegion: [`${DIRECT}. Each face moves along its own normal, outward for a positive distance.`],
  replaceFace: [`${DIRECT}. The faces are replaced by the plane or face of replacement, those around extended or cut to it.`],
  resizeBlend: [`${DIRECT}. The faces are those of a blend of constant radius (a cylindrical fillet face).`],
  resizeHole: [`${DIRECT}. The faces are a hole's; a size left out keeps the hole's own.`],
  boundedPlane: ["Makes a sheet body, named by the id of the feature as a string, from a closed planar section of curves (rectangle, circle, line chains)."],
  thicken: ["Makes a solid from a sheet; body is the sheet's name, its feature's id as a string. The sheet stays a body of its own."],
  sew: ["Joins sheets that share edges into the target sheet."],
  throughCurves: ["A loft: sections are curves ({ type: \"curve\", id } of a rectangle, circle, line chain...), in order; closed planar sections make a solid, open ones a sheet; ruled: true for straight lines between them."],
  tube: ["A tube of outerDiameter, hollow with innerDiameter, along a smooth chain of curves; a spring is a tube along a helix."],
  sweepAlongGuide: ["The section, closed, is placed at the start of the guide and normal to it; the guide is a smooth chain of curves."],
  helix: ["A helix about the Z axis by default, from the origin; axis and point place it. A curve, not a body: a tube along it makes a spring."],
};
