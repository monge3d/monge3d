// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature, Frame } from "../engine/types";
import { CURVES, SWEEPS } from "./curves";
import { COMMANDS, commandFor } from "./features";
import { describe, loadState, newState, pointSteps, steps, unresolvedPoints, type CommandState, type Context, type Picked, type Row } from "./model";
import { WCS_COMMANDS } from "./wcs";

const feature = (id: number, type: string, params: unknown = {}): Feature => ({ id, type, params, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] }) as unknown as Feature;
const body = { feature: 2, firstFace: 1, faceCount: 3, firstEdge: 1, edgeCount: 2, firstVertex: 1, vertexCount: 2 };
const context: Context = {
  features: [feature(1, "sketch", { plane: { type: "datum", name: "XY" }, entities: [], constraints: [] }), feature(9, "datumPlane", { type: "xcyc" }), feature(12, "datumCsys"), feature(30, "point"), feature(31, "line"), feature(32, "arc"), feature(33, "rectangle")],
  names: { faces: ["extrude:2:end", "extrude:2:start", "extrude:2:side:5"], edges: ["edge(extrude:2:end|extrude:2:side:5)", "edge(extrude:2:side:5|extrude:2:start)"], vertices: ["vertex(a)", "vertex(b)"], bodies: [{ name: "2", ...body }] },
  bodies: [{ name: "2", ...body }],
  expressions: { width: 40 },
  pointExpressions: ["corner", "spot"],
  vectorExpressions: ["upward"],
  hasSolid: true,
};
const MOVED: Frame = { origin: [10, 0, 0], x: [0, 1, 0], y: [-1, 0, 0], normal: [0, 0, 1] };
const moved: Context = { ...context, wcs: MOVED };

const SKETCH: Picked = { kind: "sketch", id: 1 };
const FACE = (id: number): Picked => ({ kind: "face", id });
const EDGE = (id: number): Picked => ({ kind: "edge", id });
const VERTEX = (id: number): Picked => ({ kind: "vertex", id });
const XY: Picked = { kind: "datumPlane", name: "XY" };
const POINT: Picked = { kind: "pointFeature", id: 30 };
const LINE: Picked = { kind: "wireEdge", curve: 31, name: "line" };
const ARC: Picked = { kind: "wireEdge", curve: 32, name: "arc" };
const RECTANGLE: Picked = { kind: "wireCurve", id: 33 };
const AT = (x: number, y: number, z: number): Picked => ({ kind: "location", at: [x, y, z] });
const lineRef = { type: "edge", curve: 31, name: "line" };
const arcRef = { type: "edge", curve: 32, name: "arc" };
const edge1 = { type: "edge", name: "edge(extrude:2:end|extrude:2:side:5)" };
const face = (name: string) => ({ type: "face", name });
const typed = (id: string, x: string, y = "0", z = "0") => ({ [`${id}.type`]: "coordinates", [`${id}.x`]: x, [`${id}.y`]: y, [`${id}.z`]: z });

function made(kind: string, values: Record<string, string>, picks: Record<string, Picked[]>, where: Context = context) {
  const base = newState(COMMANDS[kind]!, where);
  const state: CommandState = { ...base, values: { ...base.values, ...values }, picks };
  return describe(COMMANDS[kind]!, state, where);
}

function reopened(type: string, params: unknown, where: Context = context) {
  const edited = feature(20, type, params);
  const def = commandFor(edited)!;
  return describe(def, loadState(def, edited, where), where);
}

/** The command, the state of its dialog, the feature type and the parameters expected: they must also survive closing and reopening. */
const CASES: [string, string, Record<string, string>, Record<string, Picked[]>, string, unknown][] = [
  ["point by coordinates", "point", typed("point", "1", "2", "width"), {}, "point", { type: "coordinates", at: [1, 2, "width"] }],
  ["point where the cursor was clicked", "point", { "point.type": "cursor" }, { point: [AT(4, 5, 0)] }, "point", { type: "coordinates", at: [4, 5, 0] }],
  ["point on an existing point", "point", { "point.type": "existing" }, { point: [VERTEX(2)] }, "point", { type: "existing", point: { type: "vertex", name: "vertex(b)" } }],
  ["point at the end of a curve, offset", "point", { "point.type": "endPoint", "point.offset": "rectangular", "point.dz": "5", "point.reference": "absolute" }, { point: [{ ...LINE, at: "end" }] }, "point", { type: "existing", point: { ...lineRef, at: "end" }, offset: [0, 0, 5] }],
  ["point at the end of a curve, cylindrical offset", "point", { "point.type": "endPoint", "point.offset": "cylindrical", "point.offsetRadius": "10", "point.offsetAngle": "60", "point.dz": "3", "point.reference": "absolute" }, { point: [{ ...LINE, at: "end" }] }, "point", { type: "existing", point: { ...lineRef, at: "end" }, offset: [10, 60, 3], offsetType: "cylindrical" }],
  ["point on an existing point, spherical offset", "point", { "point.type": "existing", "point.offset": "spherical", "point.offsetRadius": "width", "point.offsetAngle": "90", "point.offsetAngle2": "30", "point.reference": "absolute" }, { point: [VERTEX(2)] }, "point", { type: "existing", point: { type: "vertex", name: "vertex(b)" }, offset: ["width", 90, 30], offsetType: "spherical" }],
  ["point on an existing point, offset along a vector", "point", { "point.type": "existing", "point.offset": "alongVector", "point.offsetDistance": "width", "point.offsetVector.reverse": "true" }, { point: [VERTEX(2)], "point.offsetVector": [EDGE(2)] }, "point", { type: "existing", point: { type: "vertex", name: "vertex(b)" }, offsetType: "alongVector", offsetVector: { type: "edge", name: "edge(extrude:2:side:5|extrude:2:start)", reverse: true }, distance: "width" }],
  ["point at the end of a curve, offset along a curve by a percentage", "point", { "point.type": "endPoint", "point.offset": "alongCurve", "point.offsetMeasure": "percent", "point.offsetDistance": "-25" }, { point: [{ ...LINE, at: "end" }], "point.offsetCurve": [LINE] }, "point", { type: "existing", point: { ...lineRef, at: "end" }, offsetType: "alongCurve", offsetCurve: lineRef, percent: -25 }],
  ["point at the pole of a spline nearest to the pick", "point", { "point.type": "splinePole" }, { point: [{ ...LINE, near: [1, 2, 3] }] }, "point", { type: "splinePole", curve: lineRef, near: [1, 2, 3] }],
  ["point at a defining point of a spline edge", "point", { "point.type": "splineDefiningPoint" }, { point: [{ kind: "edge", id: 1, near: [4, 0, 2] }] }, "point", { type: "splineDefiningPoint", curve: edge1, near: [4, 0, 2] }],
  ["point at the middle of an edge", "point", { "point.type": "controlPoint" }, { point: [{ kind: "edge", id: 1, at: "middle" }] }, "point", { type: "existing", point: { ...edge1, at: "middle" } }],
  ["point at the centre of an arc", "point", { "point.type": "centre" }, { point: [ARC] }, "point", { type: "existing", point: { ...arcRef, at: "centre" } }],
  ["point at the centre of a sphere", "point", { "point.type": "centre" }, { point: [FACE(3)] }, "point", { type: "centre", object: face("extrude:2:side:5") }],
  ["point at an angle on an arc", "point", { "point.type": "angleOnArc", "point.angle": "30" }, { point: [ARC] }, "point", { type: "angleOnArc", curve: arcRef, angle: 30 }],
  ["point at a quadrant", "point", { "point.type": "quadrant", "point.quadrant": "2" }, { point: [EDGE(2)] }, "point", { type: "quadrant", curve: { type: "edge", name: "edge(extrude:2:side:5|extrude:2:start)" }, quadrant: 2 }],
  ["point on a curve, from its end", "point", { "point.type": "onCurve", "point.location": "arcLength", "point.locationValue": "12", "point.fromEnd": "true" }, { point: [LINE] }, "point", { type: "onCurve", curve: lineRef, location: { type: "arcLength", value: 12 }, fromEnd: true }],
  ["point on a face", "point", { "point.type": "onFace", "point.u": "25" }, { point: [FACE(1)] }, "point", { type: "onFace", face: face("extrude:2:end"), u: 25, v: 50 }],
  ["point between two points", "point", { "point.type": "between", "point.percent": "25" }, { point: [VERTEX(1)], "point.2": [POINT] }, "point", { type: "between", point: { type: "vertex", name: "vertex(a)" }, point2: { type: "feature", id: 30 }, percent: 25 }],
  ["point where a curve meets a plane", "point", { "point.type": "intersection" }, { point: [XY], "point.2": [LINE] }, "point", { type: "intersection", object: { type: "datum", name: "XY" }, object2: lineRef }],
  ["line between two points", "line", typed("start", "0"), { end: [VERTEX(2)] }, "line", { type: "twoPoints", points: [[0, 0, 0], { type: "vertex", name: "vertex(b)" }] }],
  ["point By Expression", "point", { "point.type": "expression", "point.expression": "spot" }, {}, "point", { type: "expression", expression: "spot" }],
  ["point By Expression, the first point expression when none is chosen", "point", { "point.type": "expression" }, {}, "point", { type: "expression", expression: "corner" }],
  ["line along a vector By Expression with a length", "line", { endOption: "vector", "direction.type": "expression", "direction.expression": "upward", endValue: "30", ...typed("start", "5") }, {}, "line", { type: "pointAndDirection", point: [5, 0, 0], direction: { type: "expression", expression: "upward" }, end: 30 }],
  ["line along ZC with a length", "line", { endOption: "vector", "direction.type": "zc", endValue: "30", ...typed("start", "5") }, {}, "line", { type: "pointAndDirection", point: [5, 0, 0], direction: { type: "datum", name: "Z" }, end: 30 }],
  ["line tangent to an arc, with a start limit", "line", { endOption: "tangent", alternate: "true", startLimit: "value", startValue: "2" }, { start: [POINT], curve: [ARC] }, "line", { type: "tangent", point: { type: "feature", id: 30 }, curve: arcRef, alternate: true, start: 2 }],
  ["line at an angle to another", "line", { endOption: "atAngle", angle: "30", endValue: "20" }, { start: [{ kind: "wireVertex", curve: 31, name: "start(line)" }], reference: [LINE], plane: [XY] }, "line", { type: "atAngle", point: { type: "vertex", curve: 31, name: "start(line)" }, reference: lineRef, angle: 30, plane: { type: "datum", name: "XY" }, end: 20 }],
  ["line normal to a face", "line", { endOption: "normal", endValue: "15" }, { start: [AT(1, 2, 3)], face: [FACE(1)] }, "line", { type: "normalToFace", point: [1, 2, 3], face: face("extrude:2:end"), end: 15 }],
  ["arc through three points", "arc", {}, { start: [VERTEX(1)], end: [VERTEX(2)], mid: [POINT] }, "arc", { type: "threePoints", startPoint: { type: "vertex", name: "vertex(a)" }, midPoint: { type: "feature", id: 30 }, endPoint: { type: "vertex", name: "vertex(b)" } }],
  ["arc from its centre, the other part of the circle", "arc", { type: "centre", complement: "true" }, { center: [POINT], start: [VERTEX(1)], end: [VERTEX(2)] }, "arc", { type: "centre", center: { type: "feature", id: 30 }, startPoint: { type: "vertex", name: "vertex(a)" }, endPoint: { type: "vertex", name: "vertex(b)" }, complement: true }],
  ["circle by centre and radius on a plane", "arc", { type: "centreRadius", full: "true", radius: "width/4", ...typed("center", "10", "20") }, { plane: [FACE(1)] }, "arc", { type: "centreRadius", center: [10, 20, 0], radius: "width/4", plane: face("extrude:2:end"), full: true }],
  ["arc by centre, radius and angles", "arc", { type: "centreRadius", radius: "8", startAngle: "10", endAngle: "100" }, {}, "arc", { type: "centreRadius", radius: 8, startAngle: 10, endAngle: 100 }],
  ["rectangle by two corners", "rectangle", { ...typed("point", "0"), ...typed("point2", "40", "20") }, {}, "rectangle", { type: "twoPoints", point: [0, 0, 0], point2: [40, 20, 0] }],
  ["rectangle by origin and size, turned, on a plane", "rectangle", { type: "originAndSize", width: "30", height: "10", angle: "15" }, { origin: [VERTEX(1)], plane: [XY] }, "rectangle", { type: "originAndSize", origin: { type: "vertex", name: "vertex(a)" }, width: 30, height: 10, angle: 15, plane: { type: "datum", name: "XY" } }],
  ["polygon by inscribed radius", "polygon", { sides: "5", radius: "12" }, {}, "polygon", { sides: 5, sizeType: "inscribedRadius", radius: 12 }],
  ["polygon by side length at a point", "polygon", { sizeType: "sideLength", sideLength: "9", angle: "30" }, { center: [POINT] }, "polygon", { center: { type: "feature", id: 30 }, sides: 6, sizeType: "sideLength", sideLength: 9, angle: 30 }],
  ["helix along ZC by turns", "helix", {}, {}, "helix", { axis: { type: "datum", name: "Z" }, diameter: 20, pitch: 5, turns: 5 }],
  ["left-hand helix along a line by height", "helix", { "axis.type": "inferred", sizeType: "radius", size: "6", method: "limits", height: "18", startAngle: "45", handedness: "left" }, { axis: [LINE], point: [POINT] }, "helix", { axis: lineRef, point: { type: "feature", id: 30 }, radius: 6, pitch: 5, height: 18, startAngle: 45, handedness: "left" }],
  ["spline through picked and clicked points, closed", "spline", { closed: "true" }, { points: [AT(0, 0, 0), VERTEX(1), POINT, { kind: "wireVertex", curve: 31, name: "end(line)" }] }, "spline", { points: [[0, 0, 0], { type: "vertex", name: "vertex(a)" }, { type: "feature", id: 30 }, { type: "vertex", curve: 31, name: "end(line)" }], closed: true }],
  ["curves projected onto a face along its normal", "projectCurve", {}, { curves: [RECTANGLE], onto: [FACE(1)] }, "projectCurve", { curves: { type: "curve", id: 33 }, onto: face("extrude:2:end") }],
  ["curves projected along a vector", "projectCurve", { direction: "vector", "vector.type": "-zc" }, { curves: [LINE, ARC, { kind: "curve", sketch: 1, entity: 4 }], onto: [XY] }, "projectCurve", { curves: [lineRef, arcRef, { type: "sketch", sketch: 1, entity: 4 }], onto: { type: "datum", name: "XY" }, direction: { type: "datum", name: "Z", reverse: true } }],
  ["intersection of a face and a plane", "intersectionCurve", {}, { set1Object: [FACE(3)], set2Object: [{ kind: "datumFeature", id: 9 }] }, "intersectionCurve", { object: face("extrude:2:side:5"), object2: { type: "feature", id: 9 } }],
  ["intersection of a body and a plane", "intersectionCurve", { set1: "body" }, { set1Object: [{ kind: "body", name: "2" }], set2Object: [XY] }, "intersectionCurve", { object: { type: "body", name: "2" }, object2: { type: "datum", name: "XY" } }],
  ["offset of a curve, reversed", "offsetCurve", { distance: "3", reverse: "true" }, { curve: [RECTANGLE] }, "offsetCurve", { curve: { type: "curve", id: 33 }, distance: 3, reverse: true }],
  ["offset of a line in a plane", "offsetCurve", {}, { curve: [LINE], plane: [XY] }, "offsetCurve", { curve: lineRef, distance: 5, plane: { type: "datum", name: "XY" } }],
  ["composite of curves, edges and a sketch", "compositeCurve", {}, { curves: [LINE, EDGE(1), SKETCH] }, "compositeCurve", { curves: [lineRef, edge1, { type: "sketch", sketch: 1 }] }],
  ["bridge between two curves, tangent", "bridgeCurve", {}, { curve1: [LINE], curve2: [ARC] }, "bridgeCurve", { curve1: lineRef, percent1: 100, curve2: arcRef, percent2: 0 }],
  ["bridge of curvature from the middle of a curve, reversed at its end", "bridgeCurve", { continuity1: "G2", continuity2: "G0", value1: "50", position2: "arcLength", value2: "4", magnitude1: "1.5", reverse2: "true" }, { curve1: [LINE], curve2: [ARC] }, "bridgeCurve", { curve1: lineRef, continuity1: "G2", percent1: 50, magnitude1: 1.5, curve2: arcRef, continuity2: "G0", arcLength2: 4, reverse2: true }],
  ["sweep of a sketch along a guide with two offsets", "sweepAlongGuide", { offset2: "2" }, { section: [SKETCH], guide: [LINE] }, "sweepAlongGuide", { sketch: 1, guide: lineRef, offset: { type: "twoSided", end: 2 }, boolean: "none" }],
  ["sweep of a curve in space along a guide", "sweepAlongGuide", {}, { section: [RECTANGLE], guide: [LINE] }, "sweepAlongGuide", { section: [{ type: "curve", id: 33 }], guide: lineRef, boolean: "none" }],
  ["sweep of a sketch along curves, united", "sweepAlongGuide", { boolean: "unite" }, { section: [SKETCH], guide: [LINE, ARC], target: [{ kind: "body", name: "2" }] }, "sweepAlongGuide", { sketch: 1, guide: [lineRef, arcRef], boolean: "unite", target: "2" }],
  ["tube along a path", "tube", { outerDiameter: "8", innerDiameter: "6" }, { path: [{ kind: "wireCurve", id: 31 }] }, "tube", { path: { type: "curve", id: 31 }, outerDiameter: 8, innerDiameter: 6, boolean: "none" }],
  ["extrude of curves in space along two points", "extrude", { "direction.type": "twoPoints", boolean: "none" }, { section: [RECTANGLE], direction: [VERTEX(1), POINT] }, "extrude", { section: [{ type: "curve", id: 33 }], end: 25, direction: { type: "twoPoints", points: [{ type: "vertex", name: "vertex(a)" }, { type: "feature", id: 30 }] }, boolean: "none" }],
  ["revolve of edges of a curve about a line", "revolve", { end: "90", boolean: "none" }, { section: [{ kind: "wireEdge", curve: 33, name: "side:1" }, { kind: "wireEdge", curve: 33, name: "side:2" }], axis: [LINE] }, "revolve", { section: [{ type: "edge", curve: 33, name: "side:1" }, { type: "edge", curve: 33, name: "side:2" }], axis: lineRef, end: 90, boolean: "none" }],
  ["datum plane through two points", "datumPlane", { type: "threePoints", pointsSubtype: "twoPoints" }, { points: [VERTEX(1), POINT] }, "datumPlane", { type: "twoPoints", points: [{ type: "vertex", name: "vertex(a)" }, { type: "feature", id: 30 }] }],
  ["datum plane through a point and a line", "datumPlane", { type: "threePoints", pointsSubtype: "pointAndCurve" }, { point: [POINT], curve: [LINE] }, "datumPlane", { type: "pointAndCurve", point: { type: "feature", id: 30 }, curve: lineRef }],
  ["datum plane through a point, parallel to a plane", "datumPlane", { type: "threePoints", pointsSubtype: "pointAndPlane", reverse: "true" }, { point: [VERTEX(2)], plane: [FACE(1)] }, "datumPlane", { type: "pointAndPlane", point: { type: "vertex", name: "vertex(b)" }, plane: face("extrude:2:end"), reverse: true }],
  ["datum plane by its equation", "datumPlane", { type: "byCoefficients", a: "1", b: "1", c: "0", d: "10" }, {}, "datumPlane", { type: "byCoefficients", direction: [1, 1, 0], distance: 10 }],
  ["datum plane a third of the way between two planes", "datumPlane", { type: "bisector", percent: "100/3" }, { plane: [FACE(1)], plane2: [FACE(2)] }, "datumPlane", { type: "bisector", plane: face("extrude:2:end"), plane2: face("extrude:2:start"), percent: "100/3" }],
  ["datum plane tangent through a point, the other solution", "datumPlane", { type: "tangent", tangentSubtype: "throughPoint", alternate: "true" }, { face: [FACE(3)], point: [POINT] }, "datumPlane", { type: "tangent", face: face("extrude:2:side:5"), throughPoint: { type: "feature", id: 30 }, alternate: true }],
  ["datum plane tangent through a line", "datumPlane", { type: "tangent", tangentSubtype: "throughLine" }, { face: [FACE(3)], line: [LINE] }, "datumPlane", { type: "tangent", face: face("extrude:2:side:5"), throughLine: lineRef }],
  ["datum plane tangent on the side of a point", "datumPlane", { type: "tangent", tangentSubtype: "point" }, { face: [FACE(3)], point: [VERTEX(1)] }, "datumPlane", { type: "tangent", face: face("extrude:2:side:5"), point: { type: "vertex", name: "vertex(a)" } }],
  ["datum plane on a curve at a point, tangent to the path", "datumPlane", { type: "onCurve", location: "point", orientation: "normal" }, { curve: [ARC], at: [POINT] }, "datumPlane", { type: "onCurve", curve: arcRef, point: { type: "feature", id: 30 }, orientation: "normal" }],
  ["datum plane through a planar curve", "datumPlane", { type: "throughObject" }, { object: [RECTANGLE] }, "datumPlane", { type: "throughObject", object: { type: "curve", id: 33 } }],
  ["datum axis from a point, perpendicular to a line", "datumAxis", { type: "pointPerpendicular" }, { point: [POINT], line: [LINE] }, "datumAxis", { type: "pointPerpendicular", point: { type: "feature", id: 30 }, line: lineRef }],
  ["datum axis through a point, normal to a face", "datumAxis", { type: "normalToFace", reverse: "true" }, { point: [VERTEX(1)], face: [FACE(3)] }, "datumAxis", { type: "normalToFace", face: face("extrude:2:side:5"), point: { type: "vertex", name: "vertex(a)" }, reverse: true }],
  ["datum axis on a curve, along its binormal", "datumAxis", { type: "onCurve", locationValue: "30", orientation: "binormal" }, { curve: [ARC] }, "datumAxis", { type: "onCurve", curve: arcRef, location: { type: "percent", value: 30 }, orientation: "binormal" }],
  ["datum axis of a curve in space", "datumAxis", { type: "curveFaceAxis" }, { object: [ARC] }, "datumAxis", { type: "curveFaceAxis", object: arcRef }],
  ["datum csys by origin, X point and Y point", "datumCsys", { type: "originXPointYPoint" }, { origin: [VERTEX(1)], xPoint: [VERTEX(2)], yPoint: [POINT] }, "datumCsys", { type: "originXPointYPoint", origin: { type: "vertex", name: "vertex(a)" }, xPoint: { type: "vertex", name: "vertex(b)" }, yPoint: { type: "feature", id: 30 } }],
  ["datum csys by X axis, Y axis and origin", "datumCsys", { type: "xAxisYAxisOrigin", "yAxis.type": "yc" }, { xAxis: [LINE], origin: [POINT] }, "datumCsys", { type: "xAxisYAxisOrigin", xAxis: lineRef, yAxis: { type: "datum", name: "Y" }, origin: { type: "feature", id: 30 } }],
  ["datum csys by Z axis and X axis", "datumCsys", { type: "zAxisXAxisOrigin", "zAxis.type": "zc", "xAxis.reverse": "true" }, { xAxis: [EDGE(1)] }, "datumCsys", { type: "zAxisXAxisOrigin", zAxis: { type: "datum", name: "Z" }, xAxis: { ...edge1, reverse: true } }],
  ["datum csys by Z axis and Y axis", "datumCsys", { type: "zAxisYAxisOrigin" }, { zAxis: [FACE(1)], yAxis: [LINE] }, "datumCsys", { type: "zAxisYAxisOrigin", zAxis: face("extrude:2:end"), yAxis: lineRef }],
  ["datum csys by a plane, its X axis and a point", "datumCsys", { type: "planeXAxisPoint" }, { plane: [FACE(1)], xAxis: [LINE], point: [POINT] }, "datumCsys", { type: "planeXAxisPoint", plane: face("extrude:2:end"), xAxis: lineRef, point: { type: "feature", id: 30 } }],
  ["datum csys by a plane, its Y axis and a point", "datumCsys", { type: "planeYAxisPoint", "yAxis.type": "xc" }, { plane: [XY], point: [VERTEX(2)] }, "datumCsys", { type: "planeYAxisPoint", plane: { type: "datum", name: "XY" }, yAxis: { type: "datum", name: "X" }, point: { type: "vertex", name: "vertex(b)" } }],
  ["datum csys by three planes", "datumCsys", { type: "threePlanes" }, { plane: [FACE(1)], plane2: [FACE(3)], plane3: [{ kind: "datumPlane", name: "YZ" }] }, "datumCsys", { type: "threePlanes", planes: [face("extrude:2:end"), face("extrude:2:side:5"), { type: "datum", name: "YZ" }] }],
  ["datum csys of a plane of another system", "datumCsys", { type: "planeXAxisPoint" }, { plane: [{ kind: "datumFeature", id: 12, plane: "XZ" }], xAxis: [{ kind: "datumFeature", id: 12, axis: "X" }], point: [{ kind: "datumFeature", id: 12 }] }, "datumCsys", { type: "planeXAxisPoint", plane: { type: "feature", id: 12, plane: "XZ" }, xAxis: { type: "feature", id: 12, axis: "X" }, point: { type: "feature", id: 12 } }],
];

suite("points, curves in space, sweeps and the datums built on them", () => {
  it.each(CASES)("%s", (_, kind, values, picks, type, expected) => {
    const described = made(kind, values, picks);
    expect(described).toEqual({ type, params: expected });
    if ("type" in described) expect(reopened(described.type, described.params)).toEqual(described);
  });

  it("has a case for every command of points, curves and sweeps", () => {
    const covered = new Set(CASES.map(([, kind]) => kind));
    for (const def of [...CURVES, ...SWEEPS]) expect(covered.has(def.kind), def.kind).toBe(true);
  });

  it("reopens a circle and an extracted curve in the dialogs of Arc/Circle and Composite Curve", () => {
    expect(reopened("circle", { radius: 6 })).toEqual({ type: "arc", params: { type: "centreRadius", radius: 6, full: true } });
    expect(reopened("circle", { diameter: "width", center: [1, 2, 3] })).toEqual({ type: "arc", params: { type: "centreRadius", center: [1, 2, 3], radius: "(width)/2", full: true } });
    expect(reopened("extractCurve", { edges: ["edge(extrude:2:end|extrude:2:side:5)"] })).toEqual({ type: "compositeCurve", params: { curves: [edge1] } });
  });

  it("asks for what a curve still needs", () => {
    expect(made("line", {}, {})).toEqual({ missing: "Specify the start point" });
    expect(made("line", typed("start", "0"), {})).toEqual({ missing: "Specify the end point" });
    expect(made("spline", {}, { points: [AT(0, 0, 0)] })).toEqual({ missing: "A spline passes through 2 points or more" });
    expect(made("polygon", { sides: "2" }, {})).toEqual({ error: "A polygon has 3 sides or more" });
    expect(made("tube", { innerDiameter: "12" }, { path: [LINE] })).toEqual({ error: "The Inner Diameter must be less than the Outer Diameter" });
    expect(made("sweepAlongGuide", {}, { section: [{ kind: "region", sketch: 1, point: [0, 0] }], guide: [LINE] })).toEqual({ error: "This command sweeps whole curves: choose another Curve Rule than Region Boundary Curves" });
    expect(made("extrude", { offset: "singleSided" }, { section: [RECTANGLE] })).toEqual({ error: "An offset of the section is not available for curves in space" });
  });

  it("gives each type of point its own selection steps", () => {
    const row = { row: "point", id: "p", label: "Specify Point", cue: "Select object to infer point", accepts: ["vertex"] } as Extract<Row, { row: "point" }>;
    const state = (type: string): CommandState => ({ kind: "point", editing: null, error: "", values: { "p.type": type }, picks: {}, step: null });
    expect(pointSteps(row, state("coordinates"))).toEqual([]);
    expect(pointSteps(row, state("cursor")).map((step) => step.accepts)).toEqual([["location"]]);
    expect(pointSteps(row, state("between")).map((step) => step.id)).toEqual(["p", "p.2"]);
    expect(pointSteps(row, state("intersection")).map((step) => step.label)).toEqual(["Select Curve, Face or Plane", "Select Curve to Intersect With"]);
    expect(pointSteps({ ...row, free: true }, state("inferred"))[0]!.accepts).toContain("location");
    expect(steps(COMMANDS.line!, { ...newState(COMMANDS.line!, context), values: { endOption: "vector", "direction.type": "twoPoints" } }, context).find((step) => step.id === "direction")).toMatchObject({ multiple: true, exactly: 2 });
  });

  it("embeds a point no plain reference can say, and still asks the engine where it falls for display", () => {
    const def = COMMANDS.cylinder!;
    const base = newState(def, context);
    const state: CommandState = { ...base, values: { ...base.values, "point.type": "angleOnArc", "point.angle": "30" }, picks: { point: [ARC] } };
    const asked = { type: "angleOnArc", curve: arcRef, angle: 30 };
    expect(describe(def, state, context)).toMatchObject({ type: "cylinder", params: { point: { type: "embedded", kind: "point", params: asked } } });
    expect(unresolvedPoints(def, state, context)).toEqual([{ id: "point", params: asked }]);
    const resolved: CommandState = { ...state, values: { ...state.values, "point.resolved": "[3,4,5]", "point.resolvedFor": JSON.stringify(asked) } };
    expect(unresolvedPoints(def, resolved, context)).toEqual([]);
    expect(describe(def, resolved, context)).toMatchObject({ type: "cylinder", params: { point: { type: "embedded", kind: "point", params: asked } } });
  });

  it("reads XC, YC, ZC and typed coordinates in the WCS once it has left the absolute system", () => {
    expect(made("helix", {}, {}, moved)).toMatchObject({ params: { axis: { type: "wcs", axis: "Z" } } });
    expect(made("line", { endOption: "vector", "direction.type": "-xc", ...typed("start", "1", "2", "3") }, {}, moved)).toEqual({ type: "line", params: { type: "pointAndDirection", point: { type: "point", at: [1, 2, 3], relativeTo: "wcs" }, direction: { type: "wcs", axis: "X", reverse: true }, end: 50 } });
    expect(made("line", { endOption: "vector", "direction.type": "zc", ...typed("start", "1", "2", "3"), "start.reference": "absolute" }, {}, moved)).toMatchObject({ params: { point: [1, 2, 3] } });
    expect(made("datumPlane", { type: "xczc", distance: "7" }, {}, moved)).toEqual({ type: "datumPlane", params: { type: "atDistance", plane: { type: "wcs", plane: "XZ" }, distance: 7 } });
    expect(made("datumAxis", { type: "yc" }, {}, moved)).toEqual({ type: "datumAxis", params: { type: "pointAndDirection", point: { type: "point", at: [0, 0, 0], relativeTo: "wcs" }, direction: { type: "wcs", axis: "Y" } } });
    expect(made("rectangle", { type: "originAndSize" }, {}, moved)).toMatchObject({ params: { plane: { type: "wcs", plane: "XY" } } });
    expect(made("datumCsys", { type: "wcs" }, {}, moved)).toEqual({ type: "datumCsys", params: { type: "xAxisYAxisOrigin", xAxis: [0, 1, 0], yAxis: [-1, 0, 0], origin: [10, 0, 0] } });
    expect(made("datumCsys", { type: "wcs" }, {})).toEqual({ type: "datumCsys", params: { type: "absolute" } });
    // A revolution about YC through a typed point follows the axis of the WCS.
    expect(made("revolve", { "axis.type": "yc", ...typed("axisPoint", "10"), boolean: "none" }, { section: [SKETCH] }, moved)).toMatchObject({ params: { axis: { type: "vector", direction: [-1, 0, 0], point: { type: "point", at: [10, 0, 0], relativeTo: "wcs" } } } });
  });

  it("keeps what the engine stored of the WCS when a feature entered in it is edited", () => {
    const stored = { type: "pointAndDirection", point: { type: "point", at: [1, 2, 3], frame: MOVED }, direction: { type: "vector", direction: [0, 0.6, 0.8], point: [10, 0, 0] }, end: 50 };
    // Wherever the WCS has gone since, the line is described as it was stored.
    expect(reopened("line", stored)).toEqual({ type: "line", params: stored });
    expect(reopened("line", stored, { ...context, wcs: { ...MOVED, origin: [0, 0, 99] } })).toEqual({ type: "line", params: stored });
    const plane = { type: "atDistance", plane: { type: "frame", frame: MOVED }, distance: 7 };
    expect(reopened("datumPlane", plane)).toEqual({ type: "datumPlane", params: plane });
    // Absolute coordinates stay absolute when the WCS has moved.
    expect(reopened("point", { type: "coordinates", at: [1, 2, 3] }, moved)).toEqual({ type: "point", params: { type: "coordinates", at: [1, 2, 3] } });
  });

  it.each([
    ["by three points", "wcsOrient", { ...typed("origin", "0"), ...typed("xPoint", "10") }, { yPoint: [VERTEX(1)] }, { points: [[0, 0, 0], [10, 0, 0], { type: "vertex", name: "vertex(a)" }] }],
    ["by two axes and an origin", "wcsOrient", { type: "xAxisYAxisOrigin", "yAxis.type": "zc" }, { origin: [POINT], xAxis: [LINE] }, { origin: { type: "feature", id: 30 }, xAxis: lineRef, yAxis: { type: "datum", name: "Z" } }],
    ["on a planar face, reversed", "wcsOrient", { type: "plane", reverse: "true" }, { plane: [FACE(1)] }, { plane: { ...face("extrude:2:end"), reverse: true } }],
    ["on a datum coordinate system", "wcsOrient", { type: "csys" }, { csys: [{ kind: "datumFeature", id: 12 }] }, { csys: { type: "feature", id: 12 } }],
    ["to the absolute system", "wcsOrient", { type: "absolute" }, {}, { absolute: true }],
    ["moved to a point", "wcsOrigin", {}, { origin: [VERTEX(2)] }, { origin: { type: "vertex", name: "vertex(b)" } }],
    ["turned about +ZC", "wcsRotate", { angle: "30" }, {}, { rotation: [0, 0, 30] }],
    ["turned about -YC", "wcsRotate", { about: "-yc", angle: "width" }, {}, { rotation: [0, "-(width)", 0] }],
    ["moved and turned by its dynamics", "wcsDynamics", { dx: "5", rz: "45" }, {}, { translation: [5, 0, 0], rotation: [0, 0, 45] }],
    ["from the frame its handles picked, then by its fields", "wcsDynamics", { base: JSON.stringify({ origin: [1, 2, 3], x: [0, 1, 0], y: [-1, 0, 0], normal: [0, 0, 1] }), rz: "30" }, {}, { origin: [1, 2, 3], xAxis: [0, 1, 0], yAxis: [-1, 0, 0], translation: [0, 0, 0], rotation: [0, 0, 30] }],
  ] as [string, string, Record<string, string>, Record<string, Picked[]>, unknown][])("places the WCS %s", (_, kind, values, picks, expected) => {
    expect(made(kind, values, picks)).toEqual({ wcs: expected });
  });

  it("has a case for every WCS command, and waits for a movement in WCS Dynamics", () => {
    expect(WCS_COMMANDS.map((def) => def.kind).sort()).toEqual(["wcsDynamics", "wcsOrient", "wcsOrigin", "wcsRotate"]);
    expect(made("wcsDynamics", {}, {})).toEqual({ missing: "Drag an arrow or a ball of the WCS, or type a distance or an angle" });
    expect(made("wcsOrigin", {}, {})).toEqual({ missing: "Specify the new origin of the WCS" });
  });
});
