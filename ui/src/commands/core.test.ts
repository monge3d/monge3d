// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature } from "../engine/types";
import { CORE_COMMANDS, faceVector, signed, unsigned } from "./core";
import { COMMANDS, commandFor } from "./features";
import { axisRef, componentDatumPicks, describe, linksAnotherComponent, loadState, newState, planeRef, pointRef, type CommandState, type Context, type Picked } from "./model";

const body = { feature: 2, firstFace: 1, faceCount: 3, firstEdge: 1, edgeCount: 2, firstVertex: 1, vertexCount: 2 };
const sheet = { name: "8", feature: 8, firstFace: 4, faceCount: 1, firstEdge: 3, edgeCount: 1, firstVertex: 3, vertexCount: 0, kind: "sheet" as const };
const context: Context = {
  features: [{ id: 1, type: "sketch", params: { plane: { type: "datum", name: "XY" }, entities: [], constraints: [] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] }],
  names: { faces: ["extrude:2:end", "extrude:2:start", "extrude:2:side:5"], edges: ["edge(extrude:2:end|extrude:2:side:5)", "edge(extrude:2:side:5|extrude:2:start)"], vertices: ["vertex(a)", "vertex(b)"], bodies: [{ name: "2", ...body }] },
  bodies: [{ name: "2", ...body }],
  expressions: {},
  hasSolid: true,
};
const twoBodies: Context = { ...context, bodies: [...context.bodies, sheet] };

const FACE = (id: number): Picked => ({ kind: "face", id });
const EDGE = (id: number): Picked => ({ kind: "edge", id });
const XY: Picked = { kind: "datumPlane", name: "XY" };
const Z: Picked = { kind: "datumAxis", name: "Z" };
const END = { type: "face", name: "extrude:2:end" };

function made(kind: string, values: Record<string, string>, picks: Record<string, Picked[]>, where = context) {
  const base = newState(COMMANDS[kind]!, where);
  const state: CommandState = { ...base, values: { ...base.values, ...values }, picks };
  return describe(COMMANDS[kind]!, state, where);
}

function reopened(type: string, params: unknown, where = context) {
  const feature = { id: 20, type, params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
  const def = commandFor(feature)!;
  return describe(def, loadState(def, feature, where), where);
}

const CASES: [string, string, Record<string, string>, Record<string, Picked[]>, unknown, Context?][] = [
  ["delete a face", "deleteFace", {}, { faces: [FACE(3)] }, { faces: ["extrude:2:side:5"] }],
  ["delete a face closed by a cap", "deleteFace", {}, { faces: [FACE(3)], cap: [XY] }, { faces: ["extrude:2:side:5"], cap: { type: "datum", name: "XY" } }],
  ["delete the holes of a body up to a size", "deleteFace", { deleteType: "hole", holeSize: "8" }, { faces: [FACE(3)] }, { faces: ["extrude:2:side:5"], holeSize: 8 }],
  ["move object: three copies by a distance along XC", "moveObject", { "direction.type": "xc", distance: "50", result: "copy", copies: "3" }, {}, { motion: { direction: { type: "datum", name: "X" }, distance: 50 }, copy: true, copies: 3 }],
  ["move object: an inferred vector left empty is ZC", "moveObject", {}, {}, { motion: { direction: { type: "datum", name: "Z" }, distance: 10 } }],
  ["move object: the empty inferred vector reversed is -ZC", "moveObject", { "direction.reverse": "true" }, {}, { motion: { direction: { type: "datum", name: "Z", reverse: true }, distance: 10 } }],
  ["move object: an angle about the empty inferred axis turns about ZC", "moveObject", { motion: "angle" }, {}, { motion: { type: "angle", axis: { type: "datum", name: "Z" }, angle: 90 } }],
  ["move object: the empty inferred axis through a pivot point", "moveObject", { motion: "angle" }, { axisPoint: [{ kind: "vertex", id: 1 }] }, { motion: { type: "angle", axis: { type: "vector", direction: [0, 0, 1], point: { type: "vertex", name: "vertex(a)" } }, angle: 90 } }],
  ["move object by rotate by three points", "moveObject", { motion: "rotateByThreePoints" }, { axis: [Z], from: [{ kind: "vertex", id: 1 }], to: [{ kind: "vertex", id: 2 }] }, { motion: { type: "rotateByThreePoints", axis: { type: "datum", name: "Z" }, point: { type: "vertex", name: "vertex(a)" }, point2: { type: "vertex", name: "vertex(b)" } } }],
  ["move object from the absolute CSYS to a datum CSYS", "moveObject", { motion: "csysToCsys" }, { fromCsys: [{ kind: "datumFeature", id: 0 }], toCsys: [{ kind: "datumFeature", id: 12 }] }, { motion: { type: "csysToCsys", from: { type: "absolute" }, to: { type: "feature", id: 12 } } }],
  ["move faces by a distance along ZC", "moveFace", { motion: "distance", "direction.type": "zc", distance: "4" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], motion: { direction: { type: "datum", name: "Z" }, distance: 4 } }],
  ["move faces about an axis by an angle, cut and paste", "moveFace", { motion: "angle", angle: "15", behavior: "cutAndPaste" }, { faces: [FACE(1)], axis: [Z] }, { faces: ["extrude:2:end"], motion: { type: "angle", axis: { type: "datum", name: "Z" }, angle: 15 }, behavior: "cutAndPaste" }],
  ["move faces by distance and angle", "moveFace", { motion: "distanceAngle", distance: "2", angle: "10" }, { faces: [FACE(1)], axis: [EDGE(1)] }, { faces: ["extrude:2:end"], motion: { type: "distanceAngle", axis: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" }, distance: 2, angle: 10 } }],
  ["move faces by delta XYZ", "moveFace", { motion: "deltaXyz", dx: "1", dz: "-2" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], motion: { type: "deltaXyz", translation: [1, 0, -2] } }],
  ["move faces from point to point", "moveFace", { motion: "pointToPoint" }, { faces: [FACE(1)], from: [{ kind: "vertex", id: 1 }], to: [{ kind: "vertex", id: 2 }] }, { faces: ["extrude:2:end"], motion: { type: "pointToPoint", point: { type: "vertex", name: "vertex(a)" }, point2: { type: "vertex", name: "vertex(b)" } } }],
  ["move faces by the distance between two points along a vector", "moveFace", { motion: "distanceBetweenPoints" }, { faces: [FACE(1)], direction: [Z], from: [{ kind: "vertex", id: 1 }], to: [{ kind: "vertex", id: 2 }] }, { faces: ["extrude:2:end"], motion: { type: "distanceBetweenPoints", direction: { type: "datum", name: "Z" }, point: { type: "vertex", name: "vertex(a)" }, point2: { type: "vertex", name: "vertex(b)" } } }],
  ["move faces by a radial distance about an axis", "moveFace", { motion: "radialDistance" }, { faces: [FACE(1)], axis: [Z], from: [{ kind: "vertex", id: 1 }], to: [{ kind: "vertex", id: 2 }] }, { faces: ["extrude:2:end"], motion: { type: "radialDistance", axis: { type: "datum", name: "Z" }, point: { type: "vertex", name: "vertex(a)" }, point2: { type: "vertex", name: "vertex(b)" } } }],
  ["move faces by rotate by three points", "moveFace", { motion: "rotateByThreePoints" }, { faces: [FACE(1)], axis: [Z], from: [{ kind: "vertex", id: 1 }], to: [{ kind: "vertex", id: 2 }] }, { faces: ["extrude:2:end"], motion: { type: "rotateByThreePoints", axis: { type: "datum", name: "Z" }, point: { type: "vertex", name: "vertex(a)" }, point2: { type: "vertex", name: "vertex(b)" } } }],
  ["move faces by aligning an axis to a vector", "moveFace", { motion: "alignAxisToVector" }, { faces: [FACE(1)], axis: [Z], vector: [{ kind: "datumAxis", name: "X" }] }, { faces: ["extrude:2:end"], motion: { type: "alignAxisToVector", axis: { type: "datum", name: "Z" }, vector: { type: "datum", name: "X" } } }],
  ["move faces from the absolute CSYS to a datum CSYS", "moveFace", { motion: "csysToCsys" }, { faces: [FACE(1)], fromCsys: [{ kind: "datumFeature", id: 0 }], toCsys: [{ kind: "datumFeature", id: 12 }] }, { faces: ["extrude:2:end"], motion: { type: "csysToCsys", from: { type: "absolute" }, to: { type: "feature", id: 12 } } }],
  ["move faces with the coplanar faces Face Finder finds", "moveFace", { motion: "distance", "direction.type": "zc", distance: "4", "finder.use": "true", "finder.coplanar": "true", "finder.offset": "true" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end", { type: "rule", rule: "relatedFaces", seeds: ["extrude:2:end"], relations: ["coplanar", "offset"] }], motion: { direction: { type: "datum", name: "Z" }, distance: 4 } }],
  ["move faces: a relation left checked does nothing once Find Related Face is cleared", "moveFace", { motion: "distance", "direction.type": "zc", distance: "4", "finder.coplanar": "true" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], motion: { direction: { type: "datum", name: "Z" }, distance: 4 } }],
  ["offset a region with its symmetric faces", "offsetRegion", { distance: "3", "finder.symmetric": "true" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end", { type: "rule", rule: "relatedFaces", seeds: ["extrude:2:end"], relations: ["symmetric"] }], distance: 3 }],
  ["delete a face and its exact clones", "deleteFace", { "finder.use": "true", "finder.exactMatch": "true" }, { faces: [FACE(3)] }, { faces: ["extrude:2:side:5", { type: "rule", rule: "relatedFaces", seeds: ["extrude:2:side:5"], relations: ["exactMatch"] }] }],
  ["offset a region inwards", "offsetRegion", { distance: "3", reverse: "true" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], distance: -3 }],
  ["replace a face by a plane, offset", "replaceFace", { distance: "2" }, { faces: [FACE(1)], replacement: [XY] }, { faces: ["extrude:2:end"], replacement: { type: "datum", name: "XY" }, distance: 2 }],
  ["replace a face by a plane, offset the other way", "replaceFace", { distance: "2", reverse: "true" }, { faces: [FACE(1)], replacement: [XY] }, { faces: ["extrude:2:end"], replacement: { type: "datum", name: "XY" }, distance: -2 }],
  ["blend two faces, the second reversed", "faceBlend", { radius: "4", "face2.reverse": "true" }, { face1: [FACE(1)], face2: [FACE(3)] }, { face1: { faces: ["extrude:2:end"] }, face2: { faces: ["extrude:2:side:5"], reverse: true }, radius: 4 }],
  ["blend two faces with a conic by boundary and rho", "faceBlend", { shape: "conic", radius: "4", rho: "0.3" }, { face1: [FACE(1)], face2: [FACE(3)] }, { face1: { faces: ["extrude:2:end"] }, face2: { faces: ["extrude:2:side:5"] }, shape: "conic", radius: 4, rho: 0.3 }],
  ["blend two faces with a conic by center and rho", "faceBlend", { shape: "conic", conicMethod: "centerAndRho", center: "3", rho: "0.6" }, { face1: [FACE(1)], face2: [FACE(3)] }, { face1: { faces: ["extrude:2:end"] }, face2: { faces: ["extrude:2:side:5"] }, shape: "conic", conicMethod: "centerAndRho", centerRadius: 3, rho: 0.6 }],
  ["blend two faces curvature continuous", "faceBlend", { shape: "curvature", radius: "5", depth: "0.4" }, { face1: [FACE(1)], face2: [FACE(3)] }, { face1: { faces: ["extrude:2:end"] }, face2: { faces: ["extrude:2:side:5"] }, shape: "curvature", radius: 5, depth: 0.4 }],
  ["blend two faces tangent asymmetric by two offsets", "faceBlend", { shape: "tangentAsymmetric", offset1: "3", offset2: "6", rho: "0.4" }, { face1: [FACE(1)], face2: [FACE(3)] }, { face1: { faces: ["extrude:2:end"] }, face2: { faces: ["extrude:2:side:5"] }, shape: "tangentAsymmetric", offset1: 3, offset2: 6, rho: 0.4 }],
  ["blend two faces curvature asymmetric", "faceBlend", { shape: "curvatureAsymmetric" }, { face1: [FACE(1)], face2: [FACE(3)] }, { face1: { faces: ["extrude:2:end"] }, face2: { faces: ["extrude:2:side:5"] }, shape: "curvatureAsymmetric", offset1: 4, offset2: 6, depth: 0.5 }],
  ["blend two faces with a conic whose rho varies linearly", "faceBlend", { shape: "conic", rhoMethod: "variable", rho: "0.3", endRho: "0.7" }, { face1: [FACE(1)], face2: [FACE(3)] }, { face1: { faces: ["extrude:2:end"] }, face2: { faces: ["extrude:2:side:5"] }, shape: "conic", radius: 5, rhoLaw: "linear", rho: 0.3, endRho: 0.7 }],
  ["blend two faces untrimmed", "faceBlend", { radius: "2", trim: "false" }, { face1: [FACE(1)], face2: [FACE(3)] }, { face1: { faces: ["extrude:2:end"] }, face2: { faces: ["extrude:2:side:5"] }, radius: 2, trim: false }],
  ["resize a blend", "resizeBlend", { radius: "4" }, { faces: [FACE(3)] }, { faces: ["extrude:2:side:5"], radius: 4 }],
  ["resize a hole wider, its form and other sizes kept", "resizeHole", { diameter: "8" }, { faces: [FACE(3)] }, { faces: ["extrude:2:side:5"], diameter: 8 }],
  ["resize a hole into a countersunk one", "resizeHole", { form: "countersunk", csinkDiameter: "12", csinkAngle: "90" }, { faces: [FACE(3)] }, { faces: ["extrude:2:side:5"], form: "countersunk", csinkDiameter: 12, csinkAngle: 90 }],
  ["drive the distance from a datum plane to a face", "linearDimension", { distance: "12" }, { origin: [XY], measurement: [FACE(1)], faces: [FACE(1)] }, { faces: ["extrude:2:end"], origin: { type: "datum", name: "XY" }, measurement: END, distance: 12 }],
  ["bounded plane of a sketch", "boundedPlane", {}, { section: [{ kind: "sketch", id: 1 }] }, { sketch: 1 }],
  ["thicken a sheet both ways", "thicken", { offset1: "1", offset2: "-1" }, { body: [{ kind: "body", name: "8" }] }, { body: "8", offset1: 1, offset2: -1, boolean: "none" }, twoBodies],
  ["thicken a sheet reversed, united", "thicken", { offset1: "2", offset2: "0", reverse: "true", boolean: "unite" }, { body: [{ kind: "body", name: "8" }] }, { body: "8", offset1: -2, offset2: 0, boolean: "unite" }, twoBodies],
  ["sew two sheets", "sew", {}, { target: [{ kind: "body", name: "8" }], tools: [{ kind: "body", name: "2" }] }, { target: "8", tools: ["2"] }],
  ["trim a sheet by a plane, keeping the region of a point", "trimSheet", {}, { body: [{ kind: "body", name: "2" }], boundary: [XY], point: [{ kind: "vertex", id: 1 }] }, { body: "2", boundary: [{ type: "datum", name: "XY" }], point: { type: "vertex", name: "vertex(a)" } }],
  [
    "trim a sheet by a curve along ZC on one side, discarding",
    "trimSheet",
    { projection: "vector", "direction.type": "zc", bothSides: "false", region: "discard" },
    { body: [{ kind: "body", name: "2" }], boundary: [{ kind: "wireCurve", id: 7 }, FACE(1)], point: [{ kind: "vertex", id: 2 }] },
    { body: "2", boundary: [{ type: "curve", id: 7 }, END], projection: "vector", bothSides: false, direction: { type: "datum", name: "Z" }, point: { type: "vertex", name: "vertex(b)" }, region: "discard" },
  ],
  ["extend an edge of a sheet along its tangent", "extendSheet", { distance: "3", shape: "tangent" }, { edges: [EDGE(1)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], distance: 3, shape: "tangent" }],
  ["offset faces the other way", "offsetSurface", { distance: "2", reverse: "true" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], distance: -2 }],
  ["offset faces keeping those that move when some cannot", "offsetSurface", { distance: "2", partial: "true" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], distance: 2, partial: true }],
  ["offset a face by a distance at each corner, linearly", "variableOffset", { offsetA: "1", offsetB: "2", offsetC: "-3", offsetD: "4", method: "linear" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], offsetA: 1, offsetB: 2, offsetC: -3, offsetD: 4, method: "linear" }],
  [
    "offset regions of a face, a tangent bridge between them, in the body itself",
    "variableOffsetFace",
    { regionSets: "2", "regionRole.0": "bridge", "regionOffset.1": "3", continuity: "g1", output: "original" },
    { faces: [FACE(1)], boundary: [{ kind: "wireCurve", id: 7 }], "regionPoint.0": [{ kind: "vertex", id: 1 }], "regionPoint.1": [{ kind: "vertex", id: 2 }] },
    {
      faces: ["extrude:2:end"],
      boundary: [{ type: "curve", id: 7 }],
      regions: [
        { point: { type: "vertex", name: "vertex(a)" }, bridge: true },
        { point: { type: "vertex", name: "vertex(b)" }, offset: 3 },
      ],
      continuity: "g1",
      output: "original",
    },
  ],
  ["offset regions of a face the other way, the others at an offset", "variableOffsetFace", { offset: "2", reverse: "true" }, { faces: [FACE(1)], boundary: [{ kind: "wireCurve", id: 7 }] }, { faces: ["extrude:2:end"], boundary: [{ type: "curve", id: 7 }], offset: 2, reverse: true }],
  ["offset a face by one distance applied to all four points, one point moved", "variableOffset", { applyAll: "true", offsetA: "2", offsetB: "7", uA: "0.5", vC: "0.25" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], offsetA: 2, offsetB: 2, offsetC: 2, offsetD: 2, locations: [[0.5, 0], [1, 0], [1, 0.25], [0, 1]] }],
  ["offset two sets of faces each by its own distance", "offsetSurface", { offsetSets: "2", distance: "2", "distance.1": "3", "reverse.1": "true" }, { faces: [FACE(1)], "faces.1": [FACE(2)] }, { sets: [{ faces: ["extrude:2:end"], distance: 2 }, { faces: ["extrude:2:start"], distance: -3 }] }],
  ["extend an edge of a sheet square to it", "extendSheet", { distance: "3", edgeShape: "orthogonal" }, { edges: [EDGE(1)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], distance: 3, edgeShape: "orthogonal" }],
  ["extend an edge of a sheet until a face", "extendSheet", { limit: "untilSelected" }, { edges: [EDGE(1)], tool: [FACE(3)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], limit: "untilSelected", tool: { faces: ["extrude:2:side:5"] } }],
  ["extend an edge of a sheet until a datum plane", "extendSheet", { limit: "untilSelected" }, { edges: [EDGE(1)], tool: [XY] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], limit: "untilSelected", tool: { plane: { type: "datum", name: "XY" } } }],
  ["a triangular n-sided surface round a centre point at G1", "nSidedSurface", { type: "triangular", continuity: "G1", "center.type": "coordinates", "center.x": "1", "center.y": "2", "center.z": "3" }, { boundary: [{ kind: "wireCurve", id: 6 }] }, { type: "triangular", boundary: [{ type: "curve", id: 6 }], continuity: "G1", center: [1, 2, 3] }],
  ["a triangular n-sided surface tilted at its centre and flattened, the sliders left at 50 omitted", "nSidedSurface", { type: "triangular", centerControl: "tilting", centerX: "100", centerY: "50", centerZ: "80", centerFlat: "90" }, { boundary: [{ kind: "wireCurve", id: 6 }] }, { type: "triangular", boundary: [{ type: "curve", id: 6 }], centerControl: "tilting", centerX: 100, centerFlat: 90 }],
  ["a trimmed n-sided surface takes Center Flat alone", "nSidedSurface", { centerX: "10", centerFlat: "20" }, { boundary: [{ kind: "wireCurve", id: 6 }] }, { boundary: [{ type: "curve", id: 6 }], centerFlat: 20 }],
  [
    "a mesh closing to a point after its last primary, through the crosses",
    "throughCurveMesh",
    { primaries: "3", emphasis: "cross" },
    { "primaries.0": [{ kind: "wireCurve", id: 6 }], "primaries.1": [{ kind: "wireCurve", id: 7 }], "primaries.2": [{ kind: "pointFeature", id: 3 }], "crosses.0": [{ kind: "wireCurve", id: 8 }], "crosses.1": [{ kind: "wireCurve", id: 6 }] },
    { primaries: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], crosses: [{ type: "curve", id: 8 }, { type: "curve", id: 6 }], emphasis: "cross", endPoint: { type: "feature", id: 3 } },
  ],
  ["unsew along an edge", "unsew", {}, { edges: [EDGE(1)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"] }],
  ["unsew a face", "unsew", { type: "face" }, { faces: [FACE(1)] }, { type: "face", faces: ["extrude:2:end"] }],
  ["untrim a face", "untrim", {}, { faces: [FACE(3)] }, { faces: ["extrude:2:side:5"] }],
  [
    "sew keeping both, faces merged, tangency checked",
    "sew",
    { keepTarget: "true", keepTool: "true", optimizeFaces: "true", checkTangency: "true" },
    { target: [{ kind: "body", name: "8" }], tools: [{ kind: "body", name: "2" }] },
    { target: "8", tools: ["2"], keepTarget: true, keepTool: true, optimizeFaces: true, checkTangency: true },
  ],
  ["extend an edge until a plane", "trimAndExtend", {}, { target: [EDGE(1)], tool: [XY] }, { target: { edges: ["edge(extrude:2:end|extrude:2:side:5)"] }, tool: { plane: { type: "datum", name: "XY" } } }],
  [
    "make a corner, both sides reversed, along the tangent",
    "trimAndExtend",
    { type: "makeCorner", "target.reverse": "true", "tool.reverse": "true", shape: "tangent" },
    { target: [EDGE(1)], tool: [FACE(1)] },
    { type: "makeCorner", target: { edges: ["edge(extrude:2:end|extrude:2:side:5)"], reverse: true }, tool: { faces: ["extrude:2:end"], reverse: true }, shape: "tangent" },
  ],
  ["patch a body, the region reversed", "patch", { reverse: "true" }, { target: [{ kind: "body", name: "2" }], tool: [{ kind: "body", name: "8" }] }, { target: "2", tool: "8", reverse: true }, twoBodies],
  ["through two sketches, ruled, as a sheet", "throughCurves", { ruled: "true", bodyType: "sheet" }, { "sections.0": [{ kind: "sketch", id: 1 }], "sections.1": [{ kind: "wireCurve", id: 7 }] }, { sections: [{ type: "sketch", sketch: 1 }, { type: "curve", id: 7 }], ruled: true, bodyType: "sheet", boolean: "none" }],
  ["through two curves, square to the end sections", "throughCurves", { normalToEnds: "true" }, { "sections.0": [{ kind: "wireCurve", id: 6 }], "sections.1": [{ kind: "wireCurve", id: 7 }] }, { sections: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], normalToEnds: true, boolean: "none" }],
  ["through two curves, split, rebuilt by Auto Fit, the second from its origin curve", "throughCurves", { splitOutput: "true", rebuild: "autoFit", rebuildDegree: "5", rebuildSegments: "4" }, { "sections.0": [{ kind: "wireCurve", id: 6 }], "sections.1": [{ kind: "wireCurve", id: 7 }], "origin.1": [{ kind: "wireCurve", id: 7 }] }, { sections: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], rebuildDegree: 5, rebuildAutoFit: true, rebuildSegments: 4, splitOutput: true, originCurves: [null, { type: "curve", id: 7 }], boolean: "none" }],
  ["from a point picked as the first section to a curve", "throughCurves", {}, { "sections.0": [{ kind: "pointFeature", id: 3 }], "sections.1": [{ kind: "wireCurve", id: 7 }] }, { sections: [{ type: "curve", id: 7 }], startPoint: { type: "feature", id: 3 }, boolean: "none" }],
  [
    "through two curves, corners smoothed, a patch between sections, by their spline points",
    "throughCurves",
    { preserveShape: "false", patchType: "matchString", construction: "splinePoints", rebuild: "degree" },
    { "sections.0": [{ kind: "wireCurve", id: 6 }], "sections.1": [{ kind: "wireCurve", id: 7 }] },
    { sections: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], preserveShape: false, patchType: "matchString", construction: "splinePoints", boolean: "none" },
  ],
  [
    "from a point through two curves, simple, the last curve as the section template",
    "throughCurves",
    { sections: "3", construction: "simple", sectionTemplate: "1" },
    { "sections.0": [{ kind: "pointFeature", id: 3 }], "sections.1": [{ kind: "wireCurve", id: 6 }], "sections.2": [{ kind: "wireCurve", id: 7 }] },
    { sections: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], startPoint: { type: "feature", id: 3 }, construction: "simple", sectionTemplate: 1, boolean: "none" },
  ],
  ["a section template is dropped with the normal construction", "throughCurves", { sectionTemplate: "1" }, { "sections.0": [{ kind: "wireCurve", id: 6 }], "sections.1": [{ kind: "wireCurve", id: 7 }] }, { sections: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], boolean: "none" }],
  ["through two curves by arc length, one patch, closed in V", "throughCurves", { alignment: "arcLength", patchType: "single", closedV: "true" }, { "sections.0": [{ kind: "wireCurve", id: 6 }], "sections.1": [{ kind: "wireCurve", id: 7 }] }, { sections: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], alignment: "arcLength", patchType: "single", closedV: true, boolean: "none" }],
  ["fill a loop of curves through a point at G1", "fillSurface", { continuity: "G1", "point.type": "coordinates", "point.x": "1", "point.y": "2", "point.z": "3" }, { boundary: [{ kind: "wireCurve", id: 6 }] }, { boundary: [{ type: "curve", id: 6 }], continuity: "G1", points: [[1, 2, 3]] }],
  ["a law extension of a curve along a vector, its length linear, both sides", "lawExtension", { type: "vector", "vector.type": "zc", lengthLaw: "linear", length: "5", endLength: "20", angle: "30", side: "symmetric" }, { curve: [{ kind: "wireCurve", id: 6 }] }, { curve: { type: "curve", id: 6 }, type: "vector", vector: { type: "datum", name: "Z" }, lengthLaw: "linear", endLength: 20, length: 5, angle: 30, side: "symmetric" }],
  ["a body carried from a line onto an arc, by default", "globalShaping", {}, { body: [{ kind: "body", name: "body" }], baseCurve: [{ kind: "wireCurve", id: 6 }], controlCurve: [{ kind: "wireCurve", id: 7 }] }, { body: "body", baseCurve: { type: "curve", id: 6 }, controlCurve: { type: "curve", id: 7 } }],
  [
    "a body stretched onto the rest of a control curve from a third of it, twisted linearly, kept, as a sheet",
    "globalShaping",
    { keepBaseLength: "false", startPercent: "30", twistLaw: "linear", twist: "0", endTwist: "45", keepInput: "true", bodyType: "sheet", tolerance: "0.001" },
    { body: [{ kind: "body", name: "body" }], baseCurve: [{ kind: "wireCurve", id: 6 }], controlCurve: [{ kind: "wireCurve", id: 7 }, { kind: "wireCurve", id: 8 }] },
    { body: "body", baseCurve: { type: "curve", id: 6 }, controlCurve: [{ type: "curve", id: 7 }, { type: "curve", id: 8 }], keepBaseLength: false, startPercent: 30, twistLaw: "linear", endTwist: 45, keepInput: true, bodyType: "sheet", tolerance: 0.001 },
  ],
  ["a law extension off the face of two edges, by default", "lawExtension", {}, { curve: [{ kind: "wireCurve", id: 6 }, { kind: "wireCurve", id: 7 }] }, { curve: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }] }],
  [
    "a law extension by equation, asymmetric, its other side linear, from a face picked apart",
    "lawExtension",
    { lengthLaw: "equation", lengthParameter: "u", lengthFunction: "10 + 10 * u^2", side: "asymmetric", otherLengthLaw: "linear", otherLength: "5", otherEndLength: "15" },
    { curve: [{ kind: "wireCurve", id: 6 }], faces: [FACE(3)] },
    { curve: { type: "curve", id: 6 }, faces: ["extrude:2:side:5"], lengthLaw: "equation", lengthParameter: "u", lengthFunction: "10 + 10 * u^2", side: "asymmetric", otherLengthLaw: "linear", otherLength: 5, otherEndLength: 15 },
  ],
  [
    "a law extension of length by points and transitions, of angle by a law curve reversed",
    "lawExtension",
    { lengthLaw: "multiTransition", lengthCount: "3", "lengthPoints.0.value": "10", "lengthPoints.0.transition": "minMax", "lengthPoints.1.percent": "50", "lengthPoints.1.value": "20", "lengthPoints.1.transition": "blend", "lengthPoints.2.value": "10", angleLaw: "lawCurve", angleReverse: "true" },
    { curve: [{ kind: "wireCurve", id: 6 }], angleCurve: [{ kind: "wireCurve", id: 7 }], angleBaseLine: [{ kind: "wireCurve", id: 8 }] },
    {
      curve: { type: "curve", id: 6 },
      lengthLaw: "multiTransition",
      lengthPoints: [{ percent: 0, value: 10, transition: "minMax" }, { percent: 50, value: 20, transition: "blend" }, { percent: 100, value: 10 }],
      angleLaw: "lawCurve",
      angleCurve: { type: "curve", id: 7 },
      angleBaseLine: { type: "curve", id: 8 },
      angleReverse: true,
    },
  ],
  ["bridge two curves at G2, reversed", "bridgeSurface", { continuity1: "G2", continuity2: "G2", reverse: "true" }, { edge1: [{ kind: "wireCurve", id: 6 }], edge2: [{ kind: "wireCurve", id: 7 }] }, { edge1: { type: "curve", id: 6 }, edge2: { type: "curve", id: 7 }, continuity1: "G2", continuity2: "G2", reverse: true }],
  ["bridge two curves isoparametric, a linear tangent, limited and offset", "bridgeSurface", { flow: "isoparametric", tangentControl: "linear", magnitude1End: "2", limit1Start: "25", limit2End: "75", limit2Offset: "10" }, { edge1: [{ kind: "wireCurve", id: 6 }], edge2: [{ kind: "wireCurve", id: 7 }] }, { edge1: { type: "curve", id: 6 }, edge2: { type: "curve", id: 7 }, flow: "isoparametric", tangentControl: "linear", magnitude1End: 2, magnitude2End: 1, limit1Start: 25, limit2End: 75, limit2Offset: 10 }],
  ["bridge two curves, the first at G0, reversed", "bridgeSurface", { continuity1: "G0", magnitude2: "2", reverse: "true" }, { edge1: [{ kind: "wireCurve", id: 6 }], edge2: [{ kind: "wireCurve", id: 7 }] }, { edge1: { type: "curve", id: 6 }, edge2: { type: "curve", id: 7 }, continuity1: "G0", magnitude2: 2, reverse: true }],
  [
    "a mesh of three primary curves and two cross curves, the first primary tangent, a looser tolerance",
    "throughCurveMesh",
    { primaries: "3", firstPrimary: "G1", tolerance: "0.1" },
    { "primaries.0": [{ kind: "wireCurve", id: 6 }], "primaries.1": [{ kind: "wireCurve", id: 7 }], "primaries.2": [{ kind: "wireCurve", id: 8 }], "crosses.0": [{ kind: "wireCurve", id: 6 }, { kind: "wireCurve", id: 7 }], "crosses.1": [{ kind: "wireCurve", id: 8 }] },
    { primaries: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }, { type: "curve", id: 8 }], crosses: [[{ type: "curve", id: 6 }, { type: "curve", id: 7 }], { type: "curve", id: 8 }], continuity: { firstPrimary: "G1" }, tolerance: 0.1 },
  ],
  ["patch all the openings of a sheet", "patchOpenings", { continuity: "G1" }, { body: [{ kind: "body", name: "8" }] }, { body: "8", continuity: "G1" }, twoBodies],
  ["ruled from a curve to a point", "ruled", {}, { section1: [{ kind: "wireCurve", id: 6 }], section2: [{ kind: "pointFeature", id: 3 }] }, { sections: [{ type: "curve", id: 6 }], endPoint: { type: "feature", id: 3 }, boolean: "none" }],
  ["ruled developable within a G0 tolerance", "ruled", { alignment: "developable", toleranceG0: "0.001" }, { section1: [{ kind: "wireCurve", id: 6 }], section2: [{ kind: "wireCurve", id: 7 }] }, { sections: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], alignment: "developable", toleranceG0: 0.001, boolean: "none" }],
  ["ruled by points as a sheet", "ruled", { alignment: "byPoints", bodyType: "sheet" }, { section1: [{ kind: "wireCurve", id: 6 }], section2: [{ kind: "sketch", id: 1 }] }, { sections: [{ type: "curve", id: 6 }, { type: "sketch", sketch: 1 }], alignment: "byPoints", bodyType: "sheet", boolean: "none" }],
  [
    "swept, two sections along a guide turning with ZC, scaled",
    "swept",
    { sections: "2", orientation: "vector", "vector.type": "zc", factor: "2" },
    { "sections.0": [{ kind: "wireCurve", id: 6 }], "sections.1": [{ kind: "wireCurve", id: 7 }], guide: [{ kind: "wireCurve", id: 8 }] },
    { sections: [{ type: "curve", id: 6 }, { type: "curve", id: 7 }], guide: { type: "curve", id: 8 }, orientation: "vector", vector: { type: "datum", name: "Z" }, factor: 2, boolean: "none" },
  ],
  [
    "swept along two guides square to a spine, scaled laterally",
    "swept",
    { scaling2: "lateral" },
    { "sections.0": [{ kind: "wireCurve", id: 6 }], guide: [{ kind: "wireCurve", id: 8 }], guide2: [{ kind: "wireCurve", id: 7 }], spine: [{ kind: "sketch", id: 1 }] },
    { sections: [{ type: "curve", id: 6 }], guide: { type: "curve", id: 8 }, guide2: { type: "curve", id: 7 }, spine: { type: "sketch", sketch: 1 }, scaling: "lateral", boolean: "none" },
  ],
  [
    "swept from its section to the end of the guide, twisted, scaled by a cubic function",
    "swept",
    { location: "ends", orientation: "angularLaw", angleEnd: "45", scaling: "blend", blend: "cubic", scaleEnd: "3" },
    { "sections.0": [{ kind: "wireCurve", id: 6 }], guide: [{ kind: "wireCurve", id: 8 }] },
    { sections: [{ type: "curve", id: 6 }], guide: { type: "curve", id: 8 }, location: "ends", orientation: "angularLaw", angleStart: 0, angleEnd: 45, scaling: "blend", blend: "cubic", scaleStart: 1, scaleEnd: 3, boolean: "none" },
  ],
  [
    "swept toward a point with a constant area",
    "swept",
    { orientation: "point", "orientationPoint.type": "coordinates", "orientationPoint.x": "0", "orientationPoint.y": "0", "orientationPoint.z": "5", scaling: "area", law: "constant", lawStart: "4" },
    { "sections.0": [{ kind: "wireCurve", id: 6 }], guide: [{ kind: "wireCurve", id: 8 }] },
    { sections: [{ type: "curve", id: 6 }], guide: { type: "curve", id: 8 }, orientation: "point", orientationPoint: [0, 0, 5], scaling: "area", law: "constant", lawStart: 4, boolean: "none" },
  ],
  ["boss at a point", "boss", { taperAngle: "5" }, { face: [FACE(1)], point: [{ kind: "vertex", id: 1 }] }, { face: END, point: { type: "vertex", name: "vertex(a)" }, diameter: 20, height: 10, taperAngle: 5 }],
  ["rectangular pocket along an edge", "pocket", { shape: "rectangular", cornerRadius: "2" }, { face: [FACE(1)], horizontal: [EDGE(1)] }, { face: END, horizontal: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" }, shape: "rectangular", length: 40, width: 20, cornerRadius: 2, depth: 10 }],
  ["cylindrical pocket with a floor radius", "pocket", { floorRadius: "1" }, { face: [FACE(1)] }, { face: END, diameter: 20, depth: 10, floorRadius: 1 }],
  ["pad", "pad", {}, { face: [FACE(1)] }, { face: END, length: 40, width: 20, height: 10 }],
  ["U-slot", "slot", { shape: "uSlot" }, { face: [FACE(1)] }, { face: END, shape: "uSlot", cornerRadius: 2, width: 10, depth: 8, length: 40 }],
  ["U groove", "groove", { shape: "uGroove" }, { face: [FACE(3)] }, { face: { type: "face", name: "extrude:2:side:5" }, shape: "uGroove", cornerRadius: 1, diameter: 20, width: 4 }],
  ["thread from the face, full", "thread", {}, { face: [FACE(3)] }, { face: { type: "face", name: "extrude:2:side:5" } }],
  ["thread of a fine size, 12 long, left hand, alone", "thread", { sizing: "table", size: "M10x1.25", full: "", length: "12", handedness: "left", includeInstances: "" }, { face: [FACE(3)] }, { face: { type: "face", name: "extrude:2:side:5" }, size: "M10x1.25", length: 12, handedness: "left", includeInstances: false }],
  ["detailed thread, rolled, chamfered at its start", "thread", { threadType: "detailed", method: "rolled", chamfer: "true", includeInstances: "" }, { face: [FACE(3)] }, { type: "detailed", face: { type: "face", name: "extrude:2:side:5" }, method: "rolled", chamfer: true }],
  ["pattern geometry along a path", "patternGeometry", { layout: "along", percent: "true", spacingP: "countAndSpan", countP: "3", spanP: "100", pathMethod: "rigid" }, { path: [EDGE(1)] }, { layout: "along", path: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" }, along: { spacing: "countAndSpan", count: 3, span: 100, percent: true }, pathMethod: "rigid" }],
  ["pattern face to the points of a sketch", "patternFace", { layout: "general" }, { faces: [FACE(3)], from: [{ kind: "vertex", id: 1 }], to: [{ kind: "rule", of: "point", rule: "sketchPoints", feature: 1 }] }, { faces: ["extrude:2:side:5"], layout: "general", from: { type: "vertex", name: "vertex(a)" }, to: { type: "sketch", sketch: 1 } }],
  ["mirror face in a datum plane", "mirrorFace", {}, { faces: [FACE(3)], plane: [XY] }, { faces: ["extrude:2:side:5"], plane: { type: "datum", name: "XY" } }],
  ["pattern feature to two points", "pattern", { layout: "general", "from.type": "coordinates" }, { features: [{ kind: "feature", id: 5 }], to: [{ kind: "vertex", id: 1 }, { kind: "vertex", id: 2 }] }, { features: [5], layout: "general", from: [0, 0, 0], to: [{ type: "vertex", name: "vertex(a)" }, { type: "vertex", name: "vertex(b)" }] }],
];

suite("the dialogs of faces edited, sheets, form features and patterns", () => {
  it.each(CASES)("%s", (_, kind, values, picks, expected, where = context) => {
    const described = made(kind, values, picks, where);
    expect(described).toEqual({ type: COMMANDS[kind]!.type, params: expected });
    if ("type" in described) expect(reopened(described.type, described.params, where)).toEqual(described);
  });

  it("covers every command of the file", () => {
    const covered = new Set(CASES.map(([, kind]) => kind));
    for (const def of CORE_COMMANDS) expect(covered.has(def.kind), def.kind).toBe(true);
  });

  it("keeps the further points and the continuity of each reference of a fill when it is edited", () => {
    const params = {
      boundary: [{ type: "curve", id: 6, continuity: "G2" }, { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" }],
      continuity: "G1",
      points: [[1, 2, 3], [4, 5, 6], [7, 8, 9]],
    };
    expect(reopened("fillSurface", params)).toEqual({ type: "fillSurface", params });
    const feature = { id: 20, type: "fillSurface", params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
    const state = loadState(COMMANDS.fillSurface!, feature, context);
    const rows = COMMANDS.fillSurface!.blocks(state, context).flatMap((block) => block.rows);
    expect(rows.flatMap((row) => (row.row === "note" ? [row.text] : []))).toContain("2 more points");
    const list = rows.find((row) => row.row === "list") as { items: { text: string }[] };
    expect(list.items.map((item) => item.text)).toEqual(["Edge 1: G2", "Edge 2: G1"]);
  });

  it("sets the continuity of each edge of a fill from its list, and keeps constraint faces apart from the edges", () => {
    const def = COMMANDS.fillSurface!;
    let state: CommandState = { ...newState(def, context), picks: { boundary: [EDGE(1), EDGE(2)], constraintFaces: [FACE(3)] } };
    state = { ...state, values: { ...state.values, continuity: "G1" } };
    const rowsOf = (at: CommandState) => def.blocks(at, context).flatMap((block) => block.rows);
    expect(rowsOf(state).some((row) => row.row === "choice" && row.id === "edgeContinuity")).toBe(false);
    state = def.action!(state, "fillEdge:0", context);
    expect(state.values.edgeContinuity).toBe("G1");
    expect(rowsOf(state).some((row) => row.row === "choice" && row.id === "edgeContinuity")).toBe(true);
    state = def.changed!({ ...state, values: { ...state.values, edgeContinuity: "G0" } }, "edgeContinuity", context);
    const list = rowsOf(state).find((row) => row.row === "list") as { items: { text: string; active: boolean }[] };
    expect(list.items).toEqual([expect.objectContaining({ text: "Edge 1: G0", active: true }), expect.objectContaining({ text: "Edge 2: G1", active: false })]);
    const described = describe(def, state, context);
    expect(described).toMatchObject({ type: "fillSurface", params: { boundary: [{ type: "edge", continuity: "G0" }, { type: "edge" }], continuity: "G1", constraintFaces: ["extrude:2:side:5"] } });
    if ("type" in described) expect((described.params as { boundary: { continuity?: string }[] }).boundary[1]!.continuity).toBeUndefined();
    if ("type" in described) expect(reopened("fillSurface", described.params)).toEqual(described);
    expect(def.transient).toContain("keptContinuity");
  });

  it("makes one offset feature for each face, each with the distance of its set", () => {
    const values = { output: "each", offsetSets: "2", distance: "2", "distance.1": "3", partial: "true" };
    const picks = { faces: [FACE(1), FACE(3)], "faces.1": [FACE(2)] };
    const described = made("offsetSurface", values, picks);
    expect(described).toMatchObject({
      type: "offsetSurface",
      each: [
        { faces: ["extrude:2:end"], distance: 2, partial: true },
        { faces: ["extrude:2:side:5"], distance: 2, partial: true },
        { faces: ["extrude:2:start"], distance: 3, partial: true },
      ],
    });
    // One face: one feature, made as for all faces.
    expect(made("offsetSurface", { output: "each" }, { faces: [FACE(1)] })).toEqual({ type: "offsetSurface", params: { faces: ["extrude:2:end"], distance: 5 } });
    // A feature edited stays one feature.
    const base = newState(COMMANDS.offsetSurface!, context);
    const editing: CommandState = { ...base, editing: 20, values: { ...base.values, output: "each" }, picks };
    expect(describe(COMMANDS.offsetSurface!, editing, context)).not.toHaveProperty("each");
  });

  it("stores a reversed distance negative, a formula as -(formula)", () => {
    expect(signed(3, true)).toBe(-3);
    expect(signed("w/2", true)).toBe("-(w/2)");
    expect(unsigned("-(w/2)")).toEqual({ value: "w/2", reverse: true });
    expect(unsigned(4)).toEqual({ value: 4, reverse: false });
  });

  it("refuses what the engine would refuse, in words", () => {
    expect(made("slot", { shape: "ballEnd", depth: "4" }, { face: [FACE(1)] })).toEqual({ error: "A ball-end slot must be deeper than half its width" });
    expect(made("thicken", { offset1: "0", offset2: "0" }, { body: [{ kind: "body", name: "8" }] }, twoBodies)).toEqual({ error: "Offset 1 and Offset 2 must differ" });
    expect(made("throughCurves", {}, { "sections.0": [{ kind: "sketch", id: 1 }] })).toEqual({ missing: "Select the curves of section 2" });
    expect(made("swept", {}, { "sections.0": [{ kind: "sketch", id: 1 }] })).toEqual({ missing: "Select the guide: one chain of curves" });
    expect(made("faceBlend", {}, { face1: [FACE(1)] })).toEqual({ missing: "Select the second set of faces" });
    expect(made("ruled", {}, { section1: [{ kind: "sketch", id: 1 }] })).toEqual({ missing: "Select the curves of the second section string, or a point" });
    expect(made("bridgeSurface", {}, { edge1: [{ kind: "wireCurve", id: 6 }] })).toEqual({ missing: "Select the second edge or curve" });
    expect(made("lawExtension", {}, {})).toEqual({ missing: "Select the base curve or edges" });
    expect(made("throughCurveMesh", {}, { "primaries.0": [{ kind: "wireCurve", id: 6 }], "primaries.1": [{ kind: "wireCurve", id: 7 }], "crosses.0": [{ kind: "wireCurve", id: 8 }] })).toEqual({ missing: "Select the curves of cross curve 2" });
    expect(made("throughCurveMesh", { tolerance: "0" }, { "primaries.0": [{ kind: "wireCurve", id: 6 }], "primaries.1": [{ kind: "wireCurve", id: 7 }], "crosses.0": [{ kind: "wireCurve", id: 8 }], "crosses.1": [{ kind: "wireCurve", id: 6 }] })).toEqual({ error: "The intersection tolerance must be greater than zero" });
    expect(
      made("throughCurveMesh", { primaries: "3" }, { "primaries.0": [{ kind: "wireCurve", id: 6 }], "primaries.2": [{ kind: "wireCurve", id: 7 }], "crosses.0": [{ kind: "wireCurve", id: 8 }], "crosses.1": [{ kind: "wireCurve", id: 6 }] }),
    ).toEqual({ missing: "Select the curves of primary curve 2" });
    expect(made("throughCurves", { sections: "3" }, { "sections.0": [{ kind: "wireCurve", id: 6 }], "sections.2": [{ kind: "wireCurve", id: 7 }] })).toEqual({ missing: "Select the curves of section 2" });
    expect(made("throughCurves", { sections: "1" }, { "sections.0": [{ kind: "wireCurve", id: 6 }] })).toEqual({ missing: "Add a second section, or a point before or after it" });
    expect(made("throughCurves", { sections: "3" }, { "sections.0": [{ kind: "wireCurve", id: 6 }], "sections.1": [{ kind: "pointFeature", id: 3 }], "sections.2": [{ kind: "wireCurve", id: 7 }] })).toEqual({
      error: "A point can only be the first or the last section",
    });
    expect(made("patchOpenings", {}, {})).toEqual({ missing: "Select the sheet whose holes are patched" });
  });
});

suite("references picked in a displayed assembly whose work part is a component", () => {
  const shifted = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 80, 0, 0, 1];
  // Faces 1 to 3 of the assembly are the work part's (component 2), 4 to 6 those of component 1.
  const inAssembly: Context["inAssembly"] = {
    work: [2],
    locate: (kind, id) => (kind === "face" || kind === "edge" ? { path: id <= 3 ? [2] : [1], local: id <= 3 ? id : id - 3, names: context.names!, matrix: shifted } : null),
  };
  const where: Context = { ...context, features: [], names: { faces: [], edges: [], vertices: [], bodies: [] }, bodies: [], inAssembly };
  it("names geometry of the work part inside it, and links geometry of another component", () => {
    expect(planeRef(where, FACE(1))).toEqual(END);
    expect(planeRef(where, FACE(4), true)).toEqual({ occurrence: [1], ref: { ...END, reverse: true } });
    expect(pointRef(where, { kind: "edge", id: 4, at: "end" })).toEqual({ occurrence: [1], ref: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)", at: "end" } });
  });
  it("gives a point clicked in the assembly in its axes, and edges of the work part by name in a list", () => {
    expect(pointRef(where, { kind: "location", at: [1, 2, 3] })).toEqual({ type: "point", at: [1, 2, 3], relativeTo: "displayed" });
    expect(made("edgeBlend", { "radius.0": "2" }, { "edges.0": [EDGE(1)] }, where)).toMatchObject({ params: { edges: ["edge(extrude:2:end|extrude:2:side:5)"] } });
  });
});

suite("datums of another component picked in context", () => {
  const ref = { occurrence: [1], ref: { type: "feature", id: 4, axis: "Z" } };
  it("takes an axis of a coordinate system as a direction, reversed inside its reference, and its origin as a point", () => {
    const [axis, origin] = componentDatumPicks("axis", ref, "Z Axis of DCS (4) of plate");
    expect(axisRef(context, axis!, true)).toEqual({ occurrence: [1], ref: { type: "feature", id: 4, axis: "Z", reverse: true } });
    expect(origin).toMatchObject({ as: "point", label: "Origin of DCS (4) of plate" });
    expect(pointRef(context, origin!)).toEqual({ occurrence: [1], ref: { type: "feature", id: 4 } });
  });
  it("tells parameters that link geometry of another component from those of the work part alone", () => {
    expect(linksAnotherComponent({ section: [{ type: "sketch", sketch: 2 }], endObject: { occurrence: [1], ref: { type: "face", name: "f" } } })).toBe(true);
    expect(linksAnotherComponent({ points: [{ type: "point", at: [1, 2, 3], relativeTo: "displayed" }], plane: { occurrence: [], ref: { type: "datum", name: "XY" } } })).toBe(true);
    expect(linksAnotherComponent({ points: [{ type: "point", at: [1, 2, 3], relativeTo: "displayed" }], edges: ["edge(a)"] })).toBe(false);
  });
  it("takes a datum plane as a plane and as its normal, with no point", () => {
    const picks = componentDatumPicks("datum", { occurrence: [1], ref: { type: "feature", id: 5 } }, "Datum Plane (5) of plate");
    expect(picks).toHaveLength(1);
    expect(planeRef(context, picks[0]!)).toEqual({ occurrence: [1], ref: { type: "feature", id: 5 } });
    expect(axisRef(context, picks[0]!)).toEqual({ occurrence: [1], ref: { type: "feature", id: 5 } });
  });
});

suite("the vector of Move Face", () => {
  const def = COMMANDS.moveFace!;
  const opened = (values: Record<string, string> = {}): CommandState => {
    const base = newState(def, context);
    return { ...base, values: { ...base.values, ...values } };
  };
  const withFace = (state: CommandState, face = FACE(1)): CommandState => ({ ...state, picks: { ...state.picks, faces: [face] } });

  it("starts as a motion by distance and angle", () => {
    expect(opened().values.motion).toBe("distanceAngle");
  });

  it("takes the normal of the first face picked, and the feature moves the face along it", () => {
    const before = opened({ motion: "distance", distance: "3" });
    const after = def.picked!(before, withFace(before));
    expect(after.picks.direction).toEqual([FACE(1)]);
    expect(describe(def, after, context)).toEqual({ type: "moveFace", params: { faces: ["extrude:2:end"], motion: { direction: END, distance: 3 } } });
  });

  it("is the face's normal for a motion by the distance between points, and its axis for a radial distance", () => {
    const between = opened({ motion: "distanceBetweenPoints" });
    expect(def.picked!(between, withFace(between)).picks.direction).toEqual([FACE(1)]);
    const radial = opened({ motion: "radialDistance" });
    expect(def.picked!(radial, withFace(radial)).picks.axis).toEqual([FACE(1)]);
  });

  it("is the axis of a motion by distance and angle", () => {
    const before = opened({ motion: "distanceAngle" });
    const after = def.picked!(before, withFace(before));
    expect(after.picks.axis).toEqual([FACE(1)]);
    expect(after.picks.direction ?? []).toEqual([]);
  });

  it("is taken when the motion becomes one by distance and angle after the face", () => {
    const state = withFace(opened({ motion: "distanceAngle" }));
    expect(def.changed!(state, "motion", context).picks.axis).toEqual([FACE(1)]);
  });

  it("is not guessed for a turn alone, nor over a vector chosen, nor by a second face", () => {
    const angle = opened({ motion: "angle" });
    expect(def.picked!(angle, withFace(angle)).picks.axis ?? []).toEqual([]);
    const typed = opened({ motion: "distance", "direction.type": "zc" });
    expect(def.picked!(typed, withFace(typed)).picks.direction ?? []).toEqual([]);
    const picked = { ...opened({ motion: "distance" }), picks: { direction: [EDGE(1)] } };
    expect(faceVector(withFace(picked)).picks.direction).toEqual([EDGE(1)]);
    const first = withFace(opened({ motion: "distance" }));
    const cleared = { ...first, picks: { ...first.picks, direction: [] } };
    expect(def.picked!(cleared, withFace(cleared, FACE(2))).picks.direction).toEqual([]);
  });
});

suite("Thicken by regions", () => {
  const strip = { name: "8", feature: 8, firstFace: 4, faceCount: 3, firstEdge: 3, edgeCount: 1, firstVertex: 3, vertexCount: 0, kind: "sheet" as const };
  const withStrip: Context = {
    ...context,
    names: { ...context.names!, faces: [...context.names!.faces, "extrude:8:side:11", "extrude:8:side:12", "extrude:8:side:13"] },
    bodies: [...context.bodies, strip],
  };
  const BODY = { body: [{ kind: "body" as const, name: "8" }] };

  it("gives each region its own offsets, reversed ones negative, the faces pierced, and reopens them", () => {
    const values = { offset2: "0", regionSets: "2", "regionOffset1.0": "0", "regionOffset2.0": "3", "regionOffset1.1": "0", "regionOffset2.1": "1", "regionReverse.1": "true" };
    const picks = { ...BODY, pierce: [FACE(6)], "regions.0": [FACE(5)], "regions.1": [FACE(4)] };
    const regions = [
      { faces: ["extrude:8:side:12"], offset1: 0, offset2: 3 },
      { faces: ["extrude:8:side:11"], offset1: 0, offset2: -1 },
    ];
    const params = { body: "8", offset1: 2, offset2: 0, pierce: ["extrude:8:side:13"], regions, boolean: "none" };
    expect(made("thicken", values, picks, withStrip)).toEqual({ type: "thicken", params });
    expect(reopened("thicken", params, withStrip)).toEqual({ type: "thicken", params });
  });

  it("asks for the faces of a set added and refuses a region without thickness", () => {
    expect(made("thicken", { regionSets: "2" }, { ...BODY, "regions.0": [FACE(5)] }, withStrip)).toEqual({ missing: "Select the faces of region 2" });
    expect(made("thicken", { "regionOffset1.0": "1", "regionOffset2.0": "1" }, { ...BODY, "regions.0": [FACE(5)] }, withStrip)).toEqual({ error: "Offset 1 and Offset 2 of region 1 must differ" });
    expect(made("thicken", {}, BODY, withStrip)).toEqual({ type: "thicken", params: { body: "8", offset1: 2, offset2: 0, boolean: "none" } });
  });
});
