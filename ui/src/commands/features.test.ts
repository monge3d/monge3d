// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature } from "../engine/types";
import { CORE_COMMANDS } from "./core";
import { waveLink } from "./links";
import { assemblyCut, promoteBody } from "./assemblyFeatures";
import { CURVES, SWEEPS } from "./curves";
import { openEnds } from "../app/rules";
import { rib } from "./rib";
import { rasterImage } from "./rasterImage";
import { SHEET_METAL_COMMANDS } from "./sheetMetal";
import { SIMULATION_COMMANDS } from "./simulation";
import { COMMANDS, ON_CURVE_AXIS_ORIENTATIONS, ON_CURVE_PLANE_ORIENTATIONS, commandFor, holeCount, inferAxisType, inferPlaneType, clearanceSizes, sectionOpenEnds } from "./features";
import { WCS_COMMANDS } from "./wcs";
import { DISPLAY_COMMANDS } from "./display";
import { allRows, attachResolutions, roundInches, closeEmbedding, describe, loadState, newState, nestedPlace, nextStep, openEmbedding, rowDone, seedConstructors, step, steps, stepsAt, stepsForAction, summarized, takesPoints, type CommandState, type Context, type Picked } from "./model";

const body = { feature: 2, firstFace: 1, faceCount: 3, firstEdge: 1, edgeCount: 2, firstVertex: 1, vertexCount: 2 };
const context: Context = {
  features: [
    { id: 1, type: "sketch", params: { plane: { type: "datum", name: "XY" }, entities: [], constraints: [] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] },
    { id: 9, type: "datumPlane", params: { type: "xcyc" }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] },
    { id: 10, type: "datumAxis", params: { type: "zc" }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] },
  ],
  names: { faces: ["extrude:2:end", "extrude:2:start", "extrude:2:side:5"], edges: ["edge(extrude:2:end|extrude:2:side:5)", "edge(extrude:2:side:5|extrude:2:start)"], vertices: ["vertex(a)", "vertex(b)"], bodies: [{ name: "2", ...body }] },
  bodies: [{ name: "2", ...body }],
  expressions: { width: 40 },
  hasSolid: true,
};

const SKETCH: Picked = { kind: "sketch", id: 1 };
const SKETCH_POINTS: Picked = { kind: "rule", of: "point", rule: "sketchPoints", feature: 1 };
const FACE = (id: number): Picked => ({ kind: "face", id });
const EDGE = (id: number): Picked => ({ kind: "edge", id });
const XY: Picked = { kind: "datumPlane", name: "XY" };
const Z: Picked = { kind: "datumAxis", name: "Z" };
const BODY: Picked = { kind: "body", name: "2" };

function made(kind: string, values: Record<string, string>, picks: Record<string, Picked[]>, where: Context = context) {
  const base = newState(COMMANDS[kind]!, where);
  const state: CommandState = { ...base, values: { ...base.values, ...values }, picks };
  return describe(COMMANDS[kind]!, state, where);
}

/** A feature as the engine would give it back, to check that its dialog reopens with the same description. */
function reopened(type: string, params: unknown) {
  const feature = { id: 20, type, params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as Feature;
  const def = commandFor(feature)!;
  return describe(def, loadState(def, feature, context), context);
}

/** Every case: the state of the dialog, the parameters expected, which must also survive closing and reopening. */
const CASES: [string, string, Record<string, string>, Record<string, Picked[]>, unknown][] = [
  ["extrude with defaults", "extrude", {}, { section: [SKETCH] }, { sketch: 1, end: 25, boolean: "inferred" }],
  ["extrude of chosen curves, from a formula, reversed, subtracting", "extrude", { start: "-5", end: "width/2", "direction.reverse": "true", boolean: "subtract" }, { section: [{ kind: "curve", sketch: 1, entity: 4 }, { kind: "curve", sketch: 1, entity: 6 }], target: [BODY] }, { sketch: 1, curves: [4, 6], start: -5, end: "width/2", direction: "reversed", boolean: "subtract", target: "2" }],
  ["extrude of regions, symmetric", "extrude", { endType: "symmetricValue", startType: "symmetricValue", end: "8" }, { section: [{ kind: "region", sketch: 1, curves: [3, 4], point: [1, 2] }] }, { sketch: 1, regions: [{ curves: [3, 4], point: [1, 2] }], end: { type: "symmetricValue", value: 8 }, boolean: "inferred" }],
  ["extrude until a face, through all behind, along an edge", "extrude", { startType: "throughAll", endType: "untilSelected" }, { section: [SKETCH], endObject: [FACE(1)], direction: [EDGE(1)] }, { sketch: 1, start: { type: "throughAll" }, end: { type: "untilSelected", face: { type: "face", name: "extrude:2:end" } }, direction: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" }, boolean: "inferred" }],
  ["extrude until two faces", "extrude", { endType: "untilSelected" }, { section: [SKETCH], endObject: [FACE(1), FACE(2)] }, { sketch: 1, end: { type: "untilSelected", faces: [{ type: "face", name: "extrude:2:end" }, { type: "face", name: "extrude:2:start" }] }, boolean: "inferred" }],
  ["extrude until a body, and until a face offset", "extrude", { startType: "untilSelected", startOffset: "-2", endType: "untilSelected" }, { section: [SKETCH], startObject: [FACE(2)], endObject: [BODY] }, { sketch: 1, start: { type: "untilSelected", face: { type: "face", name: "extrude:2:start" }, offset: -2 }, end: { type: "untilSelected", body: "2" }, boolean: "inferred" }],
  ["extrude until next and until extended", "extrude", { startType: "untilExtended", endType: "untilNext" }, { section: [SKETCH], startObject: [FACE(2)] }, { sketch: 1, start: { type: "untilExtended", face: { type: "face", name: "extrude:2:start" } }, end: { type: "untilNext" }, boolean: "inferred" }],
  ["extrude with draft and two-sided offset", "extrude", { draft: "fromStartLimit", draftAngle: "3", offset: "twoSided", offsetStart: "1", offsetEnd: "4", boolean: "none" }, { section: [SKETCH] }, { sketch: 1, end: 25, draft: { type: "fromStartLimit", angle: 3 }, offset: { type: "twoSided", start: 1, end: 4 }, boolean: "none" }],
  ["revolve about a datum axis", "revolve", { end: "180" }, { section: [SKETCH], axis: [Z] }, { sketch: 1, axis: { type: "datum", name: "Z" }, end: 180, boolean: "inferred" }],
  ["revolve until a body", "revolve", { "axis.type": "yc", "axisPoint.type": "coordinates", "axisPoint.x": "10", endType: "untilSelected" }, { section: [SKETCH], endObject: [BODY] }, { sketch: 1, axis: { type: "vector", direction: [0, 1, 0], point: [10, 0, 0] }, end: { type: "untilSelected", body: "2" }, boolean: "inferred" }],
  ["revolve about YC through a point, until a plane", "revolve", { "axis.type": "yc", "axisPoint.type": "coordinates", "axisPoint.x": "10", endType: "untilSelected" }, { section: [SKETCH], endObject: [XY] }, { sketch: 1, axis: { type: "vector", direction: [0, 1, 0], point: [10, 0, 0] }, end: { type: "untilSelected", face: { type: "datum", name: "XY" } }, boolean: "inferred" }],
  ["simple through hole", "hole", {}, { points: [SKETCH_POINTS] }, { points: [{ type: "rule", rule: "sketchPoints", sketch: 1 }], form: "simple", diameter: 8, depthLimit: "throughBody" }],
  ["counterbored hole to a depth, normal to the face, kept as a body", "hole", { form: "counterbored", depthLimit: "value", depth: "12", depthTo: "coneTip", direction: "normalToFace", boolean: "none", extendStart: "true" }, { points: [SKETCH_POINTS] }, { points: [{ type: "rule", rule: "sketchPoints", sketch: 1 }], form: "counterbored", diameter: 8, depthLimit: "value", depth: 12, depthTo: "coneTip", tipAngle: 118, cboreDiameter: 14, cboreDepth: 5, direction: "normalToFace", extendStart: true, boolean: "none" }],
  ["countersunk hole until a face, along a vector", "hole", { form: "countersunk", depthLimit: "untilSelected", direction: "vector", "vector.type": "-zc" }, { points: [SKETCH_POINTS], until: [FACE(2)] }, { points: [{ type: "rule", rule: "sketchPoints", sketch: 1 }], form: "countersunk", diameter: 8, depthLimit: "untilSelected", csinkDiameter: 14, csinkAngle: 90, until: { type: "face", name: "extrude:2:start" }, direction: { type: "datum", name: "Z", reverse: true } }],
  ["tapered hole", "hole", { form: "tapered", depthLimit: "value", direction: "-1" }, { points: [SKETCH_POINTS] }, { points: [{ type: "rule", rule: "sketchPoints", sketch: 1 }], form: "tapered", diameter: 8, depthLimit: "value", depth: 10, taperAngle: 10, direction: -1 }],
  ["block at the origin", "block", {}, {}, { dx: 100, dy: 100, dz: 100, boolean: "none" }],
  ["block from two points and a height, united", "block", { type: "twoPointsAndHeight", "origin.type": "coordinates", "origin.x": "1", "origin.y": "2", "origin.z": "3", height: "width", boolean: "unite" }, { point2: [{ kind: "vertex", id: 2 }] }, { origin: [1, 2, 3], boolean: "unite", type: "twoPointsAndHeight", point2: { type: "vertex", name: "vertex(b)" }, height: "width" }],
  ["cylinder along ZC", "cylinder", {}, {}, { diameter: 50, height: 100, boolean: "none" }],
  ["cylinder along an edge at a vertex", "cylinder", { "axis.type": "inferred", "axis.reverse": "true" }, { axis: [EDGE(2)], point: [{ kind: "vertex", id: 1 }] }, { axis: { type: "edge", name: "edge(extrude:2:side:5|extrude:2:start)", reverse: true }, point: { type: "vertex", name: "vertex(a)" }, diameter: 50, height: 100, boolean: "none" }],
  ["cone by base diameter, height and half angle", "cone", { type: "baseDiameterHeightAndHalfAngle", halfAngle: "20" }, {}, { type: "baseDiameterHeightAndHalfAngle", baseDiameter: 50, height: 25, halfAngle: 20, boolean: "none" }],
  ["sphere at a point", "sphere", { "center.type": "coordinates", "center.z": "5", diameter: "30" }, {}, { center: [0, 0, 5], diameter: 30, boolean: "none" }],
  ["subtract keeping the tool", "subtract", { keepTools: "true" }, { target: [BODY], tools: [{ kind: "body", name: "4" }] }, { target: "2", tools: ["4"], keepTools: true }],
  ["datum plane at a distance", "datumPlane", { type: "atDistance", distance: "15", reverse: "true" }, { plane: [FACE(1)] }, { type: "atDistance", plane: { type: "face", name: "extrude:2:end" }, distance: 15, reverse: true }],
  ["datum plane at an angle", "datumPlane", { type: "atAngle", angle: "30" }, { plane: [XY], axis: [EDGE(1)] }, { type: "atAngle", plane: { type: "datum", name: "XY" }, axis: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" }, angle: 30 }],
  ["datum plane bisector, alternate", "datumPlane", { type: "bisector", alternate: "true" }, { plane: [FACE(1)], plane2: [FACE(3)] }, { type: "bisector", plane: { type: "face", name: "extrude:2:end" }, plane2: { type: "face", name: "extrude:2:side:5" }, alternate: true }],
  ["datum plane tangent at an angle", "datumPlane", { type: "tangent", tangentAngle: "90" }, { face: [FACE(3)] }, { type: "tangent", face: { type: "face", name: "extrude:2:side:5" }, angle: 90 }],
  ["datum plane on a curve", "datumPlane", { type: "onCurve", locationValue: "25" }, { curve: [EDGE(1)] }, { type: "onCurve", curve: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" }, location: { type: "percent", value: 25 } }],
  ["datum plane through two lines", "datumPlane", { type: "twoLines" }, { line: [EDGE(1)], line2: [Z] }, { type: "twoLines", line: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" }, line2: { type: "datum", name: "Z" } }],
  ["fixed datum plane", "datumPlane", { type: "xczc", distance: "7" }, {}, { type: "xczc", distance: 7 }],
  ["datum axis where two planes meet", "datumAxis", { type: "intersection" }, { plane: [XY], plane2: [FACE(3)] }, { type: "intersection", plane: { type: "datum", name: "XY" }, plane2: { type: "face", name: "extrude:2:side:5" } }],
  ["datum axis of a face, reversed", "datumAxis", { type: "curveFaceAxis", reverse: "true" }, { object: [FACE(3)] }, { type: "curveFaceAxis", object: { type: "face", name: "extrude:2:side:5" }, reverse: true }],
  ["datum axis through two points", "datumAxis", { type: "twoPoints" }, { points: [{ kind: "vertex", id: 1 }, { kind: "vertex", id: 2 }] }, { type: "twoPoints", points: [{ type: "vertex", name: "vertex(a)" }, { type: "vertex", name: "vertex(b)" }] }],
  ["datum csys offset from another", "datumCsys", { reference: "selected", x: "10", rz: "45" }, { csys: [{ kind: "datumFeature", id: 12 }] }, { type: "offset", reference: { type: "feature", id: 12 }, translation: [10, 0, 0], rotation: [0, 0, 45] }],
  ["edge blend of one set", "edgeBlend", { "radius.0": "4" }, { "edges.0": [EDGE(1)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], radius: 4 }],
  ["edge blend of two sets", "edgeBlend", { sets: "2", set: "1", "radius.0": "4", "radius.1": "width/20" }, { "edges.0": [EDGE(1)], "edges.1": [EDGE(2)] }, { sets: [{ edges: ["edge(extrude:2:end|extrude:2:side:5)"], radius: 4 }, { edges: ["edge(extrude:2:side:5|extrude:2:start)"], radius: "width/20" }] }],
  ["asymmetric chamfer, reversed", "chamfer", { crossSection: "asymmetric", "distance.0": "1", "distance2.0": "3", reverse: "true" }, { "edges.0": [EDGE(1)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], reverse: true, distance: 1, crossSection: "asymmetric", distance2: 3 }],
  ["chamfer by offset and angle", "chamfer", { crossSection: "offsetAndAngle", "angle.0": "30" }, { "edges.0": [EDGE(2)] }, { edges: ["edge(extrude:2:side:5|extrude:2:start)"], distance: 2, crossSection: "offsetAndAngle", angle: 30 }],
  ["linear pattern in two directions with an instance left out", "pattern", { "direction1.type": "xc", count1: "3", pitch1: "20", useDirection2: "true", "direction2.type": "yc", spacing2: "countAndSpan", count2: "2", span2: "50", symmetric2: "true", suppressed: "[[1,1]]" }, { features: [{ kind: "feature", id: 5 }] }, { features: [5], suppressed: [[1, 1]], layout: "linear", direction1: { direction: { type: "datum", name: "X" }, count: 3, pitch: 20 }, direction2: { direction: { type: "datum", name: "Y" }, spacing: "countAndSpan", count: 2, span: 50, symmetric: true } }],
  ["circular pattern about a datum axis feature", "pattern", { layout: "circular", countA: "6" }, { features: [{ kind: "feature", id: 5 }], axis: [{ kind: "datumFeature", id: 10 }] }, { features: [5], layout: "circular", axis: { type: "feature", id: 10 }, angular: { spacing: "countAndSpan", count: 6, span: 360 } }],
  ["mirror feature", "mirrorFeature", {}, { features: [{ kind: "feature", id: 5 }, { kind: "feature", id: 6 }], plane: [{ kind: "datumFeature", id: 9 }] }, { features: [5, 6], plane: { type: "feature", id: 9 } }],
  ["mirror geometry", "mirrorBody", {}, { body: [BODY], plane: [{ kind: "datumPlane", name: "YZ" }] }, { body: "2", plane: { type: "datum", name: "YZ" } }],
  ["shell opened by a face, outward", "shell", { thickness: "1.5", outward: "true" }, { faces: [FACE(1)] }, { faces: ["extrude:2:end"], thickness: 1.5, direction: "outward" }],
  ["shell closed", "shell", { type: "shellAllFaces" }, { body: [BODY] }, { type: "shellAllFaces", body: "2", thickness: 2 }],
  ["draft from a stationary face", "draft", { "angle.0": "5" }, { "faces.0": [FACE(3)], plane: [FACE(2)] }, { faces: ["extrude:2:side:5"], angle: 5, plane: { type: "face", name: "extrude:2:start" } }],
  ["draft along a vector", "draft", { "direction.type": "zc" }, { "faces.0": [FACE(3)], plane: [XY] }, { faces: ["extrude:2:side:5"], angle: 10, plane: { type: "datum", name: "XY" }, direction: { type: "datum", name: "Z" } }],
  ["chamfer of two sets", "chamfer", { sets: "2", "distance.0": "1", "distance.1": "width/20" }, { "edges.0": [EDGE(1)], "edges.1": [EDGE(2)] }, { sets: [{ edges: ["edge(extrude:2:end|extrude:2:side:5)"], distance: 1 }, { edges: ["edge(extrude:2:side:5|extrude:2:start)"], distance: "width/20" }] }],
  ["asymmetric chamfer of two sets", "chamfer", { crossSection: "asymmetric", sets: "2", "distance.0": "1", "distance2.0": "2", "distance.1": "3", "distance2.1": "4" }, { "edges.0": [EDGE(1)], "edges.1": [EDGE(2)] }, { crossSection: "asymmetric", sets: [{ edges: ["edge(extrude:2:end|extrude:2:side:5)"], distance: 1, distance2: 2 }, { edges: ["edge(extrude:2:side:5|extrude:2:start)"], distance: 3, distance2: 4 }] }],
  ["shell with two alternate thicknesses", "shell", { sets: "2", "alternate.0": "4", "alternate.1": "width/10" }, { faces: [FACE(1)], "alternateFaces.0": [FACE(2)], "alternateFaces.1": [FACE(3)] }, { faces: ["extrude:2:end"], thickness: 2, alternate: [{ faces: ["extrude:2:start"], thickness: 4 }, { faces: ["extrude:2:side:5"], thickness: "width/10" }] }],
  ["conic edge blend by boundary and rho", "edgeBlend", { shape: "conic", "radius.0": "4", "rho.0": "0.6" }, { "edges.0": [EDGE(1)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], shape: "conic", radius: 4, rho: 0.6 }],
  ["conic edge blend by center and rho", "edgeBlend", { shape: "conic", conicMethod: "centerAndRho", "center.0": "3", "rho.0": "0.4" }, { "edges.0": [EDGE(1)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], shape: "conic", conicMethod: "centerAndRho", centerRadius: 3, rho: 0.4 }],
  ["conic edge blend by boundary and center", "edgeBlend", { shape: "conic", conicMethod: "boundaryAndCenter", "radius.0": "4", "center.0": "3" }, { "edges.0": [EDGE(1)] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], shape: "conic", conicMethod: "boundaryAndCenter", radius: 4, centerRadius: 3 }],
  ["draft from stationary edges", "draft", { type: "edges", "angle.0": "4" }, { "edges.0": [EDGE(1)] }, { type: "edges", edges: ["edge(extrude:2:end|extrude:2:side:5)"], angle: 4 }],
  ["draft from edges along -ZC", "draft", { type: "edges", "direction.reverse": "true" }, { "edges.0": [EDGE(1)] }, { type: "edges", edges: ["edge(extrude:2:end|extrude:2:side:5)"], angle: 10, direction: [0, 0, -1] }],
  ["draft of two sets", "draft", { sets: "2", "angle.0": "5", "angle.1": "-3" }, { "faces.0": [FACE(3)], "faces.1": [FACE(1)], plane: [XY] }, { sets: [{ faces: ["extrude:2:side:5"], angle: 5 }, { faces: ["extrude:2:end"], angle: -3 }], plane: { type: "datum", name: "XY" } }],
  ["offset face of two sets, reversed", "offsetFace", { sets: "2", "distance.0": "2", "distance.1": "3", reverse: "true" }, { "faces.0": [FACE(1)], "faces.1": [FACE(3)] }, { sets: [{ faces: ["extrude:2:end"], distance: -2 }, { faces: ["extrude:2:side:5"], distance: -3 }] }],
  ["offset face inward", "offsetFace", { "distance.0": "2", reverse: "true" }, { "faces.0": [FACE(1)] }, { faces: ["extrude:2:end"], distance: -2 }],
  ["scale body about a point", "scaleBody", { factor: "2", "point.type": "coordinates", "point.x": "5" }, {}, { factor: 2, point: [5, 0, 0] }],
  ["trim body, keeping the other side", "trimBody", { reverse: "true" }, { plane: [XY] }, { plane: { type: "datum", name: "XY", reverse: true } }],
  ["split body", "splitBody", {}, { body: [BODY], plane: [{ kind: "datumFeature", id: 9 }] }, { body: "2", plane: { type: "feature", id: 9 } }],
  ["split body by an extruded section", "splitBody", { toolOption: "extrude" }, { body: [BODY], section: [SKETCH] }, { body: "2", tool: { type: "extrude", sketch: 1 } }],
  ["split body by a revolved section", "splitBody", { toolOption: "revolve" }, { body: [BODY], section: [SKETCH], axis: [{ kind: "datumAxis", name: "Y" }] }, { body: "2", tool: { type: "revolve", sketch: 1, axis: { type: "datum", name: "Y" } } }],
  ["delete two bodies", "deleteBody", {}, { bodies: [BODY, { kind: "body", name: "4" }, BODY] }, { bodies: ["2", "4"] }],
  ["trim body by a face of another body", "trimBody", {}, { body: [BODY], plane: [{ kind: "face", id: 3 }] }, { body: "2", plane: { type: "face", name: "extrude:2:side:5" } }],
];

suite("from the state of a dialog to the parameters of its feature", () => {
  it.each(CASES)("%s", (_, kind, values, picks, expected) => {
    const described = made(kind, values, picks);
    expect(described).toEqual({ type: COMMANDS[kind]!.type, params: expected });
    // Reopening the feature gives a dialog that describes the same feature.
    if ("type" in described) expect(reopened(described.type, described.params)).toEqual(described);
  });

  it("has a dialog for every feature the engine makes from parameters", () => {
    const covered = new Set(CASES.map(([, kind]) => COMMANDS[kind]!.type));
    // Points, curves, sweeps along them and the WCS have their cases in `curves.test.ts`, faces edited, sheets and form features in `core.test.ts`, Rib in `rib.test.ts`, sheet metal in `sheetMetal.test.ts`, links in `links.test.ts`, promoted bodies and assembly cuts in `assemblyFeatures.test.ts`, the study dialogs in `simulation.test.ts`.
    const elsewhere = new Set([...CURVES, ...SWEEPS, ...WCS_COMMANDS, ...DISPLAY_COMMANDS, ...CORE_COMMANDS, ...SHEET_METAL_COMMANDS, ...SIMULATION_COMMANDS, rib, rasterImage, waveLink, promoteBody, assemblyCut].map((def) => def.kind));
    for (const def of Object.values(COMMANDS)) expect(covered.has(def.type) || elsewhere.has(def.kind) || ["unite", "intersect"].includes(def.kind), def.kind).toBe(true);
  });

  it("asks for what is missing with the cue of the step, and names the field that is wrong", () => {
    expect(made("extrude", {}, {})).toEqual({ missing: "Select section geometry" });
    expect(made("extrude", { end: "0x10" }, { section: [SKETCH] })).toEqual({ error: 'End: "0x10" is not a number' });
    expect(made("extrude", { end: "0" }, { section: [SKETCH] })).toEqual({ error: "Start and End must differ" });
    expect(made("edgeBlend", { "radius.0": "-1" }, { "edges.0": [EDGE(1)] })).toEqual({ error: "Radius 1 must be greater than 0" });
    expect(made("edgeBlend", { shape: "conic", "rho.0": "1" }, { "edges.0": [EDGE(1)] })).toEqual({ error: "Rho must be less than 1" });
    expect(made("revolve", { end: "400" }, { section: [SKETCH], axis: [Z] })).toEqual({ error: "The End angle must be greater than the Start angle, by 360 degrees at most" });
    expect(made("hole", { form: "counterbored", cboreDiameter: "6" }, { points: [SKETCH_POINTS] })).toEqual({ error: "C-Bore Diameter must be greater than Diameter" });
    expect(made("pattern", { "direction1.type": "xc", count1: "2.5" }, { features: [{ kind: "feature", id: 5 }] })).toEqual({ error: "Count must be a whole number, 1 or more" });
  });

  it("falls back to no Boolean without a solid body, and names the body when the part has several", () => {
    const empty: Context = { ...context, names: null, bodies: [], hasSolid: false };
    expect(made("block", { boolean: "unite" }, {}, empty)).toEqual({ type: "block", params: { dx: 100, dy: 100, dz: 100, boolean: "none" } });
    const second = { name: "7", feature: 7, firstFace: 4, faceCount: 1, firstEdge: 3, edgeCount: 1, firstVertex: 3, vertexCount: 0 };
    const two: Context = { ...context, names: { ...context.names!, faces: [...context.names!.faces, "box:7:zmax"], bodies: [...context.bodies, second] }, bodies: [...context.bodies, second] };
    expect(made("shell", {}, { faces: [FACE(4)] }, two)).toEqual({ type: "shell", params: { faces: ["box:7:zmax"], body: "7", thickness: 2 } });
    expect(made("shell", {}, { faces: [FACE(1), FACE(4)] }, two)).toEqual({ error: "The objects selected belong to several bodies: select them on one body" });
    expect(made("trimBody", {}, { plane: [XY] }, two)).toEqual({ missing: "Select target body" });
    expect(made("trimBody", {}, { plane: [XY], body: [{ kind: "body", name: "7" }] }, two)).toEqual({ type: "trimBody", params: { body: "7", plane: { type: "datum", name: "XY" } } });
  });

  it("keeps a List of sets: Add New Set, select a set to edit it, remove a set", () => {
    const def = COMMANDS.chamfer!;
    let state = newState(def, context);
    // Add New Set waits for edges in the set edited.
    expect(def.action!(state, "addSet", context)).toBe(state);
    state = { ...state, values: { ...state.values, "distance.0": "1.5" }, picks: { "edges.0": [EDGE(1)] } };
    state = def.action!(state, "addSet", context);
    expect(state.values).toMatchObject({ sets: "2", set: "1", "distance.1": "1.5" });
    expect(state.step).toBe("edges.1");
    // Only the set edited shows its step, so only its edges are highlighted.
    const shown = (current: CommandState) => def.blocks(current, context).flatMap((block) => block.rows).filter((row) => row.row === "step").map((row) => (row as { id: string }).id);
    expect(shown(state)).toEqual(["edges.1"]);
    state = { ...state, values: { ...state.values, "distance.1": "3" }, picks: { ...state.picks, "edges.1": [EDGE(2)] } };
    const list = def.blocks(state, context).flatMap((block) => block.rows).find((row) => row.row === "list") as { items: { text: string; active: boolean }[] };
    expect(list.items.map((item) => [item.text, item.active])).toEqual([
      ["Set 1: Distance = 1.5  (1 edges)", false],
      ["Set 2: Distance = 3  (1 edges)", true],
    ]);
    state = def.action!(state, "set:0", context);
    expect(state.values.set).toBe("0");
    expect(shown(state)).toEqual(["edges.0"]);
    expect(describe(def, state, context)).toEqual({ type: "chamfer", params: { sets: [{ edges: ["edge(extrude:2:end|extrude:2:side:5)"], distance: 1.5 }, { edges: ["edge(extrude:2:side:5|extrude:2:start)"], distance: 3 }] } });
    expect(describe(def, { ...state, values: { ...state.values, "distance.1": "0" } }, context)).toEqual({ error: "Distance of set 2 must be greater than 0" });
    // Removing the first set moves the second up, with its edges and its value.
    state = def.action!(state, "removeSet:0", context);
    expect(state.values).toMatchObject({ sets: "1", set: "0", "distance.0": "3" });
    expect(state.values["distance.1"]).toBeUndefined();
    expect(state.picks["edges.0"]).toEqual([EDGE(2)]);
    expect(describe(def, state, context)).toEqual({ type: "chamfer", params: { edges: ["edge(extrude:2:side:5|extrude:2:start)"], distance: 3 } });
  });

  it("reopens a shell with its alternate thicknesses and a single-set draft as the first set", () => {
    const shellFeature = { id: 21, type: "shell", params: { faces: ["extrude:2:end"], thickness: 2, alternate: [{ faces: ["extrude:2:start"], thickness: 4 }, { faces: ["extrude:2:side:5"], thickness: 3 }] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as Feature;
    const shellState = loadState(COMMANDS.shell!, shellFeature, context);
    expect(shellState.values).toMatchObject({ sets: "2", "alternate.0": "4", "alternate.1": "3" });
    expect(shellState.picks["alternateFaces.1"]).toEqual([FACE(3)]);
    const draftFeature = { id: 22, type: "draft", params: { faces: ["extrude:2:side:5"], angle: 5, plane: { type: "datum", name: "XY" } }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as Feature;
    const draftState = loadState(COMMANDS.draft!, draftFeature, context);
    expect(draftState.values).toMatchObject({ sets: "1", "angle.0": "5" });
    expect(draftState.picks["faces.0"]).toEqual([FACE(3)]);
  });

  it("keeps by name a reference the part no longer has when a feature is reopened", () => {
    const feature = { id: 20, type: "chamfer", params: { edges: ["edge(gone|extrude:2:end)"], distance: 2 }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as Feature;
    const state = loadState(COMMANDS.chamfer!, feature, context);
    expect(state.picks["edges.0"]).toEqual([{ kind: "edge", id: 0, name: "edge(gone|extrude:2:end)" }]);
    expect(describe(COMMANDS.chamfer!, state, context)).toEqual({ type: "chamfer", params: { edges: ["edge(gone|extrude:2:end)"], distance: 2 } });
  });

  it("infers the type of a datum from what is selected", () => {
    expect(inferPlaneType([FACE(1)], context)).toBe("atDistance");
    expect(inferPlaneType([FACE(1), XY], context)).toBe("bisector");
    expect(inferPlaneType([EDGE(1), FACE(1)], context)).toBe("atAngle");
    expect(inferPlaneType([{ kind: "vertex", id: 1 }, { kind: "vertex", id: 2 }, { kind: "sketchPoint", sketch: 1, entity: 3 }], context)).toBe("threePoints");
    expect(inferPlaneType([{ kind: "vertex", id: 1 }], context)).toBeNull();
    expect(inferAxisType([XY, { kind: "datumFeature", id: 9 }], context)).toBe("intersection");
    expect(inferAxisType([{ kind: "vertex", id: 1 }, { kind: "vertex", id: 2 }], context)).toBe("twoPoints");
    expect(made("datumPlane", { distance: "12" }, { objects: [FACE(1)] })).toEqual({ type: "datumPlane", params: { type: "atDistance", plane: { type: "face", name: "extrude:2:end" }, distance: 12 } });
  });
});

suite("selection intent stored as rules", () => {
  const rule = (of: "face" | "edge" | "curve" | "point", name: string, more: Record<string, unknown>): Picked => ({ kind: "rule", of, rule: name, ...more }) as Picked;
  const STORED: [string, string, Record<string, string>, Record<string, Picked[]>, unknown][] = [
    ["blend on tangent edges and one edge", "edgeBlend", { "radius.0": "2" }, { "edges.0": [rule("edge", "tangentEdges", { seed: EDGE(1) }), EDGE(2)] }, { edges: [{ type: "rule", rule: "tangentEdges", seed: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" } }, "edge(extrude:2:side:5|extrude:2:start)"], radius: 2 }],
    ["chamfer on the edges of a face, of a vertex and of a body", "chamfer", {}, { "edges.0": [rule("edge", "faceEdges", { seed: FACE(1) }), rule("edge", "vertexEdges", { seed: { kind: "vertex", id: 2 } }), rule("edge", "bodyEdges", {})] }, { edges: [{ type: "rule", rule: "faceEdges", face: { type: "face", name: "extrude:2:end" } }, { type: "rule", rule: "vertexEdges", vertex: { type: "vertex", name: "vertex(b)" } }, { type: "rule", rule: "bodyEdges" }], distance: 2 }],
    ["chamfer on the edges of a feature", "chamfer", {}, { "edges.0": [rule("edge", "featureEdges", { feature: 2 })] }, { edges: [{ type: "rule", rule: "featureEdges", feature: 2 }], distance: 2 }],
    ["shell removing tangent faces", "shell", {}, { faces: [rule("face", "tangentFaces", { seed: FACE(1) })] }, { faces: [{ type: "rule", rule: "tangentFaces", seed: { type: "face", name: "extrude:2:end" } }], thickness: 2 }],
    ["draft on the faces of a feature", "draft", {}, { "faces.0": [rule("face", "featureFaces", { feature: 2 })], plane: [XY] }, { faces: [{ type: "rule", rule: "featureFaces", feature: 2 }], angle: 10, plane: { type: "datum", name: "XY" } }],
    ["offset of a region of faces and adjacent faces", "offsetFace", {}, { "faces.0": [rule("face", "regionFaces", { seed: FACE(3), boundary: [FACE(1)] }), rule("face", "adjacentFaces", { seed: FACE(2) }), rule("face", "bodyFaces", {})] }, { faces: [{ type: "rule", rule: "regionFaces", seed: { type: "face", name: "extrude:2:side:5" }, boundary: [{ type: "face", name: "extrude:2:end" }] }, { type: "rule", rule: "adjacentFaces", seed: { type: "face", name: "extrude:2:start" } }, { type: "rule", rule: "bodyFaces" }], distance: 1 }],
    ["hole on the points of a feature and one point of a sketch", "hole", {}, { points: [rule("point", "featurePoints", { feature: 9 }), { kind: "sketchPoint", sketch: 1, entity: 4 }] }, { points: [{ type: "rule", rule: "featurePoints", feature: 9 }, { type: "sketch", sketch: 1, entity: 4 }], form: "simple", diameter: 8, depthLimit: "throughBody", direction: "normalToFace" }],
    ["extrude of a chain of connected curves of a sketch", "extrude", {}, { section: [rule("curve", "connectedCurves", { seed: { kind: "curve", sketch: 1, entity: 4 } })] }, { sketch: 1, curves: [], section: [{ type: "rule", rule: "connectedCurves", seed: { type: "sketch", sketch: 1, entity: 4 } }], end: 25, boolean: "inferred" }],
    ["extrude of tangent curves from an edge of the body and of the edges of a face", "extrude", { boolean: "none" }, { section: [rule("curve", "tangentCurves", { seed: EDGE(1) }), rule("curve", "faceEdges", { seed: FACE(1) })] }, { section: [{ type: "rule", rule: "tangentCurves", seed: { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" } }, { type: "rule", rule: "faceEdges", face: { type: "face", name: "extrude:2:end" } }], end: 25, boolean: "none" }],
  ];
  it.each(STORED)("%s", (_, kind, values, picks, expected) => {
    const described = made(kind, values, picks);
    expect(described).toEqual({ type: COMMANDS[kind]!.type, params: expected });
    if ("type" in described) expect(reopened(described.type, described.params)).toEqual(described);
  });

  it("reopens a hole of a whole sketch as the rule All Points of Sketch", () => {
    const state = loadState(COMMANDS.hole!, { id: 20, type: "hole", params: { sketch: 1, diameter: 5 }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as Feature, context);
    expect(state.picks.points).toEqual([SKETCH_POINTS]);
  });

  it("shows what the engine resolved each rule to, matched by parameter, until the rule changes", () => {
    const picks: Record<string, Picked[]> = { "edges.0": [rule("edge", "tangentEdges", { seed: EDGE(1) })], "edges.1": [EDGE(2), rule("edge", "tangentEdges", { seed: EDGE(2) })] };
    attachResolutions(picks, [
      { param: "sets.1.edges", rule: "tangentEdges", count: 2, resolved: ["a", "b"] },
      { param: "sets.0.edges", rule: "tangentEdges", count: 3, resolved: ["c", "d", "e"] },
    ]);
    expect(picks["edges.0"]![0]).toMatchObject({ resolved: { count: 3, names: ["c", "d", "e"] } });
    expect(picks["edges.1"]![1]).toMatchObject({ resolved: { count: 2 } });
  });

  it("counts the holes of the free points of a sketch, the ends of curves left out", () => {
    const sketch = { ...context.features[0]!, params: { plane: { type: "datum", name: "XY" }, entities: [{ id: 1, type: "point" }, { id: 2, type: "point" }, { id: 3, type: "line", p1: 1, p2: 4 }, { id: 4, type: "point" }, { id: 5, type: "point", construction: true }, { id: 6, type: "point" }], constraints: [] } } as Feature;
    const where: Context = { ...context, features: [sketch] };
    const state = { ...newState(COMMANDS.hole!, where), picks: { points: [SKETCH_POINTS, { kind: "sketchPoint", sketch: 1, entity: 9 } as Picked] } };
    expect(holeCount(state, where)).toBe(3);
  });
});

suite("hole types, sheets from Extrude and Revolve, variable blends", () => {
  const POINTS: Picked[] = [{ kind: "rule", of: "point", rule: "sketchPoints", feature: 1 }];
  const ALL = [{ type: "rule", rule: "sketchPoints", sketch: 1 }];
  const MORE: [string, string, Record<string, string>, Record<string, Picked[]>, unknown][] = [
    ["screw clearance hole, close fit, counterbored", "hole", { type: "screwClearance", screwSize: "M8", fit: "close", screwForm: "counterbored" }, { points: POINTS }, { type: "screwClearance", size: "M8", fit: "close", form: "counterbored", points: ALL, depthLimit: "throughBody" }],
    ["screw clearance hole, countersunk for an ISO 10642 screw", "hole", { type: "screwClearance", screwSize: "M16", screwForm: "countersunk", screwType: "ISO 10642" }, { points: POINTS }, { type: "screwClearance", size: "M16", form: "countersunk", screwType: "ISO 10642", points: ALL, depthLimit: "throughBody" }],
    ["screw clearance hole, countersunk for an ISO 7721 head", "hole", { type: "screwClearance", screwSize: "M6", screwForm: "countersunk" }, { points: POINTS }, { type: "screwClearance", size: "M6", form: "countersunk", screwType: "ISO 7721", points: ALL, depthLimit: "throughBody" }],
    ["threaded hole of a fine size, custom depth, left hand", "hole", { type: "threaded", threadSize: "M10x1.25", threadDepthType: "custom", threadDepth: "15", handedness: "left", depthLimit: "value", depth: "20" }, { points: POINTS }, { type: "threaded", size: "M10x1.25", threadDepthType: "custom", threadDepth: 15, handedness: "left", points: ALL, depthLimit: "value", depth: 20, depthTo: "cylinderBottom", tipAngle: 118 }],
    ["threaded hole of a thread entered by hand, its sizes kept", "hole", { type: "threaded", threadSize: "entered", enteredThread: JSON.stringify({ callout: "1/8-NPS", majorDiameter: 10.287, pitch: 0.9398, tapDrill: 8.8392 }) }, { points: POINTS }, { type: "threaded", callout: "1/8-NPS", majorDiameter: 10.287, pitch: 0.9398, tapDrill: 8.8392, points: ALL, depthLimit: "throughBody" }],
    ["simple hole chamfered at both ends", "hole", { startChamfer: "true", endChamfer: "true", endChamferAngle: "30" }, { points: POINTS }, { points: ALL, form: "simple", diameter: 8, depthLimit: "throughBody", startChamfer: { offset: 0.6, angle: 45 }, endChamfer: { offset: 0.6, angle: 30 } }],
    ["blind threaded hole chamfered at its start, by diameter", "hole", { type: "threaded", threadSize: "M6", startChamfer: "true", startChamferDiameter: "6", endChamfer: "true", depthLimit: "value", depth: "12" }, { points: POINTS }, { type: "threaded", size: "M6", points: ALL, depthLimit: "value", depth: 12, depthTo: "cylinderBottom", tipAngle: 118, startChamfer: { diameter: 6, angle: 45 } }],
    ["extrude with Body Type Sheet", "extrude", { bodyType: "sheet", boolean: "unite" }, { section: [SKETCH] }, { sketch: 1, end: 25, bodyType: "sheet", boolean: "none" }],
    ["revolve with Body Type Sheet", "revolve", { bodyType: "sheet", end: "90" }, { section: [SKETCH], axis: [Z] }, { sketch: 1, axis: { type: "datum", name: "Z" }, end: 90, bodyType: "sheet", boolean: "none" }],
    ["datum csys dynamic, stored as an offset from the absolute system", "datumCsys", { type: "dynamic", reference: "selected", x: "5", z: "-2", ry: "30" }, {}, { type: "offset", translation: [5, 0, -2], rotation: [0, 30, 0] }],
    ["edge blend with two points of variable radius", "edgeBlend", { "radius.0": "2", "vpercent.0.0": "0", "vradius.0.0": "1", "vpercent.0.1": "100", "vradius.0.1": "4" }, { "edges.0": [EDGE(1)], "points.0": [{ kind: "edgePoint", id: 1, percent: 0 }, { kind: "edgePoint", id: 1, percent: 100 }] }, { edges: ["edge(extrude:2:end|extrude:2:side:5)"], radius: 2, points: [{ edge: "edge(extrude:2:end|extrude:2:side:5)", percent: 0, radius: 1 }, { edge: "edge(extrude:2:end|extrude:2:side:5)", percent: 100, radius: 4 }] }],
  ];
  it.each(MORE)("%s", (_, kind, values, picks, expected) => {
    const described = made(kind, values, picks);
    expect(described).toEqual({ type: COMMANDS[kind]!.type, params: expected });
    if ("type" in described) expect(reopened(described.type, described.params)).toEqual(described);
  });

  it("refuses a countersunk clearance hole the table holds no countersink for", () => {
    expect(made("hole", { type: "screwClearance", screwSize: "M12", screwForm: "countersunk" }, { points: POINTS })).toEqual({ error: "The table holds countersinks up to M10 only: M12 needs a General Hole" });
  });

  it("refuses an ISO 10642 countersink of a size the standard has no screw of", () => {
    expect(made("hole", { type: "screwClearance", screwSize: "M14", screwForm: "countersunk", screwType: "ISO 10642" }, { points: POINTS })).toEqual({ error: "ISO 10642 has no M14 screw" });
  });

  it("offers a start chamfer to a hole opening on its bore or counterbore, an end chamfer through the body only", () => {
    const hole = COMMANDS.hole!;
    const labels = (values: Record<string, string>) => {
      const base = newState(hole, context);
      const chamfer = hole.blocks({ ...base, values: { ...base.values, ...values } }, context).find((block) => block.title === "Chamfer");
      return chamfer?.rows.map((row) => (row as { label?: string }).label) ?? [];
    };
    expect(labels({})).toEqual(["Start Chamfer", "End Chamfer"]);
    expect(labels({ form: "countersunk" })).toEqual(["End Chamfer"]);
    expect(labels({ form: "tapered" })).toEqual([]);
    expect(labels({ depthLimit: "value" })).toEqual(["Start Chamfer"]);
    expect(labels({ type: "threaded", startChamfer: "true" })).toEqual(["Start Chamfer", "Diameter", "Angle", "End Chamfer"]);
    const base = newState(hole, context);
    expect(hole.changed!({ ...base, values: { ...base.values, threadSize: "M10x1.25" } }, "threadSize", context).values.startChamferDiameter).toBe("10");
  });

  it("offers a countersunk clearance hole only the sizes its screw type has, and moves the size to the nearest one", () => {
    const sizes = (form: string, screwType: string) => clearanceSizes(form, screwType).map(([size]) => size);
    expect(sizes("countersunk", "ISO 7721")).toEqual(["M1.6", "M2", "M2.5", "M3", "M4", "M5", "M6", "M8", "M10"]);
    expect(sizes("countersunk", "ISO 10642")).toEqual(["M3", "M4", "M5", "M6", "M8", "M10", "M12", "M16", "M20"]);
    expect(sizes("simple", "ISO 10642")).toContain("M14");
    const hole = COMMANDS.hole!;
    const at = (screwSize: string, screwType: string, id: string) => {
      const base = newState(hole, context);
      return hole.changed!({ ...base, values: { ...base.values, type: "screwClearance", screwForm: "countersunk", screwSize, screwType } }, id, context).values.screwSize;
    };
    expect(at("M2", "ISO 10642", "screwType")).toBe("M3");
    expect(at("M14", "ISO 10642", "screwType")).toBe("M12");
    expect(at("M24", "ISO 10642", "screwType")).toBe("M20");
    expect(at("M12", "ISO 7721", "screwType")).toBe("M10");
    expect(at("M6", "ISO 10642", "screwType")).toBe("M6");
  });

  it("finds where a profile is open, coincident ends joined, and makes a sheet of it", () => {
    const entities = [
      { id: 1, type: "point" as const, x: 0, y: 0 },
      { id: 2, type: "point" as const, x: 10, y: 0 },
      { id: 3, type: "point" as const, x: 10, y: 0 },
      { id: 4, type: "point" as const, x: 10, y: 10 },
      { id: 5, type: "line" as const, p1: 1, p2: 2 },
      { id: 6, type: "line" as const, p1: 3, p2: 4 },
    ];
    const sketch = { ...context.features[0]!, params: { plane: { type: "datum", name: "XY" }, entities, constraints: [{ id: 7, type: "coincident", refs: [2, 3] }] } } as Feature;
    const where: Context = { ...context, features: [sketch] };
    const state = { ...newState(COMMANDS.extrude!, where), picks: { section: [SKETCH] } };
    expect(sectionOpenEnds(state, where)).toEqual({ sketch: 1, ends: [1, 4] });
    expect(describe(COMMANDS.extrude!, { ...state, values: { ...state.values, boolean: "unite" } }, where)).toEqual({ type: "extrude", params: { sketch: 1, end: 25, boolean: "none" } });
    expect(openEnds(entities, [{ type: "coincident", refs: [2, 3] }, { type: "coincident", refs: [1, 4] }])).toEqual([]);
  });
});

suite("objects built in place", () => {
  const feature = (type: string, params: unknown): Feature => ({ id: 20, type, params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] }) as unknown as Feature;
  const AT_DISTANCE = { type: "embedded", kind: "datumPlane", params: { type: "atDistance", plane: { type: "datum", name: "XY" }, distance: 5 } };

  it("builds the plane of a Specify Plane row from the type chosen, as an embedded plane", () => {
    const def = COMMANDS.mirrorBody!;
    const fresh = newState(def, context);
    const base = seedConstructors(def, { ...fresh, values: { ...fresh.values, "plane.type": "atDistance" } }, context);
    expect(steps(def, base, context).map((row) => row.id)).toEqual(["body", "plane>plane"]);
    expect(base.values["plane>distance"]).toBe("0");
    expect(describe(def, base, context)).toEqual({ missing: "Select a planar object" });
    const state = { ...base, values: { ...base.values, "plane>distance": "5" }, picks: { "plane>plane": [XY] } };
    expect(describe(def, state, context)).toEqual({ type: "mirrorBody", params: { plane: AT_DISTANCE } });
  });

  it("reopens a feature on the plane it embeds, and builds the same plane again", () => {
    const def = COMMANDS.mirrorBody!;
    const state = loadState(def, feature("mirrorBody", { plane: AT_DISTANCE }), context);
    expect(state.values["plane.type"]).toBe("atDistance");
    expect(state.picks["plane>plane"]).toEqual([XY]);
    expect(describe(def, state, context)).toEqual({ type: "mirrorBody", params: { plane: AT_DISTANCE } });
  });

  it("nests: the reference plane of the embedded plane is itself built", () => {
    const def = COMMANDS.mirrorBody!;
    const nested = { type: "embedded", kind: "datumPlane", params: { type: "atDistance", plane: AT_DISTANCE, distance: 2 } };
    const state = loadState(def, feature("mirrorBody", { plane: nested }), context);
    expect(state.values["plane>plane.type"]).toBe("atDistance");
    expect(state.picks["plane>plane>plane"]).toEqual([XY]);
    expect(describe(def, state, context)).toEqual({ type: "mirrorBody", params: { plane: nested } });
  });

  it("leaves what a row builds to the dialog of that row, at any depth", () => {
    const def = COMMANDS.trimBody!;
    const fresh = newState(def, context);
    const typed = (values: Record<string, string>) => seedConstructors(def, { ...fresh, values: { ...fresh.values, toolOption: "newPlane", "plane.type": "pointAndDirection", ...values } }, context);
    const coordinates = typed({ "plane>point.type": "coordinates" });
    const ids = (state: CommandState, scope: string) => stepsAt(def, state, context, scope).map((row) => row.id);
    expect(ids(coordinates, "")).toEqual(["body"]);
    expect(ids(coordinates, "plane")).toEqual(["plane>direction"]);
    expect(ids(coordinates, "plane>point")).toEqual([]);
    const between = typed({ "plane>point.type": "between" });
    expect(ids(between, "plane")).toEqual(["plane>direction"]);
    expect(ids(between, "plane>point")).toEqual(["plane>point", "plane>point.2"]);
    expect(nextStep(def, between, context, "plane")).toBe("plane>direction");
    expect(nextStep(def, between, context, "plane>point")).toBe("plane>point");
    const rows = allRows(def, between, context);
    const row = (id: string) => rows.find((found) => "id" in found && found.id === id)!;
    expect(summarized(row("plane"), between)).toBe(true);
    expect(summarized(row("plane>point"), between)).toBe(true);
    expect(summarized(row("plane>direction"), between)).toBe(false);
    expect(rowDone(def, coordinates, context, "plane")).toBe(false);
    expect(rowDone(def, { ...coordinates, picks: { "plane>direction": [XY] } }, context, "plane")).toBe(true);
  });

  it("keeps a point given by one pick in the dialog it is in", () => {
    const def = COMMANDS.trimBody!;
    const fresh = newState(def, context);
    const state = seedConstructors(def, { ...fresh, values: { ...fresh.values, toolOption: "newPlane", "plane.type": "pointAndDirection", "plane>point.type": "endPoint" } }, context);
    expect(stepsAt(def, state, context, "plane").map((row) => row.id)).toEqual(["plane>point", "plane>direction"]);
  });

  it("builds the vector of a Specify Vector row as an embedded axis", () => {
    const def = COMMANDS.extrude!;
    const base = newState(def, context);
    const state: CommandState = { ...base, values: { ...base.values, "direction.type": "intersection" }, picks: { section: [SKETCH], "direction>plane": [XY], "direction>plane2": [{ kind: "datumPlane", name: "YZ" }] } };
    expect(steps(def, state, context).map((row) => row.id)).toContain("direction>plane2");
    const described = describe(def, state, context) as { params: { direction: unknown } };
    expect(described.params.direction).toEqual({ type: "embedded", kind: "datumAxis", params: { type: "intersection", plane: { type: "datum", name: "XY" }, plane2: { type: "datum", name: "YZ" } } });
    const again = loadState(def, feature("extrude", described.params), context);
    expect(again.values["direction.type"]).toBe("intersection");
    expect(describe(def, again, context)).toEqual(described);
  });

  it("takes a sketch, picked in the graphics window or the Part Navigator, for its plane", () => {
    expect(made("mirrorBody", {}, { plane: [SKETCH] })).toEqual({ type: "mirrorBody", params: { plane: { type: "datum", name: "XY" } } });
    expect(made("trimBody", { reverse: "true" }, { body: [BODY], plane: [SKETCH] })).toMatchObject({ params: { plane: { type: "datum", name: "XY", reverse: true } } });
  });

  it("sends a point no plain reference can say as an embedded point", () => {
    const def = COMMANDS.cylinder!;
    const base = newState(def, context);
    const id = (allRows(def, base, context).find((row) => row.row === "point") as { id: string }).id;
    const state: CommandState = { ...base, values: { ...base.values, [`${id}.type`]: "between" }, picks: { [id]: [{ kind: "vertex", id: 1 }], [`${id}.2`]: [{ kind: "vertex", id: 2 }] } };
    const described = describe(def, state, context) as { params: Record<string, unknown> };
    expect(JSON.stringify(described.params)).toContain('{"type":"embedded","kind":"point","params":{"type":"between"');
  });
});

suite("stepsForAction", () => {
  it("offers a sketch made by Sketch Section to the section of Extrude first", () => {
    const state = newState(COMMANDS.extrude!, context);
    const ordered = stepsForAction(COMMANDS.extrude!, state, context, "sketchSection");
    expect(ordered[0]!.id).toBe("section");
    expect(ordered.map((row) => row.id).sort()).toEqual(steps(COMMANDS.extrude!, state, context).map((row) => row.id).sort());
  });

  it("offers it to the points of Hole first, whatever steps come before them", () => {
    const state = newState(COMMANDS.hole!, context);
    expect(stepsForAction(COMMANDS.hole!, state, context, "sketchSection")[0]!.id).toBe("points");
  });

  it("keeps the order of the dialog within and outside the block of the action", () => {
    const step = (id: string) => ({ row: "step" as const, id, label: id, cue: "", accepts: ["face" as const] });
    const def = { ...COMMANDS.extrude!, blocks: () => [{ title: "A", rows: [step("a"), step("b")] }, { title: "B", rows: [step("c"), { row: "action" as const, id: "go", label: "Go" }, step("d")] }] };
    const state = newState(def, context);
    expect(stepsForAction(def, state, context, "go").map((row) => row.id)).toEqual(["c", "d", "a", "b"]);
    expect(stepsForAction(def, state, context, "absent").map((row) => row.id)).toEqual(["a", "b", "c", "d"]);
  });
});

suite("nestedPlace", () => {
  const history = [{ id: 1 }, { id: 2 }, { id: 5 }];
  it("puts the sketch of a dialog editing a feature just before that feature", () => {
    expect(nestedPlace(history, 5)).toEqual({ after: 2 });
    expect(nestedPlace(history, 2)).toEqual({ after: 1 });
  });

  it("appends it when the dialog makes a new feature, or edits the first or an unknown one", () => {
    expect(nestedPlace(history, undefined)).toEqual({});
    expect(nestedPlace(history, 1)).toEqual({});
    expect(nestedPlace(history, 9)).toEqual({});
  });
});

suite("steps that take points", () => {
  const holePoints = () => steps(COMMANDS.hole!, newState(COMMANDS.hole!, context), context).find((row) => row.id === "points")!;

  it("are the plain steps of points only, not those of other objects", () => {
    expect(takesPoints(holePoints())).toBe(true);
    expect(takesPoints(step("point", "Select Point", "Select a vertex of another component", ["vertex", "csysFeature"]))).toBe(false);
    expect(steps(COMMANDS.extrude!, newState(COMMANDS.extrude!, context), context).some(takesPoints)).toBe(false);
    const plane = newState(COMMANDS.datumPlane!, context);
    expect(steps(COMMANDS.datumPlane!, { ...plane, values: { ...plane.values, type: "threePoints" } }, context).filter(takesPoints).map((row) => row.id)).toEqual(["points"]);
  });

  it("send a snapped middle of an edge and a snapped place as point references", () => {
    expect(made("hole", {}, { points: [{ kind: "edge", id: 1, at: "middle" }, { kind: "location", at: [1, 2, 3] }] })).toMatchObject({ params: { points: [{ type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)", at: "middle" }, [1, 2, 3]] } });
  });

  it("send a hole point clicked on a face with that face, kept when the hole is edited again", () => {
    const described = made("hole", {}, { points: [{ kind: "location", at: [80, 15, 20], face: { kind: "face", id: 1 } }] });
    expect(described).toMatchObject({ params: { points: [{ type: "point", at: [80, 15, 20], face: { type: "face", name: "extrude:2:end" } }] } });
    if ("type" in described) expect(reopened(described.type, described.params)).toEqual(described);
  });

  it("refuse Through All with Boolean None", () => {
    expect(made("extrude", { endType: "throughAll", boolean: "none" }, { section: [SKETCH] })).toEqual({ error: "Through All goes through a body: choose a Boolean other than None" });
  });

  it("build a point in place in their Point dialog, held as an embedded point and edited again", () => {
    const def = COMMANDS.hole!;
    const base = { ...newState(def, context), picks: { points: [SKETCH_POINTS] } };
    const open = openEmbedding(base, "points", null, context);
    expect(open.step).toBe("points.embed");
    expect(allRows(def, open, context).some((row) => row.row === "point" && row.id === "points.embed")).toBe(true);
    expect(closeEmbedding(def, open, "points", context)).toEqual({ refused: "Specify the point" });
    const given = { ...open, values: { ...open.values, "points.embed.type": "existing", "points.embed.offset": "rectangular", "points.embed.dx": "5" }, picks: { ...open.picks, "points.embed": [{ kind: "vertex", id: 1 } as Picked] } };
    const closed = closeEmbedding(def, given, "points", context) as CommandState;
    expect(closed.step).toBe("points");
    expect(Object.keys(closed.values).filter((key) => key.startsWith("points.embed"))).toEqual([]);
    expect(allRows(def, closed, context).some((row) => "id" in row && row.id === "points.embed")).toBe(false);
    const embedded = { type: "embedded", kind: "point", params: { type: "existing", point: { type: "vertex", name: "vertex(a)" }, offset: [5, 0, 0] } };
    const described = describe(def, closed, context);
    expect(described).toMatchObject({ params: { points: [{ type: "rule", rule: "sketchPoints", sketch: 1 }, embedded] } });
    if (!("type" in described)) throw new Error("no hole");
    const reloaded = loadState(def, { id: 20, type: "hole", params: described.params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as Feature, context);
    expect(reloaded.picks.points?.[1]).toEqual({ kind: "embeddedPoint", params: embedded.params });
    const editing = openEmbedding(reloaded, "points", 1, context);
    expect(editing.values).toMatchObject({ "points.embedding": "1", "points.embed.dx": "5" });
    expect(editing.picks["points.embed"]).toEqual([{ kind: "vertex", id: 1 }]);
    const edited = closeEmbedding(def, { ...editing, values: { ...editing.values, "points.embed.dx": "7" } }, "points", context) as CommandState;
    expect(edited.picks.points).toHaveLength(2);
    expect(edited.picks.points?.[1]).toMatchObject({ params: { offset: [7, 0, 0] } });
    const onFace = closeEmbedding(def, { ...open, values: { ...open.values, "points.embed.type": "onFace" }, picks: { ...open.picks, "points.embed": [FACE(1)] } }, "points", context) as CommandState;
    expect(onFace.picks.points?.[1]).toEqual({ kind: "embeddedPoint", params: { type: "onFace", face: { type: "face", name: "extrude:2:end" }, u: 50, v: 50 } });
  });
});

suite("a part in inches", () => {
  const inches: Context = { ...context, units: "in", expressions: { dia: { value: 6.35, length: 1 }, width: { value: 40, length: 1 } } };

  it("compares lengths named by an expression in millimetres", () => {
    const hole = made("hole", { form: "counterbored", diameter: "dia", cboreDiameter: "0.5", cboreDepth: "0.2", depthLimit: "value", depth: "1" }, { points: [SKETCH_POINTS] }, inches);
    expect(hole).toMatchObject({ params: { diameter: "(dia)[in]", cboreDiameter: 12.7, cboreDepth: 5.08, depth: 25.4 } });
    expect(made("hole", { form: "counterbored", diameter: "dia", cboreDiameter: "0.2" }, { points: [SKETCH_POINTS] }, inches)).toEqual({ error: "C-Bore Diameter must be greater than Diameter" });
  });

  it("reads every Edge Blend set in inches and shows them again in inches", () => {
    const made2 = made("edgeBlend", { sets: "2", set: "1", "radius.0": "0.125", "radius.1": "0.25", "vpercent.1.0": "0", "vradius.1.0": "0.5" }, { "edges.0": [EDGE(1)], "edges.1": [EDGE(2)], "points.1": [{ kind: "edgePoint", id: 2, percent: 0 }] }, inches);
    expect(made2).toMatchObject({ params: { sets: [{ radius: 3.175 }, { radius: 6.35, points: [{ radius: 12.7 }] }] } });
    const feature = { id: 20, type: "edgeBlend", params: { sets: [{ edges: ["edge(extrude:2:end|extrude:2:side:5)"], radius: 3.175 }, { edges: ["edge(extrude:2:side:5|extrude:2:start)"], radius: 6.35, points: [{ edge: "edge(extrude:2:side:5|extrude:2:start)", percent: 0, radius: 12.7 }] }] }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as Feature;
    const state = loadState(COMMANDS.edgeBlend!, feature, inches);
    expect(state.values).toMatchObject({ "radius.0": "0.125", "radius.1": "0.25", "vradius.1.0": "0.5" });
    expect(describe(COMMANDS.edgeBlend!, state, inches)).toMatchObject({ params: { sets: [{ radius: 3.175 }, { radius: 6.35, points: [{ radius: 12.7 }] }] } });
  });

  it("opens a new dialog with its millimetre defaults in inches", () => {
    const block = newState(COMMANDS.block!, inches);
    const mm = newState(COMMANDS.block!, context);
    expect(mm.values.dx).toBe("100");
    expect(block.values.dx).toBe("4");
  });

  it("rounds factory lengths to the half inch from an inch, else to one digit", () => {
    expect([100, 60, 30, 25.4, 8, 5, 2, 0].map(roundInches)).toEqual([4, 2.5, 1, 1, 0.3, 0.2, 0.08, 0]);
  });
});

suite("orientation on a curve", () => {
  it("names what the plane or the axis really is: a plane takes the direction as its normal, an axis as its own direction", () => {
    expect(Object.fromEntries(ON_CURVE_PLANE_ORIENTATIONS)).toEqual({ tangent: "Normal to Path", normal: "Tangent to Path", binormal: "Bi-Normal to Path" });
    expect(Object.fromEntries(ON_CURVE_AXIS_ORIENTATIONS)).toEqual({ tangent: "Tangent to Path", normal: "Normal to Path", binormal: "Bi-Normal to Path" });
  });
});
