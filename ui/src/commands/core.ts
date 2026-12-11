// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import type { AxisRef, Continuity, CsysRef, CurveRef, ExtendedFeatureParams, Feature, PointRef, SweptOrientation, SweptScaling, ThroughCurvesAlignment, ThroughCurvesFlow, Value } from "../engine/types";
import { loadSection, SECTION, sectionOf } from "./curves";
import { BASE, booleanBlock, check, choice, CURVE_ACCEPTS, curveRef, fixed, number, plane, planeRef, point, step, toggle, vector, withPreview, type Accept, type Block, type CommandDef, type CommandState, type Context, type Getter, type Loader, type Row } from "./model";
import { finderBlock, finderDefaults, loadFinder, withFinder } from "./faceFinder";
import { BODY_STEP, bodyParam, FACES, loadPlacedAxis, loadSpacing, placedAxis, spacingOf, spacingRows } from "./shared";

// The dialogs of the features that edit faces whatever made them (Synchronous Modeling group),
// of sheet bodies (the Surface tab), of the legacy form features and threads, and of the patterns
// of bodies and faces. Blocks follow the reference modeler; what the engine does not
// do is absent rather than shown dead.

type P<T extends keyof ExtendedFeatureParams> = ExtendedFeatureParams[T];
const paramsOf = <T>(feature: Feature): T => feature.params as unknown as T;
const faces = (get: Getter, id = "faces") => {
  const { names, body } = get.entities(id);
  return { faces: names, ...(body ? { body } : {}) };
};
const loadFaces = (load: Loader, p: { faces?: unknown[]; body?: string }, id = "faces") => load.entities(id, "face", p.faces, p.body);

/** A distance with Reverse Direction pressed is stored negative; `-(formula)` for a formula. */
export function signed(value: Value, reverse: boolean): Value {
  if (!reverse) return value;
  return typeof value === "number" ? -value || 0 : `-(${value})`;
}

export function unsigned(value: Value): { value: Value; reverse: boolean } {
  const reverse = typeof value === "number" ? value < 0 : /^-\(.*\)$/.test(value);
  return { reverse, value: !reverse ? value : typeof value === "number" ? -value : value.slice(2, -1) };
}

// --- Synchronous Modeling -------------------------------------------------------------------

const deleteFace: CommandDef = {
  kind: "deleteFace",
  title: "Delete Face",
  icon: "deleteFace",
  type: "deleteFace",
  ready: (state) =>
    state.picks.cap?.length || (state.values["cap.type"] ?? "inferred") !== "inferred"
      ? "Click OK or MB2: the faces around the wound are trimmed or extended to the cap"
      : "Click OK or MB2: the faces around the wound are extended to close it",
  defaults: () => ({ ...BASE, ...finderDefaults("clone"), deleteType: "face", holeSize: "10" }),
  blocks: (state) =>
    withPreview([
      { title: "Type", rows: [choice("deleteType", "Type", [["face", "Face"], ["hole", "Hole"]])] },
      { title: "Face", rows: [FACES("faces", state.values.deleteType === "hole" ? "Select a face of the body whose holes to delete" : "Select faces to delete"), ...(state.values.deleteType === "hole" ? [number("holeSize", "Hole Size <=", "mm")] : [])] },
      { title: "Cap Face", rows: [plane("cap", "Select Face", "Select the planar face or the plane that caps the wound", true)] },
      finderBlock("clone"),
    ]),
  params: (get) => ({ type: "deleteFace", params: withFinder(get, "clone", { ...faces(get), ...(get.text("deleteType") === "hole" ? { holeSize: get.num("holeSize") } : {}), ...(get.given("cap") ? { cap: get.plane("cap") } : {}) }) as P<"deleteFace"> }),
  load(feature, load) {
    const p = paramsOf<P<"deleteFace"> & { faces?: unknown[]; body?: string }>(feature);
    loadFaces(load, loadFinder(load, "clone", p));
    load.set("deleteType", p.holeSize !== undefined ? "hole" : "face");
    if (p.holeSize !== undefined) load.num("holeSize", p.holeSize);
    if (p.cap) load.plane("cap", p.cap as never);
  },
};

const MOTIONS: [string, string][] = [["distanceAngle", "Distance-Angle"], ["distance", "Distance"], ["angle", "Angle"], ["distanceBetweenPoints", "Distance between Points"], ["radialDistance", "Radial Distance"], ["pointToPoint", "Point to Point"], ["rotateByThreePoints", "Rotate by Three Points"], ["alignAxisToVector", "Align Axis to Vector"], ["csysToCsys", "CSYS to CSYS"], ["deltaXyz", "Delta XYZ"]];

const threePointRows = (): Row[] => [vector("axis", { label: "Specify Vector" }), toggle("axis.reverse"), point("axisPoint", { optional: true, label: "Specify Pivot Point" }), point("from", { label: "Specify Start Point" }), point("to", { label: "Specify End Point" })];
const alignRows = (): Row[] => [vector("axis", { label: "Specify From Vector" }), point("axisPoint", { optional: true, label: "Specify Pivot Point" }), vector("vector", { label: "Specify To Vector" }), toggle("vector.reverse")];
const csysRows = (): Row[] => [step("fromCsys", "Specify From CSYS", "Select the coordinate system to move from", ["csysFeature"]), step("toCsys", "Specify To CSYS", "Select the coordinate system to move to", ["csysFeature"])];

/**
 * The empty inferred vector of a motion by distance takes the first face moved, which stands for
 * the outward normal of a plane or the axis of a cylinder. A vector the user picked or chose is kept.
 */
export function faceVector(state: CommandState): CommandState {
  const motion = state.values.motion ?? "distanceAngle";
  const id = motion === "distance" || motion === "distanceBetweenPoints" ? "direction" : motion === "distanceAngle" || motion === "radialDistance" ? "axis" : null;
  const face = state.picks.faces?.[0];
  if (!id || face?.kind !== "face" || (state.values[`${id}.type`] ?? "inferred") !== "inferred" || (state.picks[id] ?? []).length > 0) return state;
  return { ...state, picks: { ...state.picks, [id]: [face] } };
}

const moveFace: CommandDef = {
  kind: "moveFace",
  title: "Move Face",
  icon: "moveFace",
  type: "moveFace",
  ready: "Specify the motion, then click OK or MB2",
  defaults: () => ({ ...BASE, ...finderDefaults("related"), motion: "distanceAngle", distance: "5", angle: "0", dx: "0", dy: "0", dz: "0", behavior: "moveAndAdapt" }),
  blocks(state) {
    const motion = state.values.motion ?? "distanceAngle";
    const rows: Record<string, Row[]> = {
      distance: [vector("direction"), toggle("direction.reverse"), number("distance", "Distance", "mm", "any")],
      angle: [vector("axis", { label: "Specify Axis" }), toggle("axis.reverse"), point("axisPoint", { optional: true, label: "Specify Pivot Point" }), number("angle", "Angle", "deg", "any")],
      distanceAngle: [vector("axis", { label: "Specify Vector" }), toggle("axis.reverse"), point("axisPoint", { optional: true, label: "Specify Pivot Point" }), number("distance", "Distance", "mm", "any"), number("angle", "Angle", "deg", "any")],
      distanceBetweenPoints: [vector("direction"), toggle("direction.reverse"), point("from", { label: "Specify Origin Point" }), point("to", { label: "Specify Measure Point" })],
      radialDistance: [vector("axis", { label: "Specify Axis" }), toggle("axis.reverse"), point("axisPoint", { optional: true, label: "Specify Pivot Point" }), point("from", { label: "Specify Origin Point" }), point("to", { label: "Specify Measure Point" })],
      pointToPoint: [point("from", { label: "Specify From Point" }), point("to", { label: "Specify To Point" })],
      rotateByThreePoints: threePointRows(),
      alignAxisToVector: alignRows(),
      csysToCsys: csysRows(),
      deltaXyz: [number("dx", "DX", "mm", "any"), number("dy", "DY", "mm", "any"), number("dz", "DZ", "mm", "any")],
    };
    return withPreview([
      { title: "Face", rows: [FACES("faces", "Select faces to move")] },
      finderBlock("related"),
      { title: "Transform", rows: [choice("motion", "Motion", MOTIONS), ...(rows[motion] ?? [])] },
      { title: "Settings", rows: [choice("behavior", "Move Behavior", [["moveAndAdapt", "Move and Adapt"], ["cutAndPaste", "Cut and Paste"]])] },
    ]);
  },
  params(get) {
    const motion = get.text("motion") || "distanceAngle";
    const axis = () => placedAxis(get, "axis", "axisPoint") ?? get.refuse("Specify the axis");
    const typed: Record<string, () => P<"moveFace">["motion"]> = {
      distance: () => ({ direction: (get.axis("direction") ?? get.refuse("Specify the vector")) as AxisRef, distance: get.num("distance") }),
      angle: () => ({ type: "angle", axis: axis(), angle: get.num("angle") }),
      distanceAngle: () => ({ type: "distanceAngle", axis: axis(), distance: get.num("distance"), angle: get.num("angle") }),
      distanceBetweenPoints: () => ({ type: "distanceBetweenPoints", direction: (get.axis("direction") ?? get.refuse("Specify the vector")) as AxisRef, point: get.point("from") ?? get.refuse("Specify the Origin point"), point2: get.point("to") ?? get.refuse("Specify the Measure point") }),
      radialDistance: () => ({ type: "radialDistance", axis: axis(), point: get.point("from") ?? get.refuse("Specify the Origin point"), point2: get.point("to") ?? get.refuse("Specify the Measure point") }),
      pointToPoint: () => ({ type: "pointToPoint", point: get.point("from") ?? get.refuse("Specify the From point"), point2: get.point("to") ?? get.refuse("Specify the To point") }),
      rotateByThreePoints: () => ({ type: "rotateByThreePoints", axis: axis(), point: get.point("from") ?? get.refuse("Specify the Start point"), point2: get.point("to") ?? get.refuse("Specify the End point") }),
      alignAxisToVector: () => ({ type: "alignAxisToVector", axis: axis(), vector: get.axis("vector") ?? get.refuse("Specify the To vector") }),
      csysToCsys: () => ({ type: "csysToCsys", from: csysOf(get, "fromCsys", "From"), to: csysOf(get, "toCsys", "To") }),
      deltaXyz: () => ({ type: "deltaXyz", translation: [get.num("dx"), get.num("dy"), get.num("dz")] }),
    };
    const behavior = get.text("behavior") === "cutAndPaste" ? { behavior: "cutAndPaste" as const } : {};
    return { type: "moveFace", params: { ...withFinder(get, "related", faces(get)), motion: typed[motion]!(), ...behavior } as P<"moveFace"> };
  },
  picked: (before, after) => ((before.picks.faces ?? []).length === 0 ? faceVector(after) : after),
  changed: (state, id) => (id === "motion" ? faceVector(state) : state),
  load(feature, load) {
    const p = paramsOf<P<"moveFace"> & { faces?: unknown[] }>(feature);
    loadFaces(load, loadFinder(load, "related", p));
    const m = p.motion as { type?: string; direction?: AxisRef; distance?: Value; axis?: AxisRef; vector?: AxisRef; angle?: Value; translation?: Value[]; point?: PointRef; point2?: PointRef; from?: CsysRef; to?: CsysRef };
    const type = m.type ?? "distance";
    load.set("motion", type);
    if (type === "distance" || type === "distanceBetweenPoints") load.axis("direction", m.direction);
    if (type === "angle" || type === "distanceAngle" || type === "radialDistance" || type === "rotateByThreePoints" || type === "alignAxisToVector") loadPlacedAxis(load, "axis", "axisPoint", m.axis);
    if (type === "alignAxisToVector") load.axis("vector", m.vector);
    load.num("distance", m.distance);
    load.num("angle", m.angle);
    (["dx", "dy", "dz"] as const).forEach((key, k) => load.num(key, m.translation?.[k]));
    if (type === "pointToPoint" || type === "distanceBetweenPoints" || type === "radialDistance" || type === "rotateByThreePoints") {
      load.point("from", m.point);
      load.point("to", m.point2);
    }
    if (type === "csysToCsys") {
      loadCsys(load, "fromCsys", m.from);
      loadCsys(load, "toCsys", m.to);
    }
    load.set("behavior", p.behavior ?? "moveAndAdapt");
  },
};

const OBJECT_MOTIONS: [string, string][] = [["distance", "Distance"], ["angle", "Angle"], ["pointToPoint", "Point to Point"], ["rotateByThreePoints", "Rotate by Three Points"], ["alignAxisToVector", "Align Axis to Vector"], ["csysToCsys", "CSYS to CSYS"], ["deltaXyz", "Delta XYZ"]];

/** A coordinate system picked for CSYS to CSYS: id 0 is the absolute one. */
function csysOf(get: Getter, id: string, what: string): CsysRef {
  const picked = get.one(id);
  if (picked?.kind !== "datumFeature") return get.refuse(`Specify the ${what} CSYS`);
  return picked.id > 0 ? { type: "feature", id: picked.id } : { type: "absolute" };
}

const loadCsys = (load: Loader, id: string, ref: CsysRef | undefined) => {
  if (ref?.type === "feature") load.add(id, { kind: "datumFeature", id: ref.id });
  else if (ref?.type === "absolute") load.add(id, { kind: "datumFeature", id: 0 });
};

/**
 * A vector of Move Object: an inferred one with nothing picked is ZC of the WCS, through the pivot
 * point when one is given, so that the dialog moves the body as soon as it is picked.
 */
export function objectAxis(get: Getter, id: string, pointId?: string): AxisRef | undefined {
  const given = pointId ? placedAxis(get, id, pointId) : get.axis(id);
  if (given || (get.text(`${id}.type`) || "inferred") !== "inferred" || get.picks(id).length > 0) return given;
  const sign = get.on(`${id}.reverse`) ? -1 : 1;
  const at = pointId ? get.point(pointId) : undefined;
  if (at) return { type: "vector", direction: (get.context.wcs?.normal ?? [0, 0, 1]).map((v) => v * sign + 0) as [number, number, number], point: at };
  const reverse = sign < 0 ? { reverse: true } : {};
  return (get.context.wcs ? { type: "wcs", axis: "Z", ...reverse } : { type: "datum", name: "Z", ...reverse }) as unknown as AxisRef;
}

// Move Object, for bodies: the copies are features, so they follow the source; there is no
// associative setting to turn off.
const moveObject: CommandDef = {
  kind: "moveObject",
  title: "Move Object",
  icon: "moveObject",
  type: "moveObject",
  ready: "Specify the motion, then click OK or MB2",
  defaults: () => ({ ...BASE, motion: "distance", distance: "10", angle: "90", dx: "0", dy: "0", dz: "0", result: "move", copies: "1" }),
  blocks(state, context) {
    const motion = state.values.motion ?? "distance";
    const rows: Record<string, Row[]> = {
      distance: [vector("direction", { optional: true }), toggle("direction.reverse"), number("distance", "Distance", "mm", "any")],
      angle: [vector("axis", { label: "Specify Axis", optional: true }), toggle("axis.reverse"), point("axisPoint", { optional: true, label: "Specify Pivot Point" }), number("angle", "Angle", "deg", "any")],
      pointToPoint: [point("from", { label: "Specify From Point" }), point("to", { label: "Specify To Point" })],
      rotateByThreePoints: threePointRows(),
      alignAxisToVector: alignRows(),
      csysToCsys: csysRows(),
      deltaXyz: [number("dx", "DX", "mm", "any"), number("dy", "DY", "mm", "any"), number("dz", "DZ", "mm", "any")],
    };
    const copy = state.values.result === "copy";
    return withPreview([
      { title: "Objects", rows: [BODY_STEP(context, "Select Object", "Select the body to move")] },
      { title: "Transform", rows: [choice("motion", "Motion", OBJECT_MOTIONS), ...(rows[motion] ?? [])] },
      { title: "Result", rows: [choice("result", "Result", [["move", "Move Original"], ["copy", "Copy Original"]]), ...(copy ? [number("copies", "Number of Copies", "", "count")] : [])] },
    ]);
  },
  params(get) {
    const motion = get.text("motion") || "distance";
    const axis = () => objectAxis(get, "axis", "axisPoint") ?? get.refuse("Specify the axis");
    const from = () => get.point("from") ?? get.refuse("Specify the From point");
    const to = () => get.point("to") ?? get.refuse("Specify the To point");
    const typed: Record<string, () => P<"moveObject">["motion"]> = {
      distance: () => ({ direction: (objectAxis(get, "direction") ?? get.refuse("Specify the vector")) as AxisRef, distance: get.num("distance") }),
      angle: () => ({ type: "angle", axis: axis(), angle: get.num("angle") }),
      pointToPoint: () => ({ type: "pointToPoint", point: from(), point2: to() }),
      rotateByThreePoints: () => ({ type: "rotateByThreePoints", axis: axis(), point: from(), point2: to() }),
      alignAxisToVector: () => ({ type: "alignAxisToVector", axis: axis(), vector: get.axis("vector") ?? get.refuse("Specify the To vector") }),
      csysToCsys: () => ({ type: "csysToCsys", from: csysOf(get, "fromCsys", "From"), to: csysOf(get, "toCsys", "To") }),
      deltaXyz: () => ({ type: "deltaXyz", translation: [get.num("dx"), get.num("dy"), get.num("dz")] }),
    };
    const result = get.text("result") === "copy" ? { copy: true, copies: get.num("copies") } : {};
    return { type: "moveObject", params: { ...bodyParam(get), motion: typed[motion]!(), ...result } as P<"moveObject"> };
  },
  load(feature, load) {
    const p = paramsOf<P<"moveObject">>(feature);
    load.body("body", p.body);
    const m = p.motion as { type?: string; direction?: AxisRef; distance?: Value; axis?: AxisRef; vector?: AxisRef; angle?: Value; translation?: Value[]; point?: PointRef; point2?: PointRef; from?: CsysRef; to?: CsysRef };
    const type = m.type ?? "distance";
    load.set("motion", type);
    if (type === "distance") load.axis("direction", m.direction);
    if (type === "angle" || type === "rotateByThreePoints" || type === "alignAxisToVector") loadPlacedAxis(load, "axis", "axisPoint", m.axis);
    if (type === "alignAxisToVector") load.axis("vector", m.vector);
    load.num("distance", m.distance);
    load.num("angle", m.angle);
    (["dx", "dy", "dz"] as const).forEach((key, k) => load.num(key, m.translation?.[k]));
    if (type === "pointToPoint" || type === "rotateByThreePoints") {
      load.point("from", m.point);
      load.point("to", m.point2);
    }
    if (type === "csysToCsys") {
      loadCsys(load, "fromCsys", m.from);
      loadCsys(load, "toCsys", m.to);
    }
    load.set("result", p.copy ? "copy" : "move");
    load.num("copies", p.copies ?? 1);
  },
};

const offsetRegion: CommandDef = {
  kind: "offsetRegion",
  title: "Offset Region",
  icon: "offsetRegion",
  type: "offsetRegion",
  ready: "Specify the distance, then click OK or MB2",
  defaults: () => ({ ...BASE, ...finderDefaults("results"), distance: "2" }),
  blocks: () => withPreview([{ title: "Face", rows: [FACES("faces", "Select faces to offset")] }, finderBlock("results"), { title: "Offset", rows: [number("distance", "Distance", "mm", "nonZero"), toggle("reverse")] }]),
  params: (get) => ({ type: "offsetRegion", params: { ...withFinder(get, "results", faces(get)), distance: signed(get.num("distance"), get.on("reverse")) } as P<"offsetRegion"> }),
  load(feature, load) {
    const p = paramsOf<P<"offsetRegion"> & { faces?: unknown[] }>(feature);
    loadFaces(load, loadFinder(load, "results", p));
    const { value, reverse } = unsigned(p.distance);
    load.num("distance", value);
    load.set("reverse", reverse);
  },
};

const replaceFace: CommandDef = {
  kind: "replaceFace",
  title: "Replace Face",
  icon: "replaceFace",
  type: "replaceFace",
  ready: "Click OK or MB2",
  defaults: () => ({ ...BASE, distance: "0" }),
  blocks: () =>
    withPreview([
      { title: "Face to Replace", rows: [FACES("faces", "Select faces to replace")] },
      { title: "Replacement Face", rows: [plane("replacement", "Select Face", "Select the planar face or the plane that replaces them")] },
      { title: "Offset", rows: [number("distance", "Distance", "mm", "any"), toggle("reverse")] },
    ]),
  params(get) {
    const distance = get.value("distance") !== 0 ? { distance: signed(get.num("distance"), get.on("reverse")) } : {};
    return { type: "replaceFace", params: { ...faces(get), replacement: get.plane("replacement"), ...distance } as P<"replaceFace"> };
  },
  load(feature, load) {
    const p = paramsOf<P<"replaceFace"> & { faces?: string[] }>(feature);
    loadFaces(load, p);
    load.plane("replacement", p.replacement as never);
    const { value, reverse } = unsigned(p.distance ?? 0);
    load.num("distance", value);
    load.set("reverse", reverse);
  },
};

const resizeBlend: CommandDef = {
  kind: "resizeBlend",
  title: "Resize Blend",
  icon: "resizeBlend",
  type: "resizeBlend",
  ready: "Specify the radius, then click OK or MB2",
  defaults: () => ({ ...BASE, ...finderDefaults("clone"), radius: "5" }),
  blocks: () => withPreview([{ title: "Face", rows: [FACES("faces", "Select blend faces to resize")] }, finderBlock("clone"), { title: "Size", rows: [number("radius", "Radius", "mm")] }]),
  params: (get) => ({ type: "resizeBlend", params: { ...withFinder(get, "clone", faces(get)), radius: get.num("radius") } as P<"resizeBlend"> }),
  // The radius as it stood when the first face was picked: the radius recognised on that face replaces it only if untouched since.
  picked: (before, after) => (JSON.stringify(before.picks.faces?.[0]) === JSON.stringify(after.picks.faces?.[0]) ? after : { ...after, values: { ...after.values, "radius.before": after.values.radius ?? "" } }),
  load(feature, load) {
    const p = paramsOf<P<"resizeBlend"> & { faces?: unknown[] }>(feature);
    loadFaces(load, loadFinder(load, "clone", p));
    load.num("radius", p.radius);
  },
};

const HOLE_FORMS: [string, string][] = [["recognized", "As Recognized"], ["simple", "Simple"], ["counterbored", "Counterbored"], ["countersunk", "Countersunk"]];
const HOLE_SIZES = ["diameter", "depth", "cboreDiameter", "cboreDepth", "csinkDiameter", "csinkAngle"] as const;

/** Sizes typed as 0 keep what the engine recognises on the hole; the form As Recognized keeps its form. */
const resizeHole: CommandDef = {
  kind: "resizeHole",
  title: "Resize Hole",
  icon: "resizeHole",
  type: "resizeHole",
  ready: "Type the sizes that change, 0 keeps the recognized one; then click OK or MB2",
  defaults: () => ({ ...BASE, form: "recognized", diameter: "0", depth: "0", cboreDiameter: "0", cboreDepth: "0", csinkDiameter: "0", csinkAngle: "0" }),
  blocks(state) {
    const form = state.values.form ?? "recognized";
    const bored = form === "recognized" || form === "counterbored";
    const sunk = form === "recognized" || form === "countersunk";
    return withPreview([
      { title: "Hole Face", rows: [FACES("faces", "Select a face of the hole: its coaxial faces are recognized with it")] },
      { title: "Form", rows: [choice("form", "Form", HOLE_FORMS)] },
      {
        title: "Dimensions",
        rows: [
          number("diameter", "Diameter", "mm", "nonNegative"),
          number("depth", "Depth", "mm", "nonNegative"),
          ...(bored ? [number("cboreDiameter", "Counterbore Diameter", "mm", "nonNegative"), number("cboreDepth", "Counterbore Depth", "mm", "nonNegative")] : []),
          ...(sunk ? [number("csinkDiameter", "Countersink Diameter", "mm", "nonNegative"), number("csinkAngle", "Countersink Angle", "deg", "nonNegative")] : []),
        ],
      },
    ]);
  },
  params(get) {
    const form = get.text("form");
    const sizes = Object.fromEntries(HOLE_SIZES.filter((id) => get.value(id) > 0).map((id) => [id, get.num(id)]));
    return { type: "resizeHole", params: { ...faces(get), ...(form && form !== "recognized" ? { form } : {}), ...sizes } as P<"resizeHole"> };
  },
  load(feature, load) {
    const p = paramsOf<P<"resizeHole"> & { faces?: string[] }>(feature);
    loadFaces(load, p);
    load.set("form", p.form ?? "recognized");
    for (const id of HOLE_SIZES) load.num(id, p[id] ?? 0);
  },
};

const linearDimension: CommandDef = {
  kind: "linearDimension",
  title: "Linear Dimension",
  icon: "linearDimension",
  type: "linearDimension",
  ready: "Specify the distance, then click OK or MB2",
  defaults: () => ({ ...BASE, distance: "10" }),
  blocks: () =>
    withPreview([
      { title: "Origin", rows: [plane("origin", "Select Object", "Select the planar face or the plane the dimension is measured from")] },
      { title: "Measurement", rows: [plane("measurement", "Select Object", "Select the planar face the dimension is measured to, parallel to the origin")] },
      { title: "Face to Move", rows: [FACES("faces", "Select the faces that move to give the distance")] },
      { title: "Distance", rows: [number("distance", "Distance", "mm", "nonNegative")] },
    ]),
  params: (get) => ({
    type: "linearDimension",
    params: { ...faces(get), origin: get.plane("origin"), measurement: get.plane("measurement"), distance: get.num("distance") } as P<"linearDimension">,
  }),
  load(feature, load) {
    const p = paramsOf<P<"linearDimension"> & { faces?: string[] }>(feature);
    loadFaces(load, p);
    load.plane("origin", p.origin as never);
    load.plane("measurement", p.measurement as never);
    load.num("distance", p.distance);
  },
};

/** A side of a face blend from a step: its faces, with Reverse Direction of their normals. */
function blendSide(get: Getter, id: "face1" | "face2"): P<"faceBlend">["face1"] {
  const { names, body } = get.entities(id);
  if (names.length === 0) get.refuse(id === "face1" ? "Select the first set of faces" : "Select the second set of faces");
  return { faces: names, ...(body ? { body } : {}), ...(get.on(`${id}.reverse`) ? { reverse: true } : {}) };
}

type BlendShape = "circular" | "conic" | "curvature" | "tangentAsymmetric" | "curvatureAsymmetric";

/** Rho rows of a conic face blend: a constant or a law along the blend. */
const rhoRows = (state: CommandState): Row[] => [
  choice("rhoMethod", "Rho Method", [["constant", "Constant"], ["variable", "Variable"]]),
  ...(state.values.rhoMethod === "variable" ? lawRows(state, RHO_LAW, VARIABLE_LAWS) : [number("rho", "Rho", "")]),
];

function rhoParams(get: Getter, variable = get.text("rhoMethod") === "variable"): Record<string, unknown> {
  if (variable) return lawParams(get, RHO_LAW, Number.NaN);
  const rho = get.entry("rho", "Rho", "positive");
  if (typeof rho === "number" && !(rho < 1)) get.refuse("Rho must be less than 1");
  return { rho };
}
type FaceConicMethod = "boundaryAndRho" | "boundaryAndCenter" | "centerAndRho";

const faceBlend: CommandDef = {
  kind: "faceBlend",
  title: "Face Blend",
  icon: "faceBlend",
  type: "faceBlend",
  ready: "Specify the radius, then click OK or MB2",
  defaults: () => ({
    ...BASE,
    ...lawDefaults(RHO_LAW, "0.5"),
    rhoLaw: "linear",
    rhoMethod: "constant",
    shape: "circular",
    conicMethod: "boundaryAndRho",
    radius: "5",
    center: "4",
    offset1: "4",
    offset2: "6",
    depth: "0.5",
    trim: "true",
  }),
  blocks: (state) => {
    const shape = state.values.shape as BlendShape;
    const method = state.values.conicMethod as FaceConicMethod;
    const section: Row[] =
      shape === "conic"
        ? [
            choice("conicMethod", "Conic Method", [["boundaryAndCenter", "Boundary and Center"], ["boundaryAndRho", "Boundary and Rho"], ["centerAndRho", "Center and Rho"]]),
            ...(method !== "centerAndRho" ? [number("radius", "Boundary Radius", "mm")] : []),
            ...(method !== "boundaryAndRho" ? [number("center", "Center Radius", "mm")] : []),
            ...(method === "boundaryAndRho" ? rhoRows(state) : method === "centerAndRho" ? [number("rho", "Rho", "")] : []),
          ]
        : shape === "curvature"
          ? [number("radius", "Boundary Radius", "mm"), number("depth", "Depth", "")]
          : shape === "tangentAsymmetric"
            ? [number("offset1", "Offset 1", "mm"), number("offset2", "Offset 2", "mm"), ...rhoRows(state)]
            : shape === "curvatureAsymmetric"
              ? [number("offset1", "Offset 1", "mm"), number("offset2", "Offset 2", "mm"), number("depth", "Depth", "")]
              : [fixed("Radius Method", "Constant"), number("radius", "Radius", "mm")];
    return withPreview([
      { title: "Type", rows: [fixed("Type", "Two-face")] },
      {
        title: "Faces",
        rows: [
          FACES("face1", "Select the first set of faces"),
          toggle("face1.reverse"),
          FACES("face2", "Select the second set of faces"),
          toggle("face2.reverse"),
        ],
      },
      {
        title: "Cross Section",
        rows: [
          fixed("Orientation", "Rolling Ball"),
          choice("shape", "Shape", [
            ["circular", "Circular"],
            ["conic", "Tangent Symmetric"],
            ["tangentAsymmetric", "Tangent Asymmetric"],
            ["curvature", "Curvature Symmetric"],
            ["curvatureAsymmetric", "Curvature Asymmetric"],
          ]),
          ...section,
        ],
      },
      { title: "Trim", rows: [check("trim", "Trim Input Faces to Blend Faces and Sew")] },
    ]);
  },
  params(get) {
    const face1 = blendSide(get, "face1");
    const face2 = blendSide(get, "face2");
    const trim = get.on("trim") ? {} : { trim: false };
    const shape = (get.text("shape") || "circular") as BlendShape;
    const offsets = () => ({ offset1: get.entry("offset1", "Offset 1", "positive"), offset2: get.entry("offset2", "Offset 2", "positive") });
    const depthOf = () => {
      const depth = get.entry("depth", "Depth", "positive");
      if (typeof depth === "number" && !(depth < 1)) get.refuse("Depth must be less than 1");
      return depth;
    };
    if (shape === "tangentAsymmetric") return { type: "faceBlend", params: { face1, face2, shape, ...offsets(), ...rhoParams(get), ...trim } };
    if (shape === "curvatureAsymmetric") return { type: "faceBlend", params: { face1, face2, shape, ...offsets(), depth: depthOf(), ...trim } };
    if (shape === "conic") {
      const method = (get.text("conicMethod") || "boundaryAndRho") as FaceConicMethod;
      const rho = method === "boundaryAndRho" ? rhoParams(get) : method === "centerAndRho" ? rhoParams(get, false) : {};
      return {
        type: "faceBlend",
        params: {
          face1,
          face2,
          shape,
          ...(method !== "boundaryAndRho" ? { conicMethod: method } : {}),
          ...(method !== "centerAndRho" ? { radius: get.entry("radius", "Boundary Radius", "positive") } : {}),
          ...(method !== "boundaryAndRho" ? { centerRadius: get.entry("center", "Center Radius", "positive") } : {}),
          ...rho,
          ...trim,
        },
      };
    }
    if (shape === "curvature") return { type: "faceBlend", params: { face1, face2, shape, radius: get.entry("radius", "Boundary Radius", "positive"), depth: depthOf(), ...trim } };
    return { type: "faceBlend", params: { face1, face2, radius: get.num("radius"), ...trim } };
  },
  load(feature, load) {
    const p = paramsOf<P<"faceBlend">>(feature);
    for (const id of ["face1", "face2"] as const) {
      load.entities(id, "face", p[id].faces, p[id].body);
      load.set(`${id}.reverse`, p[id].reverse ?? false);
    }
    load.set("shape", p.shape ?? "circular");
    load.set("conicMethod", p.conicMethod ?? "boundaryAndRho");
    if (p.radius !== undefined) load.num("radius", p.radius);
    if (p.centerRadius !== undefined) load.num("center", p.centerRadius);
    if (p.offset1 !== undefined) load.num("offset1", p.offset1);
    if (p.offset2 !== undefined) load.num("offset2", p.offset2);
    const variable = p.rhoLaw !== undefined && p.rhoLaw !== "constant";
    load.set("rhoMethod", variable ? "variable" : "constant");
    loadLaw(p, load, RHO_LAW, 0.5);
    if (!variable) load.set("rhoLaw", "linear");
    if (p.depth !== undefined) load.num("depth", p.depth);
    load.set("trim", p.trim ?? true);
  },
};

// --- sheet bodies -----------------------------------------------------------------------

const boundedPlane: CommandDef = {
  kind: "boundedPlane",
  title: "Bounded Plane",
  icon: "boundedPlane",
  type: "boundedPlane",
  ready: "Click OK or MB2",
  defaults: () => ({ ...BASE }),
  blocks: () => withPreview([{ title: "Planar Section", rows: [SECTION] }]),
  params: (get) => ({ type: "boundedPlane", params: sectionOf(get) as P<"boundedPlane"> }),
  load: (feature, load) => loadSection(paramsOf<Parameters<typeof loadSection>[0]>(feature), load),
};

const regionIds = (k: number) => ({ faces: `regions.${k}`, offset1: `regionOffset1.${k}`, offset2: `regionOffset2.${k}`, reverse: `regionReverse.${k}` });
const regionCount = (state: CommandState) => Math.max(1, Number(state.values.regionSets ?? "1"));
const regionStep = (id: string, label: string, cue: string): Row => step(id, label, cue, ["face"], { multiple: true, optional: true, intent: "face", rule: "single" });

type ThickenRegion = NonNullable<P<"thicken">["regions"]>[number];

const thicken: CommandDef = {
  kind: "thicken",
  title: "Thicken",
  icon: "thicken",
  type: "thicken",
  ready: "Specify the offsets, then click OK or MB2",
  defaults: () => ({ ...BASE, offset1: "2", offset2: "0", boolean: "none", regionSets: "1", regionSet: "0", "regionOffset1.0": "1", "regionOffset2.0": "0" }),
  blocks: (state, context) => {
    const count = regionCount(state);
    const active = Math.min(count - 1, Number(state.values.regionSet ?? "0"));
    const ids = regionIds(active);
    const items = Array.from({ length: count }, (_, k) => ({
      text: `Region ${k + 1}  (${(state.picks[regionIds(k).faces] ?? []).length} faces, ${state.values[regionIds(k).offset1] ?? ""} / ${state.values[regionIds(k).offset2] ?? ""} mm)`,
      active: k === active,
      select: `regionSet:${k}`,
      ...(count > 1 ? { remove: `removeRegionSet:${k}` } : {}),
    }));
    return withPreview([
      { title: "Face", rows: [step("body", "Select Sheet Body", "Select the sheet body to thicken", ["body"])] },
      { title: "Thickness", rows: [number("offset1", "Offset 1", "mm", "any"), number("offset2", "Offset 2", "mm", "any"), toggle("reverse")] },
      {
        title: "Region Behavior",
        // Folded until used, as the reference opens it: its offsets would read as those of the Thickness block.
        collapsed: count === 1 && (state.picks.pierce ?? []).length === 0 && (state.picks[ids.faces] ?? []).length === 0,
        rows: [
          regionStep("pierce", "Region to Pierce", "Select the faces of the sheet to pierce"),
          regionStep(ids.faces, "Region of Different Thickness", `Select the faces of region ${active + 1}`),
          number(ids.offset1, "Region Offset 1", "mm", "any"),
          number(ids.offset2, "Region Offset 2", "mm", "any"),
          toggle(ids.reverse, "Reverse Direction", "Region Reverse Direction"),
          { row: "action", id: "addRegionSet", label: "Add New Set" },
          ...(count > 1 ? [{ row: "list" as const, label: "List", items }] : []),
        ],
      },
      booleanBlock(state, context, false),
    ]);
  },
  action(state, id) {
    const count = regionCount(state);
    if (id === "addRegionSet") {
      const ids = regionIds(count);
      return { ...state, values: { ...state.values, regionSets: String(count + 1), regionSet: String(count), [ids.offset1]: "1", [ids.offset2]: "0", [ids.reverse]: "" }, step: ids.faces };
    }
    if (id.startsWith("regionSet:")) {
      const k = Number(id.slice("regionSet:".length));
      return { ...state, values: { ...state.values, regionSet: String(k) }, step: regionIds(k).faces };
    }
    if (id.startsWith("removeRegionSet:") && count > 1) {
      const gone = Number(id.slice("removeRegionSet:".length));
      const picks = { ...state.picks };
      const values = { ...state.values };
      for (let k = gone; k < count - 1; k++) {
        const to = regionIds(k);
        const from = regionIds(k + 1);
        picks[to.faces] = state.picks[from.faces] ?? [];
        for (const key of ["offset1", "offset2", "reverse"] as const) values[to[key]] = state.values[from[key]] ?? "";
      }
      const last = regionIds(count - 1);
      delete picks[last.faces];
      for (const key of ["offset1", "offset2", "reverse"] as const) delete values[last[key]];
      return { ...state, values: { ...values, regionSets: String(count - 1), regionSet: "0" }, picks, step: regionIds(0).faces };
    }
    return state;
  },
  params(get) {
    if (get.value("offset1") === get.value("offset2")) get.refuse("Offset 1 and Offset 2 must differ");
    const body = get.body("body");
    const reverse = get.on("reverse");
    const onSheet = (id: string) => {
      const { names, body: owner } = get.entities(id);
      if (names.length > 0 && body && owner && owner !== body) get.refuse("Select the regions on the sheet body to thicken");
      return names;
    };
    const pierce = onSheet("pierce");
    const regions: ThickenRegion[] = [];
    const count = regionCount(get.state);
    for (let k = 0; k < count; k++) {
      const ids = regionIds(k);
      const faces = onSheet(ids.faces);
      if (faces.length === 0) {
        if (count === 1) break;
        return { missing: `Select the faces of region ${k + 1}` };
      }
      if (get.value(ids.offset1) === get.value(ids.offset2)) get.refuse(`Offset 1 and Offset 2 of region ${k + 1} must differ`);
      const turned = get.on(ids.reverse);
      regions.push({ faces, offset1: signed(get.num(ids.offset1), turned), offset2: signed(get.num(ids.offset2), turned) });
    }
    return {
      type: "thicken",
      params: {
        ...(body ? { body } : {}),
        offset1: signed(get.num("offset1"), reverse),
        offset2: signed(get.num("offset2"), reverse),
        ...(pierce.length > 0 ? { pierce } : {}),
        ...(regions.length > 0 ? { regions } : {}),
        ...get.combination(),
      } as P<"thicken">,
    };
  },
  load(feature, load) {
    const p = paramsOf<P<"thicken">>(feature);
    load.body("body", p.body);
    const [first, second] = [unsigned(p.offset1 ?? 0), unsigned(p.offset2 ?? 0)];
    // Reverse Direction is pressed when every offset given is negative.
    const reversed = (a: ReturnType<typeof unsigned>, b: ReturnType<typeof unsigned>) => (a.reverse || a.value === 0) && (b.reverse || b.value === 0) && (a.reverse || b.reverse);
    const reverse = reversed(first, second);
    load.num("offset1", reverse ? first.value : (p.offset1 ?? 0));
    load.num("offset2", reverse ? second.value : (p.offset2 ?? 0));
    load.set("reverse", reverse);
    if (p.pierce) load.entities("pierce", "face", p.pierce, p.body);
    const regions = p.regions ?? [];
    load.set("regionSets", String(Math.max(1, regions.length)));
    load.set("regionSet", "0");
    regions.forEach((region, k) => {
      const ids = regionIds(k);
      load.entities(ids.faces, "face", region.faces, p.body);
      const [a, b] = [unsigned(region.offset1), unsigned(region.offset2)];
      const turned = reversed(a, b);
      load.num(ids.offset1, turned ? a.value : region.offset1);
      load.num(ids.offset2, turned ? b.value : region.offset2);
      load.set(ids.reverse, turned);
    });
    load.combination(p);
  },
};

const sew: CommandDef = {
  kind: "sew",
  title: "Sew",
  icon: "sew",
  type: "sew",
  ready: "Click OK or MB2: a closed result becomes a solid",
  defaults: () => ({ ...BASE, tolerance: "0.000001" }),
  blocks: () =>
    withPreview([
      { title: "Type", rows: [fixed("Type", "Sheet")] },
      { title: "Target", rows: [step("target", "Select Sheet Body", "Select the target sheet body", ["body"])] },
      { title: "Tool", rows: [step("tools", "Select Sheet Body", "Select the tool sheet bodies", ["body"], { multiple: true })] },
      {
        title: "Settings",
        rows: [check("keepTarget", "Keep Target"), check("keepTool", "Keep Tool"), check("optimizeFaces", "Optimize Faces"), check("checkTangency", "Check Tangency"), number("tolerance", "Tolerance", "mm")],
      },
    ]),
  params(get) {
    const target = get.body("target")!;
    const tools = get.bodies("tools");
    if (tools.includes(target)) get.refuse("The target sheet cannot also be a tool");
    const tolerance = get.value("tolerance");
    const options = Object.fromEntries(SEW_OPTIONS.filter((id) => get.on(id)).map((id) => [id, true]));
    return { type: "sew", params: { target, tools, ...(tolerance !== 1e-6 ? { tolerance } : {}), ...options } };
  },
  load(feature, load) {
    const p = paramsOf<P<"sew">>(feature);
    load.body("target", p.target);
    for (const tool of p.tools) load.body("tools", tool);
    load.num("tolerance", p.tolerance ?? 0.000001);
    for (const id of SEW_OPTIONS) load.set(id, p[id] ?? false);
  },
};

const SEW_OPTIONS = ["keepTarget", "keepTool", "optimizeFaces", "checkTangency"] as const;

const SHEET_EDGES = (cue: string): Row => step("edges", "Select Edge", cue, ["edge"], { multiple: true, intent: "edge", rule: "single" });

type TrimSheetParams = P<"trimSheet">;

/** The boundary of a trim: faces and planes as planes are referred to, the rest as curves. */
const boundaryRef = (get: Getter, picked: ReturnType<Getter["picks"]>[number]): TrimSheetParams["boundary"][number] =>
  picked.kind === "face" || picked.kind === "datumPlane" || picked.kind === "datumFeature" ? planeRef(get.context, picked) : curveRef(get.context, picked);

const trimSheet: CommandDef = {
  kind: "trimSheet",
  title: "Trim Sheet",
  icon: "trimSheet",
  type: "trimSheet",
  ready: "Specify a point in the region, then click OK or MB2",
  defaults: () => ({ ...BASE, projection: "normal", bothSides: "true", region: "keep" }),
  blocks(state) {
    const projection = state.values.projection ?? "normal";
    return withPreview([
      { title: "Target", rows: [step("body", "Select Sheet Body", "Select the sheet body to trim", ["body"])] },
      { title: "Boundary", rows: [step("boundary", "Select Object", "Select the curves, faces or planes that trim the sheet", ["face", "datumPlane", "planeFeature", ...CURVE_ACCEPTS, "wireCurve", "curve"], { multiple: true })] },
      {
        title: "Projection Direction",
        rows: [
          choice("projection", "Projection Direction", [["normal", "Normal to Face"], ["curvePlane", "Normal to Curve Plane"], ["vector", "Along Vector"]]),
          ...(projection === "vector" ? [vector("direction"), toggle("direction.reverse")] : []),
          ...(projection !== "normal" ? [check("bothSides", "Project Both Sides")] : []),
        ],
      },
      { title: "Region", rows: [point("point", { label: "Select Region", cue: "Click the sheet inside the region to keep or discard", onFaces: true }), choice("region", "Region", [["keep", "Keep"], ["discard", "Discard"]])] },
    ]);
  },
  params(get) {
    const body = get.body("body");
    const boundary = get.picks("boundary").map((picked) => boundaryRef(get, picked));
    if (boundary.length === 0) get.refuse("Select the boundary objects");
    const projection = (get.text("projection") || "normal") as NonNullable<TrimSheetParams["projection"]>;
    const point = get.point("point") ?? get.refuse("Specify a point in the region");
    return {
      type: "trimSheet",
      params: {
        ...(body ? { body } : {}),
        boundary,
        ...(projection !== "normal" ? { projection, ...(get.on("bothSides") ? {} : { bothSides: false }) } : {}),
        ...(projection === "vector" ? { direction: get.axis("direction") ?? get.refuse("Specify the vector") } : {}),
        point,
        ...(get.text("region") === "discard" ? { region: "discard" as const } : {}),
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<TrimSheetParams>(feature);
    load.body("body", p.body);
    for (const ref of p.boundary) {
      const type = (ref as { type?: string }).type;
      if (type === "face" || type === "datum" || type === "feature" || type === "embedded" || type === "frame") load.plane("boundary", ref as never);
      else load.curves("boundary", ref as CurveRef);
    }
    load.set("projection", p.projection ?? "normal");
    load.set("bothSides", p.bothSides ?? true);
    if (p.direction) load.axis("direction", p.direction);
    load.point("point", p.point);
    load.set("region", p.region ?? "keep");
  },
};

const extendSheet: CommandDef = {
  kind: "extendSheet",
  title: "Extend Sheet",
  icon: "extendSheet",
  type: "extendSheet",
  ready: "Specify the limit, then click OK or MB2",
  defaults: () => ({ ...BASE, limit: "offset", distance: "5", shape: "naturalCurvature", edgeShape: "automatic" }),
  blocks: (state) =>
    withPreview([
      { title: "Edge", rows: [SHEET_EDGES("Select the edges of a sheet to extend")] },
      {
        title: "Limit",
        rows: [
          choice("limit", "Limit", [["offset", "Offset"], ["untilSelected", "Until Selected"]]),
          state.values.limit === "untilSelected"
            ? step("tool", "Select Face or Plane", "Select the face or the plane to extend to", ["face", "datumPlane", "planeFeature"], { multiple: true })
            : number("distance", "Distance", "mm"),
        ],
      },
      {
        title: "Settings",
        rows: [
          choice("shape", "Surface Extension Shape", [["naturalCurvature", "Natural Curvature"], ["tangent", "Tangent"]]),
          choice("edgeShape", "Edge Extension Shape", [["automatic", "Automatic"], ["tangent", "Tangent"], ["orthogonal", "Orthogonal"]]),
        ],
      },
    ]),
  params(get) {
    const { names, body } = get.entities("edges");
    if (names.length === 0) get.refuse("Select the edges to extend");
    const edgeShape = get.text("edgeShape");
    const common = {
      edges: names,
      ...(body ? { body } : {}),
      ...(get.text("shape") === "tangent" ? { shape: "tangent" as const } : {}),
      ...(edgeShape === "tangent" || edgeShape === "orthogonal" ? { edgeShape } : {}),
    };
    if (get.text("limit") !== "untilSelected") return { type: "extendSheet", params: { ...common, distance: get.num("distance") } };
    const picks = get.picks("tool");
    if (picks.length === 0) return { missing: "Select the face or the plane to extend to" };
    const planes = picks.filter((picked) => picked.kind === "datumPlane" || picked.kind === "datumFeature");
    if (planes.length > 0 && picks.length > 1) get.refuse("Select one plane, or faces");
    if (planes[0]) return { type: "extendSheet", params: { ...common, limit: "untilSelected", tool: { plane: planeRef(get.context, planes[0]) } } };
    const tool = get.entities("tool");
    return { type: "extendSheet", params: { ...common, limit: "untilSelected", tool: { faces: tool.names, ...(tool.body ? { body: tool.body } : {}) } } };
  },
  load(feature, load) {
    const p = paramsOf<P<"extendSheet">>(feature);
    load.entities("edges", "edge", p.edges, p.body);
    load.set("shape", p.shape ?? "naturalCurvature");
    load.set("edgeShape", p.edgeShape ?? "automatic");
    if (p.limit === "untilSelected") {
      load.set("limit", "untilSelected");
      if ("plane" in p.tool) load.plane("tool", p.tool.plane as never);
      else load.entities("tool", "face", p.tool.faces, p.tool.body);
    } else {
      load.set("limit", "offset");
      load.num("distance", p.distance);
    }
  },
};

// Set 1 keeps the ids of a single set, `faces`, `distance` and `reverse`, which the handles drive.
const offsetIds = (k: number) => (k === 0 ? { faces: "faces", distance: "distance", reverse: "reverse" } : { faces: `faces.${k}`, distance: `distance.${k}`, reverse: `reverse.${k}` });
const offsetCount = (state: CommandState) => Math.max(1, Number(state.values.offsetSets ?? "1"));

const offsetSurface: CommandDef = {
  kind: "offsetSurface",
  title: "Offset Surface",
  icon: "offsetSurface",
  type: "offsetSurface",
  ready: "Specify the offset, then click OK or MB2",
  defaults: () => ({ ...BASE, distance: "5", offsetSets: "1", offsetSet: "0", output: "all", partial: "" }),
  blocks: (state) => {
    const count = offsetCount(state);
    const active = Math.min(count - 1, Number(state.values.offsetSet ?? "0"));
    const ids = offsetIds(active);
    const items = Array.from({ length: count }, (_, k) => ({
      text: `Offset ${k + 1}  (${(state.picks[offsetIds(k).faces] ?? []).length} faces, ${state.values[offsetIds(k).distance] ?? ""} mm)`,
      active: k === active,
      select: `offsetSet:${k}`,
      ...(count > 1 ? { remove: `removeOffsetSet:${k}` } : {}),
    }));
    return withPreview([
      {
        title: "Face",
        rows: [
          FACES(ids.faces, `Select the faces of offset ${active + 1}`),
          number(ids.distance, `Offset ${active + 1}`, "mm", "nonZero"),
          toggle(ids.reverse),
          { row: "action", id: "addOffsetSet", label: "Add New Set" },
          ...(count > 1 ? [{ row: "list" as const, label: "List", items }] : []),
        ],
      },
      // A feature being edited is one feature whichever way it was made.
      {
        title: "Feature Output",
        rows: [
          state.editing === null
            ? choice("output", "Feature Output", [
                ["all", "One Feature for All Faces"],
                ["each", "One Feature for Each Face"],
              ])
            : fixed("Feature Output", "One Feature for All Faces"),
        ],
      },
      { title: "Partial Result", rows: [check("partial", "Enable Partial Offset")] },
    ]);
  },
  action(state, id) {
    const count = offsetCount(state);
    if (id === "addOffsetSet") {
      const ids = offsetIds(count);
      return { ...state, values: { ...state.values, offsetSets: String(count + 1), offsetSet: String(count), [ids.distance]: state.values.distance ?? "5", [ids.reverse]: "" }, step: ids.faces };
    }
    if (id.startsWith("offsetSet:")) {
      const k = Number(id.slice("offsetSet:".length));
      return { ...state, values: { ...state.values, offsetSet: String(k) }, step: offsetIds(k).faces };
    }
    if (id.startsWith("removeOffsetSet:") && count > 1) {
      const gone = Number(id.slice("removeOffsetSet:".length));
      const picks = { ...state.picks };
      const values = { ...state.values };
      for (let k = gone; k < count - 1; k++) {
        const to = offsetIds(k);
        const from = offsetIds(k + 1);
        picks[to.faces] = state.picks[from.faces] ?? [];
        values[to.distance] = state.values[from.distance] ?? "";
        values[to.reverse] = state.values[from.reverse] ?? "";
      }
      const last = offsetIds(count - 1);
      delete picks[last.faces];
      delete values[last.distance];
      delete values[last.reverse];
      return { ...state, values: { ...values, offsetSets: String(count - 1), offsetSet: "0" }, picks, step: "faces" };
    }
    return state;
  },
  params(get) {
    const count = offsetCount(get.state);
    const sets: { faces: string[]; distance: Value }[] = [];
    let owner: string | undefined;
    for (let k = 0; k < count; k++) {
      const ids = offsetIds(k);
      const { names, body } = get.entities(ids.faces);
      if (names.length === 0) {
        if (k === 0) get.refuse("Select the faces to offset");
        return { missing: `Select the faces of offset ${k + 1}` };
      }
      if (k > 0 && body !== owner) get.refuse("Select the faces of every set on one body");
      owner = body;
      sets.push({ faces: names, distance: signed(get.num(ids.distance), get.on(ids.reverse)) });
    }
    const body = { ...(owner ? { body: owner } : {}), ...(get.on("partial") ? { partial: true } : {}) };
    const params = count === 1 ? { ...sets[0]!, ...body } : { sets, ...body };
    const faces = sets.flatMap((set) => set.faces.map((face) => ({ faces: [face], distance: set.distance, ...body })));
    if (get.state.editing === null && get.state.values.output === "each" && faces.length > 1) return { type: "offsetSurface", params, each: faces };
    return { type: "offsetSurface", params };
  },
  load(feature, load) {
    const p = paramsOf<P<"offsetSurface">>(feature);
    const sets = p.sets ?? [{ faces: p.faces ?? [], distance: p.distance ?? 0 }];
    load.set("offsetSets", String(sets.length));
    load.set("offsetSet", "0");
    load.set("partial", p.partial ?? false);
    sets.forEach((set, k) => {
      const ids = offsetIds(k);
      load.entities(ids.faces, "face", set.faces, p.body);
      const { value, reverse } = unsigned(set.distance);
      load.num(ids.distance, value);
      load.set(ids.reverse, reverse);
    });
  },
};

const VARIABLE_POINTS = ["A", "B", "C", "D"] as const;
const VARIABLE_CORNERS: [number, number][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

const variableOffset: CommandDef = {
  kind: "variableOffset",
  title: "Variable Offset",
  icon: "variableOffset",
  type: "variableOffset",
  ready: "Specify the offsets at the four points, then click OK or MB2",
  defaults: () => ({
    ...BASE,
    applyAll: "",
    method: "cubic",
    ...Object.fromEntries(VARIABLE_POINTS.flatMap((name, k) => [[`offset${name}`, "5"], [`u${name}`, String(VARIABLE_CORNERS[k]![0])], [`v${name}`, String(VARIABLE_CORNERS[k]![1])]])),
  }),
  blocks: (state) =>
    withPreview([
      { title: "Faces to Offset", rows: [step("faces", "Select Face", "Select the face to offset", ["face"], { intent: "face", rule: "single" })] },
      {
        title: "Offset",
        rows: [
          check("applyAll", "Apply to All"),
          ...(state.values.applyAll === "true" ? [number("offsetA", "Offset", "mm", "any")] : VARIABLE_POINTS.map((name) => number(`offset${name}`, `Offset ${name}`, "mm", "any"))),
        ],
      },
      { title: "Points", rows: VARIABLE_POINTS.flatMap((name) => [number(`u${name}`, `${name} U`, "", "nonNegative"), number(`v${name}`, `${name} V`, "", "nonNegative")]) },
      { title: "Settings", rows: [choice("method", "Method", [["cubic", "Cubic"], ["linear", "Linear"]])] },
    ]),
  params(get) {
    const { names, body } = get.entities("faces");
    if (names.length === 0) get.refuse("Select the face to offset");
    if (names.length > 1) get.refuse("Select one face");
    const all = get.on("applyAll");
    const offsets = VARIABLE_POINTS.map((name) => get.num(all ? "offsetA" : `offset${name}`));
    const points = VARIABLE_POINTS.map((name) => [get.value(`u${name}`), get.value(`v${name}`)] as [number, number]);
    if (points.some(([u, v]) => u > 1 || v > 1)) get.refuse("Place each point at U and V from 0 to 1");
    const corners = points.every(([u, v], k) => u === VARIABLE_CORNERS[k]![0] && v === VARIABLE_CORNERS[k]![1]);
    return {
      type: "variableOffset",
      params: {
        faces: names,
        ...(body ? { body } : {}),
        offsetA: offsets[0]!,
        offsetB: offsets[1]!,
        offsetC: offsets[2]!,
        offsetD: offsets[3]!,
        ...(corners ? {} : { locations: points }),
        ...(get.text("method") === "linear" ? { method: "linear" as const } : {}),
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<P<"variableOffset">>(feature);
    load.entities("faces", "face", p.faces, p.body);
    const offsets = [p.offsetA, p.offsetB, p.offsetC, p.offsetD];
    VARIABLE_POINTS.forEach((name, k) => {
      load.num(`offset${name}`, offsets[k]);
      const [u, v] = p.locations?.[k] ?? VARIABLE_CORNERS[k]!;
      load.num(`u${name}`, u);
      load.num(`v${name}`, v);
    });
    load.set("applyAll", false);
    load.set("method", p.method ?? "cubic");
  },
};

const panelIds = (k: number) => ({ point: `regionPoint.${k}`, role: `regionRole.${k}`, offset: `regionOffset.${k}` });
const panelCount = (state: CommandState) => Math.max(1, Number(state.values.regionSets ?? "1"));

type PanelRegion = NonNullable<P<"variableOffsetFace">["regions"]>[number];

const variableOffsetFace: CommandDef = {
  kind: "variableOffsetFace",
  title: "Variable Offset Face",
  icon: "variableOffsetFace",
  type: "variableOffsetFace",
  ready: "Specify the regions, then click OK or MB2",
  defaults: () => ({ ...BASE, offset: "0", reverse: "", regionSets: "1", regionSet: "0", "regionRole.0": "offset", "regionOffset.0": "5", continuity: "g0", output: "newBody" }),
  blocks: (state) => {
    const count = panelCount(state);
    const active = Math.min(count - 1, Number(state.values.regionSet ?? "0"));
    const ids = panelIds(active);
    const items = Array.from({ length: count }, (_, k) => ({
      text: `Region ${k + 1}  (${state.values[panelIds(k).role] === "bridge" ? "Bridge" : `${state.values[panelIds(k).offset] ?? ""} mm`})`,
      active: k === active,
      select: `regionSet:${k}`,
      ...(count > 1 ? { remove: `removeRegionSet:${k}` } : {}),
    }));
    return withPreview([
      { title: "Type", rows: [fixed("Type", "Panel")] },
      { title: "Face", rows: [step("faces", "Select Face", "Select the face to offset", ["face"], { intent: "face", rule: "single" }), toggle("reverse")] },
      {
        title: "Region Boundary",
        rows: [
          step("boundary", "Select Curve", "Select the curves that split the face into regions", [...CURVE_ACCEPTS, "wireCurve", "sketch", "curve"], { multiple: true, intent: "curve", rule: "infer" }),
          fixed("Projection Direction", "Normal to Face"),
        ],
      },
      {
        title: "Region",
        rows: [
          number("offset", "Offset", "mm", "any"),
          point(ids.point, { label: "Select Region", cue: `Click the face inside region ${active + 1}`, onFaces: true, optional: count === 1 }),
          choice(ids.role, "Role", [["offset", "Offset"], ["bridge", "Bridge"]]),
          ...(state.values[ids.role] === "bridge" ? [] : [number(ids.offset, `Offset ${active + 1}`, "mm", "any")]),
          { row: "action", id: "addRegionSet", label: "Add New Set" },
          ...(count > 1 ? [{ row: "list" as const, label: "List", items }] : []),
        ],
      },
      { title: "Bridge", rows: [choice("continuity", "Continuity", [["g0", "Connected (G0)"], ["g1", "Tangent (G1)"]])] },
      { title: "Body Output", rows: [choice("output", "Body Output", [["newBody", "Offset as New Body"], ["original", "Offset Original Body"]])] },
    ]);
  },
  action(state, id) {
    const count = panelCount(state);
    if (id === "addRegionSet") {
      const ids = panelIds(count);
      return { ...state, values: { ...state.values, regionSets: String(count + 1), regionSet: String(count), [ids.role]: "offset", [ids.offset]: "5" }, step: ids.point };
    }
    if (id.startsWith("regionSet:")) {
      const k = Number(id.slice("regionSet:".length));
      return { ...state, values: { ...state.values, regionSet: String(k) }, step: panelIds(k).point };
    }
    if (id.startsWith("removeRegionSet:") && count > 1) {
      const gone = Number(id.slice("removeRegionSet:".length));
      const picks = { ...state.picks };
      const values = { ...state.values };
      const keys = (ids: ReturnType<typeof panelIds>) => [ids.role, ids.offset, `${ids.point}.type`];
      for (let k = gone; k < count - 1; k++) {
        const to = panelIds(k);
        const from = panelIds(k + 1);
        picks[to.point] = state.picks[from.point] ?? [];
        keys(to).forEach((key, n) => (values[key] = state.values[keys(from)[n]!] ?? ""));
      }
      const last = panelIds(count - 1);
      delete picks[last.point];
      for (const key of keys(last)) delete values[key];
      return { ...state, values: { ...values, regionSets: String(count - 1), regionSet: "0" }, picks, step: panelIds(0).point };
    }
    return state;
  },
  params(get) {
    const { names, body } = get.entities("faces");
    if (names.length === 0) get.refuse("Select the face to offset");
    if (names.length > 1) get.refuse("Select one face");
    const boundary = get.curves("boundary");
    if (boundary.length === 0) get.refuse("Select the curves that split the face into regions");
    const regions: PanelRegion[] = [];
    const count = panelCount(get.state);
    for (let k = 0; k < count; k++) {
      const ids = panelIds(k);
      const at = get.point(ids.point);
      if (!at) {
        if (count === 1) break;
        return { missing: `Specify a point in region ${k + 1}` };
      }
      regions.push(get.text(ids.role) === "bridge" ? { point: at, bridge: true } : { point: at, offset: get.num(ids.offset) });
    }
    return {
      type: "variableOffsetFace",
      params: {
        faces: names,
        ...(body ? { body } : {}),
        boundary,
        ...(get.value("offset") !== 0 ? { offset: get.num("offset") } : {}),
        ...(regions.length > 0 ? { regions } : {}),
        ...(get.on("reverse") ? { reverse: true } : {}),
        ...(get.text("continuity") === "g1" ? { continuity: "g1" as const } : {}),
        ...(get.text("output") === "original" ? { output: "original" as const } : {}),
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<P<"variableOffsetFace">>(feature);
    load.entities("faces", "face", p.faces, p.body);
    load.curves("boundary", p.boundary);
    load.num("offset", p.offset ?? 0);
    load.set("reverse", p.reverse ?? false);
    const regions = p.regions ?? [];
    load.set("regionSets", String(Math.max(1, regions.length)));
    load.set("regionSet", "0");
    regions.forEach((region, k) => {
      const ids = panelIds(k);
      load.point(ids.point, region.point);
      load.set(ids.role, region.bridge ? "bridge" : "offset");
      load.num(ids.offset, region.bridge ? 5 : region.offset);
    });
    load.set("continuity", p.continuity ?? "g0");
    load.set("output", p.output ?? "newBody");
  },
};

const unsew: CommandDef = {
  kind: "unsew",
  title: "Unsew",
  icon: "unsew",
  type: "unsew",
  ready: "Click OK or MB2: each piece that comes apart becomes a sheet body",
  defaults: () => ({ ...BASE, type: "edge" }),
  blocks: (state) =>
    withPreview([
      { title: "Type", rows: [choice("type", "Type", [["edge", "Edge"], ["face", "Face"]])] },
      state.values.type === "face"
        ? { title: "Faces to Unsew", rows: [FACES("faces", "Select the faces to unsew from the body")] }
        : { title: "Edges to Unsew", rows: [SHEET_EDGES("Select the shared edges to unsew along")] },
    ]),
  params(get) {
    const byFaces = get.text("type") === "face";
    const { names, body } = get.entities(byFaces ? "faces" : "edges");
    if (names.length === 0) get.refuse(byFaces ? "Select the faces to unsew" : "Select the edges to unsew along");
    return { type: "unsew", params: byFaces ? { type: "face", faces: names, ...(body ? { body } : {}) } : { edges: names, ...(body ? { body } : {}) } };
  },
  load(feature, load) {
    const p = paramsOf<P<"unsew">>(feature);
    load.set("type", p.type ?? "edge");
    if (p.type === "face") load.entities("faces", "face", p.faces, p.body);
    else load.entities("edges", "edge", p.edges, p.body);
  },
};

const untrim: CommandDef = {
  kind: "untrim",
  title: "Untrim",
  icon: "untrim",
  type: "untrim",
  ready: "Click OK or MB2: each face becomes a sheet on the whole of its surface",
  defaults: () => ({ ...BASE }),
  blocks: () => withPreview([{ title: "Face", rows: [FACES("faces", "Select faces to untrim")] }]),
  params(get) {
    const { names, body } = get.entities("faces");
    if (names.length === 0) get.refuse("Select the faces to untrim");
    return { type: "untrim", params: { faces: names, ...(body ? { body } : {}) } };
  },
  load: (feature, load) => loadFaces(load, paramsOf<P<"untrim">>(feature)),
};

type TrimAndExtendParams = P<"trimAndExtend">;

/** A side of a trim and extend from a step: its edges, or its faces, with Reverse Direction. */
function trimSide(get: Getter, id: string, reverse: boolean): TrimAndExtendParams["target"] {
  const kinds = new Set(get.picks(id).map((picked) => picked.kind));
  if (kinds.has("edge") && kinds.has("face")) get.refuse("Select edges or faces of one sheet, not both");
  const { names, body } = get.entities(id);
  if (names.length === 0) get.refuse(id === "target" ? "Select the target face or edges" : "Select the tool face or edges");
  return { ...(kinds.has("edge") ? { edges: names } : { faces: names }), ...(body ? { body } : {}), ...(reverse ? { reverse: true } : {}) };
}

function loadTrimSide(load: Loader, id: string, side: TrimAndExtendParams["tool"]): void {
  if ("plane" in side) load.plane(id, side.plane as never);
  else if (side.edges) load.entities(id, "edge", side.edges, side.body);
  else load.entities(id, "face", side.faces, side.body);
  load.set(`${id}.reverse`, side.reverse ?? false);
}

const trimAndExtend: CommandDef = {
  kind: "trimAndExtend",
  title: "Trim and Extend",
  icon: "trimAndExtend",
  type: "trimAndExtend",
  ready: "Click OK or MB2",
  defaults: () => ({ ...BASE, type: "untilSelected", shape: "naturalCurvature" }),
  blocks(state) {
    const corner = state.values.type === "makeCorner";
    return withPreview([
      { title: "Type", rows: [choice("type", "Type", [["untilSelected", "Until Selected"], ["makeCorner", "Make Corner"]])] },
      { title: "Target", rows: [step("target", "Select Face or Edge", "Select the edges of a sheet to extend, or its faces to trim", ["edge", "face"], { multiple: true }), ...(corner ? [toggle("target.reverse")] : [])] },
      {
        title: "Tool",
        rows: [
          step("tool", "Select Face or Edge", corner ? "Select the edges or the faces of the other sheet" : "Select the faces or edges that limit the target, or a plane", corner ? ["edge", "face"] : ["edge", "face", "datumPlane", "planeFeature"], { multiple: true }),
          toggle("tool.reverse"),
        ],
      },
      { title: "Settings", rows: [choice("shape", "Surface Extension Shape", [["naturalCurvature", "Natural Curvature"], ["tangent", "Tangent"]])] },
    ]);
  },
  params(get) {
    const corner = get.text("type") === "makeCorner";
    const target = trimSide(get, "target", corner && get.on("target.reverse"));
    const picks = get.picks("tool");
    const planes = picks.filter((picked) => picked.kind === "datumPlane" || picked.kind === "datumFeature");
    if (planes.length > 0 && picks.length > 1) get.refuse("Select one plane, or faces or edges, as the tool");
    const reverse = get.on("tool.reverse");
    const tool = planes[0] && !corner ? { plane: planeRef(get.context, planes[0]), ...(reverse ? { reverse: true } : {}) } : trimSide(get, "tool", reverse);
    return {
      type: "trimAndExtend",
      params: { ...(corner ? { type: "makeCorner" as const } : {}), target, tool, ...(get.text("shape") === "tangent" ? { shape: "tangent" as const } : {}) },
    };
  },
  load(feature, load) {
    const p = paramsOf<TrimAndExtendParams>(feature);
    load.set("type", p.type ?? "untilSelected");
    loadTrimSide(load, "target", p.target);
    loadTrimSide(load, "tool", p.tool);
    load.set("shape", p.shape ?? "naturalCurvature");
  },
};

const patch: CommandDef = {
  kind: "patch",
  title: "Patch",
  icon: "patch",
  type: "patch",
  ready: "Click OK or MB2: the region inside the open edges of the tool is replaced by the tool",
  defaults: () => ({ ...BASE, tolerance: "0.01" }),
  blocks: () =>
    withPreview([
      { title: "Target", rows: [step("target", "Select Body", "Select the solid or sheet body to patch", ["body"])] },
      { title: "Tool", rows: [step("tool", "Select Sheet Body", "Select the sheet whose open edges lie on the target", ["body"])] },
      { title: "Target Region to Remove", rows: [toggle("reverse")] },
      { title: "Settings", rows: [number("tolerance", "Tolerance", "mm")] },
    ]),
  params(get) {
    const target = get.body("target") ?? get.refuse("Select the target body");
    const tool = get.body("tool") ?? get.refuse("Select the tool sheet");
    if (tool === target) get.refuse("The tool cannot also be the target");
    const tolerance = get.value("tolerance");
    return { type: "patch", params: { target, tool, ...(get.on("reverse") ? { reverse: true } : {}), ...(tolerance !== 0.01 ? { tolerance } : {}) } };
  },
  load(feature, load) {
    const p = paramsOf<P<"patch">>(feature);
    load.body("target", p.target);
    load.body("tool", p.tool);
    load.set("reverse", p.reverse ?? false);
    load.num("tolerance", p.tolerance ?? 0.01);
  },
};

const sectionStep = (id: string, label: string, cue: string, points: Accept[] = []): Row =>
  step(id, label, cue, [...CURVE_ACCEPTS, "wireCurve", "sketch", "curve", ...points], { multiple: true, intent: "curve", rule: "infer" });
const POINT_KINDS = new Set(["vertex", "sketchPoint", "pointFeature", "datumFeature", "wireVertex", "location", "embeddedPoint"]);
/** A set of one point: a point section. */
const pointSet = (state: CommandState, id: string): boolean => {
  const picks = state.picks[id] ?? [];
  return picks.length === 1 && POINT_KINDS.has(picks[0]!.kind);
};
const oneOrList = (list: CurveRef[]): CurveRef | CurveRef[] => (list.length === 1 ? list[0]! : list);

/** The names a list of sets of curves keeps its state and its actions under. */
interface SetNames {
  count: string;
  active: string;
  noun: string;
  add: string;
  select: string;
  remove: string;
}
const SECTION_SETS: SetNames = { count: "sections", active: "section", noun: "Section", add: "addSection", select: "section:", remove: "removeSection:" };
const setCount = (state: CommandState, names: SetNames, least: number): number => Math.max(least, Number(state.values[names.count] ?? String(least)));

/** The rows of a list of sets of curves, or of one point with `points`: the active one takes the selection. */
function setList(state: CommandState, least: number, names: SetNames = SECTION_SETS, points: Accept[] = []): Row[] {
  const count = setCount(state, names, least);
  const active = Math.min(count - 1, Number(state.values[names.active] ?? "0"));
  const items = Array.from({ length: count }, (_, k) => ({
    text: `${names.noun} ${k + 1}  (${pointSet(state, `${names.count}.${k}`) ? "point" : `${(state.picks[`${names.count}.${k}`] ?? []).length} curves`})`,
    active: k === active,
    select: `${names.select}${k}`,
    ...(count > least ? { remove: `${names.remove}${k}` } : {}),
  }));
  return [
    points.length > 0
      ? sectionStep(`${names.count}.${active}`, `Select Curve or Point (${names.noun} ${active + 1})`, `Select the curves of ${names.noun.toLowerCase()} ${active + 1}, or a point first or last`, points)
      : sectionStep(`${names.count}.${active}`, `Select Curves (${names.noun} ${active + 1})`, `Select the curves of ${names.noun.toLowerCase()} ${active + 1}`),
    { row: "action", id: names.add, label: "Add New Set" },
    { row: "list", label: "List", items },
  ];
}

function setListAction(state: CommandState, id: string, least: number, names: SetNames = SECTION_SETS): CommandState {
  const count = setCount(state, names, least);
  if (id === names.add) return { ...state, values: { ...state.values, [names.count]: String(count + 1), [names.active]: String(count) }, step: `${names.count}.${count}` };
  if (id.startsWith(names.select)) {
    const k = id.slice(names.select.length);
    return { ...state, values: { ...state.values, [names.active]: k }, step: `${names.count}.${k}` };
  }
  if (id.startsWith(names.remove) && count > least) {
    const gone = Number(id.slice(names.remove.length));
    const picks = { ...state.picks };
    for (let k = gone; k < count; k++) picks[`${names.count}.${k}`] = state.picks[`${names.count}.${k + 1}`] ?? [];
    delete picks[`${names.count}.${count - 1}`];
    return { ...state, values: { ...state.values, [names.count]: String(count - 1), [names.active]: "0" }, picks, step: `${names.count}.0` };
  }
  return state;
}
const sectionList = (state: CommandState, least: number): Row[] => setList(state, least);
const sectionListAction = (state: CommandState, id: string, least: number): CommandState => setListAction(state, id, least);
// The curves of each set, or what to select while a set is left empty.
function setsOf(get: Getter, least: number, names: SetNames): CurveRef[][] | { missing: string } {
  const sets = Array.from({ length: setCount(get.state, names, least) }, (_, k) => get.curves(`${names.count}.${k}`));
  const empty = sets.findIndex((list) => list.length === 0);
  return empty < 0 ? sets : { missing: `Select the curves of ${names.noun.toLowerCase()} ${empty + 1}` };
}

const sectionsOf = (get: Getter, least: number) => setsOf(get, least, SECTION_SETS);
const BODY_TYPE: Block = { title: "Settings", rows: [choice("bodyType", "Body Type", [["solid", "Solid"], ["sheet", "Sheet"]])] };
const bodyTypeOf = (get: Getter) => (get.text("bodyType") === "sheet" ? { bodyType: "sheet" as const } : {});

const TC_ALIGNMENTS: [string, string][] = [
  ["automatic", "Parameter"],
  ["byPoints", "By Points"],
  ["arcLength", "Arc Length"],
  ["distance", "Distance"],
  ["angle", "Angle"],
  ["spine", "Spine Curve"],
];
const TC_FLOWS: [ThroughCurvesFlow, string][] = [
  ["notSpecified", "Not Specified"],
  ["isoparametric", "Isoparametric"],
  ["perpendicular", "Perpendicular"],
  ["adjacentEdges", "Adjacent Edges"],
];
const POINT_ACCEPTS: Accept[] = ["sketchPoint", "pointFeature", "wireVertex", "vertex"];
const TC_CONSTRUCTIONS: [string, string][] = [
  ["normal", "Normal"],
  ["splinePoints", "Spline Points"],
  ["simple", "Simple"],
];
const preserveShapeRow = check("preserveShape", "Preserve Shape");

/** The Section Template of the Simple construction: none, or the rank of a curve section among the curve sections, labelled by its row in the list. */
function tcTemplateRow(state: CommandState): Row {
  const count = setCount(state, SECTION_SETS, 1);
  const curves = Array.from({ length: count }, (_, k) => k).filter((k) => !(count > 1 && pointSet(state, `sections.${k}`)));
  return choice("sectionTemplate", "Section Template", [["none", "None"], ...curves.map((k, rank): [string, string] => [String(rank), `Section ${k + 1}`])]);
}

/** Whether the ends of a Through Curves surface can hold a continuity: not when ruled, square to the ends or closed in V. */
const tcEndsFree = (values: Record<string, string | undefined>): boolean => values.ruled !== "true" && values.normalToEnds !== "true" && values.closedV !== "true";

function tcContinuityRows(state: CommandState): Row[] {
  const first = state.values.firstContinuity ?? "G0";
  const all = state.values.applyAll === "true";
  const last = all ? first : (state.values.lastContinuity ?? "G0");
  return [
    check("applyAll", "Apply to All"),
    choice("firstContinuity", "First Section", CONTINUITIES),
    ...(first !== "G0" ? [step("firstFaces", "Select Face (First Section)", "Select the faces the first section leaves", ["face"], { multiple: true, intent: "face", rule: "single" })] : []),
    ...(all ? [] : [choice("lastContinuity", "Last Section", CONTINUITIES)]),
    ...(last !== "G0" ? [step("lastFaces", "Select Face (Last Section)", "Select the faces the last section arrives on", ["face"], { multiple: true, intent: "face", rule: "single" })] : []),
    ...(first !== "G0" || last !== "G0" ? [choice("flow", "Flow Direction", TC_FLOWS)] : []),
  ];
}

function tcAlignmentRows(state: CommandState): Row[] {
  const rows: Row[] = [choice("alignment", "Alignment", TC_ALIGNMENTS)];
  const active = Number(state.values.section ?? "0");
  switch (state.values.alignment) {
    case "byPoints":
      return [
        preserveShapeRow,
        ...rows,
        step(`alignPoints.${active}`, `Specify Point (Section ${active + 1})`, `Optionally, select the points matched in order on section ${active + 1}`, POINT_ACCEPTS, {
          multiple: true,
          intent: "point",
          rule: "sketchPoints",
          optional: true,
        }),
      ];
    case "distance":
      return [...rows, vector("alignVector"), toggle("alignVector.reverse")];
    case "angle":
      return [...rows, vector("alignVector", { label: "Specify Axis" }), toggle("alignVector.reverse"), point("alignPoint", { optional: true, label: "Specify Point" })];
    case "spine":
      return [...rows, guideStep("spine", "Select Spine Curve", "Select the spine the planes of the alignment stay square to", false)];
    default:
      return [preserveShapeRow, ...rows];
  }
}

const throughCurves: CommandDef = {
  kind: "throughCurves",
  title: "Through Curves",
  icon: "throughCurves",
  type: "throughCurves",
  ready: "Add sections in order, then click OK or MB2",
  defaults: () => ({
    ...BASE,
    sections: "2",
    section: "0",
    firstContinuity: "G0",
    lastContinuity: "G0",
    flow: "notSpecified",
    alignment: "automatic",
    preserveShape: "true",
    patchType: "multiple",
    construction: "normal",
    sectionTemplate: "none",
    rebuild: "none",
    rebuildDegree: "3",
    rebuildSegments: "10",
    toleranceG0: "0.01",
    toleranceG1: "0.5",
    bodyType: "solid",
    boolean: "none",
  }),
  blocks(state, context) {
    const ruled = state.values.ruled === "true";
    const active = Number(state.values.section ?? "0");
    const rebuild = state.values.rebuild;
    const normalBuild = ruled || (state.values.construction ?? "normal") === "normal";
    return withPreview([
      {
        title: "Sections",
        rows: [
          ...setList(state, 1, SECTION_SETS, POINT_ACCEPTS),
          step(`origin.${active}`, t("Specify Origin Curve (Section {n})", { n: active + 1 }), `Optionally, select the curve section ${active + 1} starts from`, [...CURVE_ACCEPTS, "wireCurve", "curve"], {
            intent: "curve",
            rule: "single",
            optional: true,
          }),
        ],
      },
      ...(tcEndsFree(state.values) ? [{ title: "Continuity", rows: tcContinuityRows(state) }] : []),
      { title: "Alignment", rows: tcAlignmentRows(state) },
      {
        title: "Output Surface Options",
        rows: [
          choice("patchType", "Patch Type", [
            ["multiple", "Multiple"],
            ["single", "Single"],
            ["matchString", "Match String"],
          ]),
          check("closedV", "Closed in V"),
          check("ruled", "Ruled: straight between sections"),
          ...(ruled ? [] : [check("normalToEnds", "Normal to End Sections")]),
          ...(ruled ? [] : [choice("construction", "Construction", TC_CONSTRUCTIONS)]),
          ...(!ruled && state.values.construction === "simple" ? [tcTemplateRow(state)] : []),
        ],
      },
      booleanBlock(state, context, false),
      {
        title: "Settings",
        rows: [
          choice("bodyType", "Body Type", [
            ["solid", "Solid"],
            ["sheet", "Sheet"],
          ]),
          check("splitOutput", "Split Output along Boundary Curves"),
          ...(normalBuild
            ? [
                choice("rebuild", "Rebuild", [
                  ["none", "None"],
                  ["degree", "Degree and Tolerance"],
                  ["autoFit", "Auto Fit"],
                ]),
                ...(rebuild === "degree" ? [number("rebuildDegree", "Degree", "")] : []),
                ...(rebuild === "autoFit" ? [number("rebuildDegree", "Maximum Degree", ""), number("rebuildSegments", "Maximum Segments", "")] : []),
              ]
            : []),
          number("toleranceG0", "G0 (Position)", "mm"),
          number("toleranceG1", "G1 (Tangent)", "deg"),
        ],
      },
    ]);
  },
  action: (state, id) => sectionListAction(state, id, 1),
  params(get) {
    const count = setCount(get.state, SECTION_SETS, 1);
    const isPoint = (k: number) => count > 1 && pointSet(get.state, `sections.${k}`);
    const startPoint = isPoint(0) ? get.points("sections.0")[0] : undefined;
    const endPoint = isPoint(count - 1) ? get.points(`sections.${count - 1}`)[0] : undefined;
    const indexes = Array.from({ length: count }, (_, k) => k).filter((k) => !(k === 0 && startPoint) && !(k === count - 1 && endPoint));
    if (indexes.some(isPoint)) get.refuse("A point can only be the first or the last section");
    const empty = indexes.find((k) => get.curves(`sections.${k}`).length === 0);
    if (empty !== undefined) return { missing: `Select the curves of section ${empty + 1}` };
    const sections = indexes.map((k) => get.curves(`sections.${k}`));
    if (sections.length === 0) return { missing: "Select the curves of a section" };
    if (sections.length + (startPoint ? 1 : 0) + (endPoint ? 1 : 0) < 2) return { missing: "Add a second section, or a point before or after it" };
    const ruled = get.on("ruled");
    const normalToEnds = !ruled && get.on("normalToEnds");
    const closedV = get.on("closedV");
    const free = !ruled && !normalToEnds && !closedV;
    const first = free ? continuityOf(get, "firstContinuity", "G0") : undefined;
    const last = free ? (get.on("applyAll") ? first : continuityOf(get, "lastContinuity", "G0")) : undefined;
    const faces = (id: string, which: string): string[] => {
      const picked = get.entities(id).names;
      if (picked.length === 0) get.refuse(`Select the faces of the ${which} section`);
      return picked;
    };
    const flow = get.text("flow") as ThroughCurvesFlow;
    const flowOf = (key: "firstFlow" | "lastFlow"): Partial<P<"throughCurves">> => (!flow || flow === "notSpecified" ? {} : key === "firstFlow" ? { firstFlow: flow } : { lastFlow: flow });
    const ends: Partial<P<"throughCurves">> = {
      ...(first ? { firstContinuity: first, firstFaces: faces("firstFaces", "first"), ...flowOf("firstFlow") } : {}),
      ...(last ? { lastContinuity: last, lastFaces: faces("lastFaces", "last"), ...flowOf("lastFlow") } : {}),
    };
    const alignment = get.text("alignment") as ThroughCurvesAlignment;
    const aligned = (): Partial<P<"throughCurves">> => {
      switch (alignment) {
        case "byPoints": {
          const picks = indexes.map((k) => get.points(`alignPoints.${k}`));
          return picks.some((list) => list.length > 0) ? { alignment, alignPoints: picks } : { alignment };
        }
        case "arcLength":
          return { alignment };
        case "distance":
          return { alignment, alignVector: get.axis("alignVector") ?? get.refuse("Specify the vector of the alignment") };
        case "angle":
          return { alignment, alignVector: placedAxis(get, "alignVector", "alignPoint") ?? get.refuse("Specify the axis of the alignment") };
        case "spine": {
          const spine = get.curves("spine");
          if (spine.length === 0) get.refuse("Select the spine curve");
          return { alignment, spine: oneOrList(spine) };
        }
        default:
          return {};
      }
    };
    const construction = ruled ? "normal" : get.text("construction") || "normal";
    const rebuild = construction === "normal" ? get.text("rebuild") : "none";
    const autoFit = rebuild === "autoFit";
    const preserveShape = !(alignment === "automatic" || alignment === "byPoints") || get.on("preserveShape");
    const rebuildDegree = rebuild === "degree" || autoFit ? get.value("rebuildDegree") : 0;
    if (rebuildDegree !== 0 && !(Number.isInteger(rebuildDegree) && rebuildDegree >= 1 && rebuildDegree <= 9)) get.refuse("The rebuild degree is a whole number from 1 to 9");
    const rebuildSegments = autoFit ? get.value("rebuildSegments") : 10;
    if (!(Number.isInteger(rebuildSegments) && rebuildSegments >= 1 && rebuildSegments <= 200)) get.refuse("The maximum segments are a whole number from 1 to 200");
    const origins = indexes.map((k) => get.curves(`origin.${k}`)[0] ?? null);
    const template = construction === "simple" ? Number(get.text("sectionTemplate") || "none") : NaN;
    const sectionTemplate = Number.isInteger(template) && template >= 0 && template < sections.length ? template : undefined;
    const toleranceG0 = get.value("toleranceG0");
    const toleranceG1 = get.value("toleranceG1");
    return {
      type: "throughCurves",
      params: {
        sections: sections.map(oneOrList),
        ...(startPoint ? { startPoint } : {}),
        ...(endPoint ? { endPoint } : {}),
        ...(ruled ? { ruled: true } : {}),
        ...(normalToEnds ? { normalToEnds: true } : {}),
        ...ends,
        ...aligned(),
        ...(get.text("patchType") === "single" || get.text("patchType") === "matchString" ? { patchType: get.text("patchType") as "single" | "matchString" } : {}),
        ...(preserveShape ? {} : { preserveShape: false }),
        ...(construction !== "normal" ? { construction: construction as "splinePoints" | "simple" } : {}),
        ...(sectionTemplate !== undefined ? { sectionTemplate } : {}),
        ...(closedV ? { closedV: true } : {}),
        ...(rebuildDegree !== 0 ? { rebuildDegree } : {}),
        ...(autoFit ? { rebuildAutoFit: true } : {}),
        ...(autoFit && rebuildSegments !== 10 ? { rebuildSegments } : {}),
        ...(get.on("splitOutput") ? { splitOutput: true } : {}),
        ...(origins.some((curve) => curve !== null) ? { originCurves: origins } : {}),
        ...(toleranceG0 !== 0.01 ? { toleranceG0 } : {}),
        ...(toleranceG1 !== 0.5 ? { toleranceG1 } : {}),
        ...bodyTypeOf(get),
        ...get.combination(),
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<P<"throughCurves">>(feature);
    const first = p.startPoint ? 1 : 0;
    load.set("sections", String(p.sections.length + first + (p.endPoint ? 1 : 0)));
    if (p.startPoint) load.points("sections.0", [p.startPoint]);
    p.sections.forEach((section, k) => load.curves(`sections.${k + first}`, section));
    if (p.endPoint) load.points(`sections.${p.sections.length + first}`, [p.endPoint]);
    load.set("ruled", Boolean(p.ruled));
    load.set("normalToEnds", Boolean(p.normalToEnds));
    load.set("firstContinuity", p.firstContinuity ?? "G0");
    load.set("lastContinuity", p.lastContinuity ?? "G0");
    if (p.firstFaces?.length) load.entities("firstFaces", "face", p.firstFaces);
    if (p.lastFaces?.length) load.entities("lastFaces", "face", p.lastFaces);
    load.set("flow", p.firstFlow ?? p.lastFlow ?? "notSpecified");
    load.set("alignment", p.alignment ?? "automatic");
    p.alignPoints?.forEach((list, k) => load.points(`alignPoints.${k + first}`, list));
    load.set("preserveShape", p.preserveShape ?? true);
    load.set("construction", p.construction ?? "normal");
    load.set("sectionTemplate", p.sectionTemplate === undefined ? "none" : String(p.sectionTemplate));
    if (p.alignment === "angle") loadPlacedAxis(load, "alignVector", "alignPoint", p.alignVector);
    else if (p.alignVector) load.axis("alignVector", p.alignVector);
    if (p.spine) load.curves("spine", p.spine);
    load.set("patchType", p.patchType ?? "multiple");
    load.set("closedV", Boolean(p.closedV));
    load.set("rebuild", p.rebuildDegree ? (p.rebuildAutoFit ? "autoFit" : "degree") : "none");
    load.num("rebuildDegree", p.rebuildDegree ?? 3);
    load.num("rebuildSegments", p.rebuildSegments ?? 10);
    load.set("splitOutput", Boolean(p.splitOutput));
    p.originCurves?.forEach((curve, k) => {
      if (curve) load.curves(`origin.${k + first}`, curve);
    });
    load.num("toleranceG0", p.toleranceG0 ?? 0.01);
    load.num("toleranceG1", p.toleranceG1 ?? 0.5);
    load.set("bodyType", p.bodyType ?? "solid");
    load.combination(p);
  },
};

const RULED_ALIGNMENTS: [string, string][] = [
  ["parameter", "Parameter"],
  ["byPoints", "By Points"],
  ["arcLength", "Arc Length"],
  ["distance", "Distance"],
  ["angle", "Angle"],
  ["spine", "Spine Curve"],
  ["developable", "Developable"],
];
/** The alignments the engine samples, which work to the G0 tolerance. */
const ruledSampled = (alignment: string | undefined): boolean => alignment !== undefined && alignment !== "parameter" && alignment !== "byPoints";

function ruledAlignmentRows(state: CommandState): Row[] {
  const rows: Row[] = [choice("alignment", "Alignment", RULED_ALIGNMENTS)];
  switch (state.values.alignment) {
    case "distance":
      return [...rows, vector("alignVector"), toggle("alignVector.reverse")];
    case "angle":
      return [...rows, vector("alignVector", { label: "Specify Axis" }), toggle("alignVector.reverse"), point("alignPoint", { optional: true, label: "Specify Point" })];
    case "spine":
      return [...rows, guideStep("spine", "Select Spine Curve", "Select the spine the planes of the alignment stay square to", false)];
    default:
      return rows;
  }
}

const ruled: CommandDef = {
  kind: "ruled",
  title: "Ruled",
  icon: "ruled",
  type: "ruled",
  ready: "Click OK or MB2 to rule the surface",
  defaults: () => ({ ...BASE, alignment: "parameter", toleranceG0: "0.01", bodyType: "solid", boolean: "none" }),
  blocks: (state, context) =>
    withPreview([
      { title: "Section String 1", rows: [sectionStep("section1", "Select Curve or Point", "Select the curves of the first section string, or a point", POINT_ACCEPTS)] },
      { title: "Section String 2", rows: [sectionStep("section2", "Select Curve or Point", "Select the curves of the second section string, or a point", POINT_ACCEPTS)] },
      { title: "Alignment", rows: ruledAlignmentRows(state) },
      booleanBlock(state, context, false),
      {
        title: "Settings",
        rows: [
          choice("bodyType", "Body Type", [
            ["solid", "Solid"],
            ["sheet", "Sheet"],
          ]),
          ...(ruledSampled(state.values.alignment) ? [number("toleranceG0", "G0 (Position)", "mm")] : []),
        ],
      },
    ]),
  params(get) {
    const startPoint = pointSet(get.state, "section1") ? get.points("section1")[0] : undefined;
    const endPoint = pointSet(get.state, "section2") ? get.points("section2")[0] : undefined;
    if (startPoint && endPoint) get.refuse("One section string must be curves");
    const first = startPoint ? [] : get.curves("section1");
    if (!startPoint && first.length === 0) return { missing: "Select the curves of the first section string" };
    const second = endPoint ? [] : get.curves("section2");
    if (!endPoint && second.length === 0) return { missing: "Select the curves of the second section string" };
    const alignment = get.text("alignment") as P<"ruled">["alignment"];
    const aligned = (): Partial<P<"ruled">> => {
      switch (alignment) {
        case "byPoints":
        case "arcLength":
        case "developable":
          return { alignment };
        case "distance":
          return { alignment, alignVector: get.axis("alignVector") ?? get.refuse("Specify the vector of the alignment") };
        case "angle":
          return { alignment, alignVector: placedAxis(get, "alignVector", "alignPoint") ?? get.refuse("Specify the axis of the alignment") };
        case "spine": {
          const spine = get.curves("spine");
          if (spine.length === 0) get.refuse("Select the spine curve");
          return { alignment, spine: oneOrList(spine) };
        }
        default:
          return {};
      }
    };
    const toleranceG0 = ruledSampled(alignment) ? get.value("toleranceG0") : 0.01;
    return {
      type: "ruled",
      params: {
        sections: [first, second].filter((list) => list.length > 0).map(oneOrList),
        ...(startPoint ? { startPoint } : {}),
        ...(endPoint ? { endPoint } : {}),
        ...aligned(),
        ...(toleranceG0 !== 0.01 ? { toleranceG0 } : {}),
        ...bodyTypeOf(get),
        ...get.combination(),
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<P<"ruled">>(feature);
    if (p.startPoint) load.points("section1", [p.startPoint]);
    else load.curves("section1", p.sections[0]!);
    if (p.endPoint) load.points("section2", [p.endPoint]);
    else load.curves("section2", p.sections[p.startPoint ? 0 : 1]!);
    load.set("alignment", p.alignment ?? "parameter");
    if (p.alignment === "angle") loadPlacedAxis(load, "alignVector", "alignPoint", p.alignVector);
    else if (p.alignVector) load.axis("alignVector", p.alignVector);
    if (p.spine) load.curves("spine", p.spine);
    load.num("toleranceG0", p.toleranceG0 ?? 0.01);
    load.set("bodyType", p.bodyType ?? "solid");
    load.combination(p);
  },
};

const POSITION_TANGENT: [string, string][] = [["G0", "G0 (Position)"], ["G1", "G1 (Tangent)"]];
const CONTINUITIES: [string, string][] = [...POSITION_TANGENT, ["G2", "G2 (Curvature)"]];
const continuityOf = (get: Getter, id: string, fallback: Continuity): Continuity | undefined => {
  const given = (get.text(id) || fallback) as Continuity;
  return given === fallback ? undefined : given;
};

type FillParams = P<"fillSurface">;
type FillRef = FillParams["boundary"][number];
/** A reference as text that does not depend on the order of its keys. */
const refKey = (ref: unknown): string =>
  JSON.stringify(ref, (_key, value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value));
const keptList = <T>(get: Getter, id: string): T[] => (get.text(id) ? (JSON.parse(get.text(id)) as T[]) : []);

const CONSTRAINT_FACES = (cue: string): Row => step("constraintFaces", "Select Face", cue, ["face"], { multiple: true, optional: true, intent: "face", rule: "single" });
const constraintFacesOf = (get: Getter): { constraintFaces?: string[] } => {
  const names = get.entities("constraintFaces").names;
  return names.length > 0 ? { constraintFaces: names } : {};
};

/** Each boundary reference with the continuity it holds of its own, the default otherwise. */
const boundaryEdges = (state: CommandState, context: Context): { key: string; continuity: Continuity; own: boolean }[] => {
  const own = new Map(state.values.keptContinuity ? (JSON.parse(state.values.keptContinuity) as [string, Continuity][]) : []);
  return (state.picks.boundary ?? []).map((picked) => {
    const key = refKey(curveRef(context, picked));
    const given = own.get(key);
    return { key, continuity: given ?? ((state.values.continuity || "G0") as Continuity), own: given !== undefined };
  });
};

// The dialog shows one point; the further points a feature may hold are kept and counted, not dropped.
const fillSurface: CommandDef = {
  kind: "fillSurface",
  title: "Fill Surface",
  icon: "fillSurface",
  type: "fillSurface",
  ready: "Click OK or MB2 to fill the boundary",
  defaults: () => ({ ...BASE, continuity: "G0" }),
  blocks: (state, context) => {
    const points = state.values.keptPoints ? (JSON.parse(state.values.keptPoints) as unknown[]).length : 0;
    const edges = boundaryEdges(state, context);
    const active = edges.findIndex((edge) => edge.key === state.values.activeEdge);
    const items = edges.map((edge, k) => ({ text: `Edge ${k + 1}: ${edge.continuity}`, active: k === active, select: `fillEdge:${k}` }));
    return withPreview([
      {
        title: "Boundary",
        rows: [
          sectionStep("boundary", "Select Curve", "Select the curves or edges of a closed boundary"),
          ...(items.length > 0 ? [{ row: "list" as const, label: "List", items }] : []),
          ...(active >= 0 ? [choice("edgeContinuity", "Continuity", CONTINUITIES)] : []),
        ],
      },
      { title: "Constraint Faces", rows: [CONSTRAINT_FACES("Optionally, select the faces the fill is tangent to along the edges lying on them")] },
      {
        title: "Shape Control",
        rows: [
          point("point", { optional: true, label: "Specify Point", cue: "Optionally, select a point the surface passes through" }),
          ...(points > 0 ? [{ row: "note" as const, text: `${points} more point${points > 1 ? "s" : ""}` }] : []),
        ],
      },
      { title: "Settings", rows: [choice("continuity", "Default Edge Continuity", CONTINUITIES)] },
    ]);
  },
  action(state, id, context) {
    if (!id.startsWith("fillEdge:")) return state;
    const edge = boundaryEdges(state, context)[Number(id.slice("fillEdge:".length))];
    return edge ? { ...state, values: { ...state.values, activeEdge: edge.key, edgeContinuity: edge.continuity } } : state;
  },
  changed(state, id) {
    if (id !== "edgeContinuity" || !state.values.activeEdge) return state;
    const own = (state.values.keptContinuity ? (JSON.parse(state.values.keptContinuity) as [string, Continuity][]) : []).filter(([key]) => key !== state.values.activeEdge);
    return { ...state, values: { ...state.values, keptContinuity: JSON.stringify([...own, [state.values.activeEdge, state.values.edgeContinuity as Continuity]]) } };
  },
  transient: ["activeEdge", "edgeContinuity", "keptContinuity", "keptPoints"],
  params(get) {
    const own = keptList<[string, Continuity]>(get, "keptContinuity");
    const boundary = get.curves("boundary").map((ref): FillRef => {
      const continuity = own.find(([key]) => key === refKey(ref))?.[1];
      return continuity ? { ...ref, continuity } : ref;
    });
    if (boundary.length === 0) return { missing: "Select the curves or edges of the boundary" };
    const through = get.point("point");
    const points = [...(through ? [through] : []), ...keptList<NonNullable<FillParams["points"]>[number]>(get, "keptPoints")];
    const continuity = continuityOf(get, "continuity", "G0");
    return { type: "fillSurface", params: { boundary, ...(continuity ? { continuity } : {}), ...constraintFacesOf(get), ...(points.length > 0 ? { points } : {}) } };
  },
  load(feature, load) {
    const p = paramsOf<FillParams>(feature);
    const bare = p.boundary.map((ref) => Object.fromEntries(Object.entries(ref).filter(([key]) => key !== "continuity")) as CurveRef);
    load.curves("boundary", bare);
    const own = p.boundary.flatMap((ref, k) => (ref.continuity ? [[refKey(bare[k]), ref.continuity]] : []));
    if (own.length > 0) load.set("keptContinuity", JSON.stringify(own));
    if (p.constraintFaces?.length) load.entities("constraintFaces", "face", p.constraintFaces);
    if ((p.points?.length ?? 0) > 1) load.set("keptPoints", JSON.stringify(p.points!.slice(1)));
    load.set("continuity", p.continuity ?? "G0");
    load.point("point", p.points?.[0] as PointRef | undefined);
  },
};

type NSidedParams = P<"nSidedSurface">;
const N_SIDED_SLIDERS = ["centerX", "centerY", "centerZ", "centerFlat"] as const;
type NSidedSlider = (typeof N_SIDED_SLIDERS)[number];

const nSidedSurface: CommandDef = {
  kind: "nSidedSurface",
  title: "N-Sided Surface",
  icon: "nSidedSurface",
  type: "nSidedSurface",
  ready: "Click OK or MB2 to fill the outer loop",
  defaults: () => ({ ...BASE, type: "trimmed", continuity: "G0", centerControl: "position", ...Object.fromEntries(N_SIDED_SLIDERS.map((key) => [key, "50"])) }),
  blocks: (state) => {
    const triangular = state.values.type === "triangular";
    const sliders: NSidedSlider[] = triangular ? N_SIDED_SLIDERS.filter((key) => !(key === "centerZ" && state.values.centerControl === "tilting")) : ["centerFlat"];
    const labels: Record<NSidedSlider, string> = { centerX: "X", centerY: "Y", centerZ: "Z", centerFlat: "Center Flat" };
    return withPreview([
      { title: "Type", rows: [choice("type", "Type", [["trimmed", "Trimmed"], ["triangular", "Triangular"]])] },
      { title: "Outer Loop", rows: [sectionStep("boundary", "Select Curve", "Select the curves or edges of a closed loop")] },
      { title: "Constraint Faces", rows: [CONSTRAINT_FACES("Optionally, select the faces the surface is tangent to along the edges lying on them")] },
      {
        title: "Shape Control",
        rows: [
          ...(triangular ? [choice("centerControl", "Center Control", [["position", "Position"], ["tilting", "Tilting"]])] : []),
          ...sliders.map((key) => number(key, labels[key], "", "nonNegative", { name: labels[key] })),
          point("center", { optional: true, label: "Specify Point", cue: "Optionally, select the point the centre passes through" }),
          choice("continuity", "Continuity", CONTINUITIES),
        ],
      },
    ]);
  },
  params(get) {
    const boundary = get.curves("boundary");
    if (boundary.length === 0) return { missing: "Select the curves or edges of the outer loop" };
    const continuity = continuityOf(get, "continuity", "G0");
    const center = get.point("center");
    const triangular = get.text("type") === "triangular";
    const tilting = triangular && get.text("centerControl") === "tilting";
    const shape: Partial<Record<NSidedSlider, number>> = {};
    for (const key of triangular ? N_SIDED_SLIDERS.filter((slider) => !(tilting && slider === "centerZ")) : (["centerFlat"] as const)) {
      const value = get.text(key) === "" ? 50 : get.value(key);
      if (!(value >= 0 && value <= 100)) return { error: "A shape control slider runs from 0 to 100" };
      if (value !== 50) shape[key] = value;
    }
    return {
      type: "nSidedSurface",
      params: {
        ...(triangular ? { type: "triangular" as const } : {}),
        boundary,
        ...(continuity ? { continuity } : {}),
        ...constraintFacesOf(get),
        ...(center ? { center } : {}),
        ...(tilting ? { centerControl: "tilting" as const } : {}),
        ...shape,
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<NSidedParams>(feature);
    load.set("type", p.type ?? "trimmed");
    load.curves("boundary", p.boundary as CurveRef[]);
    if (p.constraintFaces?.length) load.entities("constraintFaces", "face", p.constraintFaces);
    load.set("continuity", p.continuity ?? "G0");
    load.point("center", p.center as PointRef | undefined);
    load.set("centerControl", p.centerControl ?? "position");
    for (const key of N_SIDED_SLIDERS) load.set(key, String(p[key] ?? 50));
  },
};

const PRIMARY_SETS: SetNames = { count: "primaries", active: "primary", noun: "Primary Curve", add: "addPrimary", select: "primary:", remove: "removePrimary:" };
const CROSS_SETS: SetNames = { count: "crosses", active: "cross", noun: "Cross Curve", add: "addCross", select: "cross:", remove: "removeCross:" };
const MESH_ENDS = [
  ["firstPrimary", "First Primary"],
  ["lastPrimary", "Last Primary"],
  ["firstCross", "First Cross"],
  ["lastCross", "Last Cross"],
] as const;
type MeshParams = P<"throughCurveMesh">;
const meshPoints = (state: CommandState): boolean => {
  const count = setCount(state, PRIMARY_SETS, 2);
  return pointSet(state, "primaries.0") || pointSet(state, `primaries.${count - 1}`);
};

const throughCurveMesh: CommandDef = {
  kind: "throughCurveMesh",
  title: "Through Curve Mesh",
  icon: "throughCurveMesh",
  type: "throughCurveMesh",
  ready: "Click OK or MB2 to make the surface through the mesh",
  defaults: () => ({ ...BASE, primaries: "2", primary: "0", crosses: "2", cross: "0", tolerance: "0.01", emphasis: "both", bodyType: "solid", ...Object.fromEntries(MESH_ENDS.map(([id]) => [id, "G0"])) }),
  blocks: (state) =>
    withPreview([
      { title: "Primary Curves", rows: setList(state, 2, PRIMARY_SETS, POINT_ACCEPTS) },
      { title: "Cross Curves", rows: setList(state, 2, CROSS_SETS) },
      ...(meshPoints(state) ? [] : [{ title: "Continuity", rows: [...MESH_ENDS.map(([id, label]) => choice(id, label, CONTINUITIES))] }]),
      ...(meshPoints(state)
        ? []
        : [{ title: "Spine", rows: [step("spine", "Select Curve", "Select a spine the cross curves are run along, or none", [...CURVE_ACCEPTS, "wireCurve", "sketch", "curve"], { multiple: true, intent: "curve", rule: "infer", optional: true })] }]),
      { title: "Output Surface Options", rows: [choice("emphasis", "Emphasis", [["both", "Both"], ["primary", "Primary"], ["cross", "Cross"]])] },
      { title: "Settings", rows: [choice("bodyType", "Body Type", [["solid", "Solid"], ["sheet", "Sheet"]]), number("tolerance", "Intersection Tolerance", "mm")] },
    ]),
  action: (state, id) => (id.startsWith("addCross") || id.startsWith("cross:") || id.startsWith("removeCross:") ? setListAction(state, id, 2, CROSS_SETS) : setListAction(state, id, 2, PRIMARY_SETS)),
  params(get) {
    const count = setCount(get.state, PRIMARY_SETS, 2);
    const isPoint = (k: number) => pointSet(get.state, `primaries.${k}`);
    const startPoint = isPoint(0) ? get.points("primaries.0")[0] : undefined;
    const endPoint = isPoint(count - 1) ? get.points(`primaries.${count - 1}`)[0] : undefined;
    const indexes = Array.from({ length: count }, (_, k) => k).filter((k) => !(k === 0 && startPoint) && !(k === count - 1 && endPoint));
    if (indexes.some(isPoint)) get.refuse("A point can only be the first or the last primary");
    const empty = indexes.find((k) => get.curves(`primaries.${k}`).length === 0);
    if (empty !== undefined) return { missing: `Select the curves of primary curve ${empty + 1}` };
    const primaries = indexes.map((k) => get.curves(`primaries.${k}`));
    if (primaries.length === 0) return { missing: "Select the curves of a primary curve" };
    const crosses = setsOf(get, 2, CROSS_SETS);
    if (!Array.isArray(crosses)) return crosses;
    const continuity: NonNullable<MeshParams["continuity"]> = {};
    for (const [id] of startPoint || endPoint ? [] : MESH_ENDS) {
      const given = continuityOf(get, id, "G0");
      if (given) continuity[id] = given;
    }
    const emphasis = get.text("emphasis");
    const tolerance = get.value("tolerance");
    if (!(tolerance > 0)) get.refuse("The intersection tolerance must be greater than zero");
    const spine = startPoint || endPoint ? [] : get.curves("spine");
    return {
      type: "throughCurveMesh",
      params: {
        primaries: primaries.map(oneOrList),
        crosses: crosses.map(oneOrList),
        ...(Object.keys(continuity).length > 0 ? { continuity } : {}),
        ...(tolerance !== 0.01 ? { tolerance } : {}),
        ...(emphasis === "primary" || emphasis === "cross" ? { emphasis } : {}),
        ...(startPoint ? { startPoint } : {}),
        ...(endPoint ? { endPoint } : {}),
        ...(spine.length > 0 ? { spine: oneOrList(spine) } : {}),
        ...bodyTypeOf(get),
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<MeshParams>(feature);
    if (p.spine) load.curves("spine", p.spine);
    load.set("bodyType", p.bodyType ?? "solid");
    const first = p.startPoint ? 1 : 0;
    load.set("primaries", String(p.primaries.length + first + (p.endPoint ? 1 : 0)));
    if (p.startPoint) load.points("primaries.0", [p.startPoint]);
    p.primaries.forEach((set, k) => load.curves(`primaries.${k + first}`, set));
    if (p.endPoint) load.points(`primaries.${p.primaries.length + first}`, [p.endPoint]);
    load.set("emphasis", p.emphasis ?? "both");
    load.set("crosses", String(p.crosses.length));
    p.crosses.forEach((set, k) => load.curves(`crosses.${k}`, set));
    for (const [id] of MESH_ENDS) load.set(id, p.continuity?.[id] ?? "G0");
    load.num("tolerance", p.tolerance ?? 0.01);
  },
};

const bridgeEdge = (id: string, label: string, cue: string): Row => step(id, label, cue, [...CURVE_ACCEPTS, "wireCurve", "curve"], { intent: "curve", rule: "single" });

const EXTENSION_LAWS: [string, string][] = [
  ["constant", "Constant"],
  ["linear", "Linear"],
  ["cubic", "Cubic"],
  ["equation", "By Equation"],
  ["lawCurve", "By Law Curve"],
  ["multiTransition", "Multi-transition"],
];

const TRANSITIONS: [string, string][] = [
  ["constant", "Constant"],
  ["linear", "Linear"],
  ["blend", "Blend"],
  ["minMax", "Minimum/Maximum"],
];

type ExtensionLaw = { law: string; start: string; end: string; base: string; unit: "mm" | "deg" | "" };
const LENGTH_LAW: ExtensionLaw = { law: "lengthLaw", start: "length", end: "endLength", base: "length", unit: "mm" };
const ANGLE_LAW: ExtensionLaw = { law: "angleLaw", start: "angle", end: "endAngle", base: "angle", unit: "deg" };
const OTHER_LAW: ExtensionLaw = { law: "otherLengthLaw", start: "otherLength", end: "otherEndLength", base: "otherLength", unit: "mm" };
const RHO_LAW: ExtensionLaw = { law: "rhoLaw", start: "rho", end: "endRho", base: "rho", unit: "" };
const VARIABLE_LAWS = EXTENSION_LAWS.filter(([law]) => law !== "constant");

const lawPoints = (state: CommandState, law: ExtensionLaw): number => Math.max(2, Math.min(9, Math.round(Number(state.values[`${law.base}Count`]) || 2)));

const lawRows = (state: CommandState, law: ExtensionLaw, laws: [string, string][] = EXTENSION_LAWS): Row[] => {
  const rule = law.unit === "deg" ? "any" : "positive";
  const type = choice(law.law, "Law Type", laws);
  switch (state.values[law.law]) {
    case "linear":
    case "cubic":
      return [type, number(law.start, "Start", law.unit, rule), number(law.end, "End", law.unit, rule)];
    case "equation":
      return [type, { row: "text", id: `${law.base}Parameter`, label: "Parameter" }, { row: "text", id: `${law.base}Function`, label: "Function" }];
    case "lawCurve":
      return [
        type,
        step(`${law.base}Curve`, "Select Law Curve", "Select the law curve", [...CURVE_ACCEPTS, "wireCurve", "curve"], { multiple: true, intent: "curve", rule: "infer" }),
        step(`${law.base}BaseLine`, "Select Base Line", "Select the base line of the law", [...CURVE_ACCEPTS, "wireCurve", "curve"], { intent: "curve", rule: "single" }),
        toggle(`${law.base}Reverse`),
      ];
    case "multiTransition": {
      const count = lawPoints(state, law);
      const rows: Row[] = [type, number(`${law.base}Count`, "Points", "", "count")];
      for (let k = 0; k < count; k++) {
        const id = `${law.base}Points.${k}`;
        if (k > 0 && k < count - 1) rows.push(number(`${id}.percent`, "Location", "", "nonNegative"));
        rows.push(number(`${id}.value`, k === 0 ? "Start" : k === count - 1 ? "End" : "Value", law.unit, rule));
        if (k < count - 1) rows.push(choice(`${id}.transition`, "Transition", TRANSITIONS));
      }
      return rows;
    }
    default:
      return [type, number(law.start, "Value", law.unit, rule)];
  }
};

type ExtensionParams = P<"lawExtension">;
type LawParams = Pick<ExtensionParams, "lengthLaw" | "length" | "endLength" | "lengthParameter" | "lengthFunction" | "lengthCurve" | "lengthBaseLine" | "lengthReverse" | "lengthPoints">;

const lawParams = (get: Getter, law: ExtensionLaw, fallback: number): Record<string, unknown> => {
  const type = get.text(law.law) || "constant";
  const base = law.base;
  if (type === "constant" || type === "linear" || type === "cubic") {
    const start = get.value(law.start);
    return {
      ...(type === "constant" ? {} : { [law.law]: type, [law.end]: get.value(law.end) }),
      ...(start === fallback && law !== OTHER_LAW ? {} : { [law.start]: start }),
    };
  }
  if (type === "equation") {
    const parameter = get.text(`${base}Parameter`).trim() || "t";
    const fn = get.text(`${base}Function`).trim();
    if (!fn) get.refuse("Give the function of the law");
    return { [law.law]: type, ...(parameter === "t" ? {} : { [`${base}Parameter`]: parameter }), [`${base}Function`]: fn };
  }
  if (type === "lawCurve") {
    const curves = get.curves(`${base}Curve`);
    const line = get.curves(`${base}BaseLine`);
    if (curves.length === 0) get.refuse("Select the law curve");
    if (line.length === 0) get.refuse("Select the base line of the law");
    return { [law.law]: type, [`${base}Curve`]: curves.length === 1 ? curves[0]! : curves, [`${base}BaseLine`]: line[0]!, ...(get.text(`${base}Reverse`) === "true" ? { [`${base}Reverse`]: true } : {}) };
  }
  const count = lawPoints(get.state, law);
  const points = Array.from({ length: count }, (_, k) => {
    const id = `${base}Points.${k}`;
    const percent = k === 0 ? 0 : k === count - 1 ? 100 : get.value(`${id}.percent`);
    return { percent, value: get.value(`${id}.value`), ...(k < count - 1 && get.text(`${id}.transition`) !== "linear" ? { transition: get.text(`${id}.transition`) as LawTransition } : {}) };
  });
  return { [law.law]: type, [`${base}Points`]: points };
};

type LawTransition = NonNullable<NonNullable<LawParams["lengthPoints"]>[number]["transition"]>;

const loadLaw = (p: Record<string, unknown>, load: Loader, law: ExtensionLaw, fallback: number) => {
  const base = law.base;
  const start = (p[law.start] as Value | undefined) ?? fallback;
  load.set(law.law, (p[law.law] as string | undefined) ?? "constant");
  load.num(law.start, start);
  load.num(law.end, (p[law.end] as Value | undefined) ?? start);
  load.set(`${base}Parameter`, (p[`${base}Parameter`] as string | undefined) ?? "t");
  load.set(`${base}Function`, (p[`${base}Function`] as string | undefined) ?? "");
  if (p[`${base}Curve`]) load.curves(`${base}Curve`, p[`${base}Curve`] as CurveRef | CurveRef[]);
  if (p[`${base}BaseLine`]) load.curves(`${base}BaseLine`, p[`${base}BaseLine`] as CurveRef);
  load.set(`${base}Reverse`, p[`${base}Reverse`] === true);
  const points = (p[`${base}Points`] as NonNullable<LawParams["lengthPoints"]> | undefined) ?? [];
  load.set(`${base}Count`, String(Math.max(2, points.length)));
  points.forEach((point, k) => {
    load.num(`${base}Points.${k}.percent`, point.percent);
    load.num(`${base}Points.${k}.value`, point.value);
    load.set(`${base}Points.${k}.transition`, point.transition ?? "linear");
  });
};

const lawDefaults = (law: ExtensionLaw, value: string): Record<string, string> => ({
  [law.law]: "constant",
  [law.start]: value,
  [law.end]: value,
  [`${law.base}Parameter`]: "t",
  [`${law.base}Function`]: "",
  [`${law.base}Count`]: "3",
  [`${law.base}Points.0.value`]: value,
  [`${law.base}Points.0.transition`]: "linear",
  [`${law.base}Points.1.percent`]: "50",
  [`${law.base}Points.1.value`]: value,
  [`${law.base}Points.1.transition`]: "linear",
  [`${law.base}Points.2.percent`]: "100",
  [`${law.base}Points.2.value`]: value,
});

const TWIST_LAW: ExtensionLaw = { law: "twistLaw", start: "twist", end: "endTwist", base: "twist", unit: "deg" };
const TWIST_LAWS = EXTENSION_LAWS.filter(([law]) => law !== "multiTransition");
type ShapingParams = P<"globalShaping">;
const shapingCurve = (id: string, cue: string): Row => step(id, "Select Curve", cue, [...CURVE_ACCEPTS, "wireCurve", "sketch", "curve"], { multiple: true, intent: "curve", rule: "infer" });

const globalShaping: CommandDef = {
  kind: "globalShaping",
  title: "Global Shaping",
  icon: "globalShaping",
  type: "globalShaping",
  soleBody: true,
  ready: "Click OK or MB2 to deform the body",
  defaults: () => ({ ...BASE, keepBaseLength: "true", startPercent: "0", ...lawDefaults(TWIST_LAW, "0"), bodyType: "keep", tolerance: "0.01" }),
  blocks: (state, context) =>
    withPreview([
      { title: "Type", rows: [fixed("Type", "By Curve")] },
      { title: "Sheet to Deform", rows: [BODY_STEP(context, "Select Body", "Select the body", true)] },
      { title: "Base Curve", rows: [shapingCurve("baseCurve", "Select the base curve the body lies along")] },
      { title: "Control Curve", rows: [shapingCurve("controlCurve", "Select the control curve the body is carried onto")] },
      { title: "Location", rows: [number("startPercent", "% Arc Length", "", "nonNegative")] },
      { title: "Twist Angle Definition", rows: lawRows(state, TWIST_LAW, TWIST_LAWS) },
      {
        title: "Settings",
        rows: [
          check("keepBaseLength", "Keep Base Length"),
          check("keepInput", "Keep Input Sheet"),
          choice("bodyType", "Body Type", [["keep", "As Input"], ["solid", "Solid"], ["sheet", "Sheet"]]),
          number("tolerance", "Distance Tolerance", "mm"),
        ],
      },
    ]),
  params(get) {
    const baseCurve = get.curves("baseCurve");
    if (baseCurve.length === 0) return { missing: "Select the base curve" };
    const controlCurve = get.curves("controlCurve");
    if (controlCurve.length === 0) return { missing: "Select the control curve" };
    const startPercent = get.value("startPercent");
    const tolerance = get.value("tolerance");
    const bodyType = get.text("bodyType");
    return {
      type: "globalShaping",
      params: {
        ...bodyParam(get),
        baseCurve: baseCurve.length === 1 ? baseCurve[0]! : baseCurve,
        controlCurve: controlCurve.length === 1 ? controlCurve[0]! : controlCurve,
        ...(get.on("keepBaseLength") ? {} : { keepBaseLength: false }),
        ...(startPercent === 0 ? {} : { startPercent }),
        ...lawParams(get, TWIST_LAW, 0),
        ...(get.on("keepInput") ? { keepInput: true } : {}),
        ...(bodyType === "solid" || bodyType === "sheet" ? { bodyType } : {}),
        ...(tolerance === 0.01 ? {} : { tolerance }),
      } as ShapingParams,
    };
  },
  load(feature, load) {
    const p = paramsOf<ShapingParams>(feature);
    load.body("body", p.body);
    load.curves("baseCurve", p.baseCurve);
    load.curves("controlCurve", p.controlCurve);
    load.set("keepBaseLength", p.keepBaseLength ?? true);
    load.num("startPercent", p.startPercent ?? 0);
    loadLaw(p, load, TWIST_LAW, 0);
    load.set("keepInput", p.keepInput ?? false);
    load.set("bodyType", p.bodyType ?? "keep");
    load.num("tolerance", p.tolerance ?? 0.01);
  },
};

const lawExtension: CommandDef = {
  kind: "lawExtension",
  title: "Law Extension",
  icon: "lawExtension",
  type: "lawExtension",
  ready: "Click OK or MB2 to create the extension",
  defaults: () => ({ ...BASE, type: "face", ...lawDefaults(LENGTH_LAW, "10"), ...lawDefaults(ANGLE_LAW, "0"), ...lawDefaults(OTHER_LAW, "10"), side: "one" }),
  blocks: (state) =>
    withPreview([
      { title: "Type", rows: [choice("type", "Type", [["face", "Face"], ["vector", "Vector"]])] },
      { title: "Base Curve", rows: [step("curve", "Select Curve", "Select the base curve or edges", [...CURVE_ACCEPTS, "wireCurve", "curve"], { multiple: true, intent: "curve", rule: "infer" })] },
      ...(state.values.type === "vector"
        ? [{ title: "Reference Vector", rows: [vector("vector"), toggle("vector.reverse")] }]
        : [{ title: "Face", rows: [step("faces", "Select Face", "Select the faces the angle is measured from, or none for the face of each edge", ["face"], { multiple: true, optional: true, intent: "face", rule: "single" })] }]),
      { title: "Length Law", rows: lawRows(state, LENGTH_LAW) },
      { title: "Angle Law", rows: lawRows(state, ANGLE_LAW) },
      { title: "Side", rows: [choice("side", "Extension Side", [["one", "One-sided"], ["symmetric", "Symmetric"], ["asymmetric", "Asymmetric"]])] },
      ...(state.values.side === "asymmetric" ? [{ title: "Other Side Length Law", rows: lawRows(state, OTHER_LAW) }] : []),
    ]),
  params(get) {
    const curves = get.curves("curve");
    if (curves.length === 0) return { missing: "Select the base curve" };
    const vectorType = get.text("type") === "vector";
    const faces = vectorType ? [] : get.entities("faces").names;
    const side = get.text("side");
    return {
      type: "lawExtension",
      params: {
        curve: curves.length === 1 ? curves[0]! : curves,
        ...(vectorType ? { type: "vector" as const, vector: get.axis("vector") ?? get.refuse("Specify the vector") } : {}),
        ...(faces.length > 0 ? { faces } : {}),
        ...lawParams(get, LENGTH_LAW, 10),
        ...lawParams(get, ANGLE_LAW, 0),
        ...(side === "symmetric" || side === "asymmetric" ? { side: side as "symmetric" | "asymmetric" } : {}),
        ...(side === "asymmetric" ? lawParams(get, OTHER_LAW, 10) : {}),
      } as ExtensionParams,
    };
  },
  load(feature, load) {
    const p = paramsOf<ExtensionParams>(feature);
    load.curves("curve", p.curve);
    load.set("type", p.type ?? "face");
    if (p.vector) load.axis("vector", p.vector);
    if (p.faces?.length) load.entities("faces", "face", p.faces);
    loadLaw(p, load, LENGTH_LAW, 10);
    loadLaw(p, load, ANGLE_LAW, 0);
    loadLaw(p, load, OTHER_LAW, 10);
    load.set("side", p.side ?? "one");
  },
};

const BRIDGE_FLOWS: [string, string][] = [
  ["notSpecified", "Not Specified"],
  ["isoparametric", "Isoparametric"],
  ["perpendicular", "Perpendicular"],
];

const BRIDGE_MAGNITUDES = {
  "1": { constant: "Edge 1 Constant", start: "Edge 1 Start", end: "Edge 1 End" },
  "2": { constant: "Edge 2 Constant", start: "Edge 2 Start", end: "Edge 2 End" },
};

const bridgeMagnitudeRows = (state: CommandState, edge: "1" | "2"): Row[] => {
  if (state.values[`continuity${edge}`] === "G0") return [];
  const labels = BRIDGE_MAGNITUDES[edge];
  return state.values.tangentControl === "linear"
    ? [number(`magnitude${edge}`, labels.start, ""), number(`magnitude${edge}End`, labels.end, "")]
    : [number(`magnitude${edge}`, labels.constant, "")];
};

const bridgeSurface: CommandDef = {
  kind: "bridgeSurface",
  title: "Bridge Surface",
  icon: "bridgeSurface",
  type: "bridgeSurface",
  ready: "Click OK or MB2 to bridge the edges",
  defaults: () => ({
    ...BASE,
    continuity1: "G1",
    continuity2: "G1",
    flow: "perpendicular",
    tangentControl: "constant",
    magnitude1: "1",
    magnitude2: "1",
    magnitude1End: "1",
    magnitude2End: "1",
    limit1Start: "0",
    limit1End: "100",
    limit2Start: "0",
    limit2End: "100",
    limit1Offset: "0",
    limit2Offset: "0",
  }),
  blocks: (state) =>
    withPreview([
      {
        title: "Edges",
        rows: [bridgeEdge("edge1", "Select Edge 1", "Select the first edge or curve"), bridgeEdge("edge2", "Select Edge 2", "Select the second edge or curve"), check("reverse", "Reverse Edge 2")],
      },
      {
        title: "Shape",
        rows: [
          choice("continuity1", "Edge 1 Continuity", CONTINUITIES),
          choice("continuity2", "Edge 2 Continuity", CONTINUITIES),
          ...(state.values.continuity1 === "G0" && state.values.continuity2 === "G0" ? [] : [choice("flow", "Flow Direction", BRIDGE_FLOWS)]),
          ...(state.values.continuity1 === "G0" && state.values.continuity2 === "G0" ? [] : [choice("tangentControl", "Tangent Control", LAW_TYPES)]),
          ...bridgeMagnitudeRows(state, "1"),
          ...bridgeMagnitudeRows(state, "2"),
        ],
      },
      {
        title: "Edge Limit",
        rows: [
          number("limit1Start", "Edge 1 Start %", "", "nonNegative"),
          number("limit1End", "Edge 1 End %", "", "positive"),
          number("limit2Start", "Edge 2 Start %", "", "nonNegative"),
          number("limit2End", "Edge 2 End %", "", "positive"),
        ],
      },
      { title: "Offset", rows: [number("limit1Offset", "Edge 1 Offset %", "", "any"), number("limit2Offset", "Edge 2 Offset %", "", "any")] },
    ]),
  params(get) {
    const edge1 = get.curves("edge1")[0];
    if (!edge1) return { missing: "Select the first edge" };
    const edge2 = get.curves("edge2")[0];
    if (!edge2) return { missing: "Select the second edge" };
    const continuity1 = continuityOf(get, "continuity1", "G1");
    const continuity2 = continuityOf(get, "continuity2", "G1");
    const tangent = continuity1 !== "G0" || continuity2 !== "G0";
    const linear = tangent && get.text("tangentControl") === "linear";
    const valued = (id: string, fallback: number, keep = true) => {
      if (!keep) return {};
      const value = get.value(id);
      return value === fallback ? {} : { [id]: value };
    };
    const flow = get.text("flow");
    return {
      type: "bridgeSurface",
      params: {
        edge1,
        edge2,
        ...(continuity1 ? { continuity1 } : {}),
        ...(continuity2 ? { continuity2 } : {}),
        ...(tangent && flow && flow !== "perpendicular" ? { flow: flow as P<"bridgeSurface">["flow"] } : {}),
        ...(linear ? { tangentControl: "linear" as const } : {}),
        ...valued("magnitude1", 1, continuity1 !== "G0"),
        ...valued("magnitude2", 1, continuity2 !== "G0"),
        ...(linear && continuity1 !== "G0" ? { magnitude1End: get.value("magnitude1End") } : {}),
        ...(linear && continuity2 !== "G0" ? { magnitude2End: get.value("magnitude2End") } : {}),
        ...valued("limit1Start", 0),
        ...valued("limit1End", 100),
        ...valued("limit2Start", 0),
        ...valued("limit2End", 100),
        ...valued("limit1Offset", 0),
        ...valued("limit2Offset", 0),
        ...(get.on("reverse") ? { reverse: true } : {}),
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<P<"bridgeSurface">>(feature);
    load.curves("edge1", p.edge1);
    load.curves("edge2", p.edge2);
    load.set("continuity1", p.continuity1 ?? "G1");
    load.set("continuity2", p.continuity2 ?? "G1");
    load.set("flow", p.flow ?? "perpendicular");
    load.set("tangentControl", p.tangentControl ?? "constant");
    load.num("magnitude1", p.magnitude1 ?? 1);
    load.num("magnitude2", p.magnitude2 ?? 1);
    load.num("magnitude1End", p.magnitude1End ?? p.magnitude1 ?? 1);
    load.num("magnitude2End", p.magnitude2End ?? p.magnitude2 ?? 1);
    load.num("limit1Start", p.limit1Start ?? 0);
    load.num("limit1End", p.limit1End ?? 100);
    load.num("limit2Start", p.limit2Start ?? 0);
    load.num("limit2End", p.limit2End ?? 100);
    load.num("limit1Offset", p.limit1Offset ?? 0);
    load.num("limit2Offset", p.limit2Offset ?? 0);
    load.set("reverse", p.reverse ?? false);
  },
};

const patchOpenings: CommandDef = {
  kind: "patchOpenings",
  title: "Patch Openings",
  icon: "patchOpenings",
  type: "patchOpenings",
  ready: "Click OK or MB2: the holes are filled and sewn into the sheet",
  defaults: () => ({ ...BASE, continuity: "G0" }),
  blocks: () =>
    withPreview([
      { title: "Type", rows: [fixed("Type", "Quilted Patch")] },
      { title: "Sheet", rows: [step("body", "Select Sheet Body", "Select the sheet whose holes are patched", ["body"])] },
      { title: "Openings", rows: [step("edges", "Select Edge", "Select an edge of each hole to patch, or none to patch them all", ["edge"], { multiple: true, intent: "edge", rule: "single", optional: true })] },
      { title: "Settings", rows: [choice("continuity", "Continuity", CONTINUITIES)] },
    ]),
  params(get) {
    const { names, body } = get.entities("edges");
    const sheet = get.body("body") ?? get.refuse("Select the sheet body");
    if (body && body !== sheet) get.refuse("The edges selected are not edges of the sheet");
    const continuity = continuityOf(get, "continuity", "G0");
    return { type: "patchOpenings", params: { body: sheet, ...(names.length > 0 ? { edges: names } : {}), ...(continuity ? { continuity } : {}) } };
  },
  load(feature, load) {
    const p = paramsOf<P<"patchOpenings">>(feature);
    load.body("body", p.body);
    if (p.edges?.length) load.entities("edges", "edge", p.edges, p.body);
    load.set("continuity", p.continuity ?? "G0");
  },
};

const guideStep = (id: string, label: string, cue: string, optional: boolean): Row =>
  step(id, label, cue, [...CURVE_ACCEPTS, "wireCurve", "sketch", "curve"], { multiple: true, intent: "curve", rule: "infer", optional });

const SWEPT_ORIENTATIONS: [SweptOrientation, string][] = [
  ["fixed", "Fixed"],
  ["faceNormals", "Face Normals"],
  ["vector", "Vector Direction"],
  ["curve", "Another Curve"],
  ["point", "A Point"],
  ["angularLaw", "Angular Law"],
  ["forced", "Forced Direction"],
];
const ONE_GUIDE_SCALINGS: [SweptScaling, string][] = [
  ["constant", "Constant"],
  ["blend", "Blending Function"],
  ["curve", "Another Curve"],
  ["point", "A Point"],
  ["area", "Area Law"],
  ["perimeter", "Perimeter Law"],
];
const TWO_GUIDE_SCALINGS: [SweptScaling, string][] = [
  ["uniform", "Uniform"],
  ["lateral", "Lateral"],
];
const LAW_TYPES: [string, string][] = [
  ["constant", "Constant"],
  ["linear", "Linear"],
];

/** How many guides are picked, the first counted as given. */
const sweptGuides = (state: CommandState): number => ((state.picks["guide2"]?.length ?? 0) > 0 ? ((state.picks["guide3"]?.length ?? 0) > 0 ? 3 : 2) : 1);

function sweptOrientationRows(state: CommandState): Row[] {
  const rows: Row[] = [choice("orientation", "Orientation", SWEPT_ORIENTATIONS)];
  switch (state.values.orientation) {
    case "vector":
    case "forced":
      return [...rows, vector("vector"), toggle("vector.reverse")];
    case "faceNormals":
      return [...rows, FACES("orientationFaces", "Select the faces whose normals orient the section")];
    case "curve":
      return [...rows, guideStep("orientationCurve", "Select Curve", "Select the curve the section turns toward", false)];
    case "point":
      return [...rows, point("orientationPoint", { cue: "Specify the point the section turns toward" })];
    case "angularLaw":
      return state.values.angleLaw === "constant"
        ? [...rows, choice("angleLaw", "Law Type", LAW_TYPES), number("angleStart", "Value", "deg", "any")]
        : [...rows, choice("angleLaw", "Law Type", LAW_TYPES), number("angleStart", "Start", "deg", "any"), number("angleEnd", "End", "deg", "any")];
    default:
      return rows;
  }
}

function sweptScalingRows(state: CommandState, guides: number): Row[] {
  if (guides === 2) return [choice("scaling2", "Scaling", TWO_GUIDE_SCALINGS)];
  const rows: Row[] = [choice("scaling", "Scaling", ONE_GUIDE_SCALINGS)];
  switch (state.values.scaling) {
    case "blend":
      return [...rows, choice("blend", "Blending Function", [["linear", "Linear"], ["cubic", "Cubic"]]), number("scaleStart", "Start", ""), number("scaleEnd", "End", "")];
    case "curve":
      return [...rows, guideStep("scalingCurve", "Select Curve", "Select the curve whose distance to the guide scales the section", false)];
    case "point":
      return [...rows, point("scalingPoint", { cue: "Specify the point whose distance to the guide scales the section" })];
    case "area":
    case "perimeter": {
      const unit = state.values.scaling === "area" ? "Area" : "Perimeter";
      return state.values.law === "linear"
        ? [...rows, choice("law", "Law Type", LAW_TYPES), number("lawStart", `Start ${unit}`, ""), number("lawEnd", `End ${unit}`, "")]
        : [...rows, choice("law", "Law Type", LAW_TYPES), number("lawStart", unit, "")];
    }
    default:
      return [...rows, number("factor", "Scale Factor", "")];
  }
}

const swept: CommandDef = {
  kind: "swept",
  title: "Swept",
  icon: "swept",
  type: "swept",
  ready: "Select the guide, then click OK or MB2",
  defaults: () => ({
    ...BASE,
    sections: "1",
    section: "0",
    location: "anywhere",
    orientation: "fixed",
    angleLaw: "linear",
    angleStart: "0",
    angleEnd: "90",
    scaling: "constant",
    scaling2: "uniform",
    factor: "1",
    blend: "linear",
    scaleStart: "1",
    scaleEnd: "2",
    law: "linear",
    lawStart: "1",
    lawEnd: "2",
    bodyType: "solid",
    boolean: "none",
  }),
  blocks(state, context) {
    const guides = sweptGuides(state);
    return withPreview([
      { title: "Sections", rows: sectionList(state, 1) },
      {
        title: "Guides (3 Maximum)",
        rows: [
          guideStep("guide", "Select Curve (Guide 1)", "Select the guide: one chain of curves", false),
          guideStep("guide2", "Select Curve (Guide 2)", "Select a second guide, or none", true),
          ...(guides >= 2 ? [guideStep("guide3", "Select Curve (Guide 3)", "Select a third guide, or none", true)] : []),
        ],
      },
      ...(guides >= 2 ? [{ title: "Spine", rows: [guideStep("spine", "Select Curve", "Select a spine the sections stay square to, or none", true)] }] : []),
      ...(state.values.sections === "1" ? [{ title: "Section Options", rows: [choice("location", "Section Location", [["anywhere", "Anywhere along Guides"], ["ends", "Ends of Guides"]])] }] : []),
      ...(guides === 1 ? [{ title: "Orientation Method", rows: sweptOrientationRows(state) }] : []),
      ...(guides <= 2 ? [{ title: "Scaling Method", rows: sweptScalingRows(state, guides) }] : []),
      booleanBlock(state, context, false),
      BODY_TYPE,
    ]);
  },
  action: (state, id) => sectionListAction(state, id, 1),
  params(get) {
    const sections = sectionsOf(get, 1);
    if (!Array.isArray(sections)) return sections;
    const guide = get.curves("guide");
    if (guide.length === 0) return { missing: "Select the guide" };
    const guide2 = get.curves("guide2");
    const guide3 = guide2.length > 0 ? get.curves("guide3") : [];
    const spine = guide2.length > 0 ? get.curves("spine") : [];
    const guides = guide2.length === 0 ? 1 : guide3.length === 0 ? 2 : 3;
    const orientation = (guides === 1 ? get.text("orientation") : "fixed") as SweptOrientation;
    const orientationParams = (): Partial<P<"swept">> => {
      switch (orientation) {
        case "vector":
        case "forced":
          return { orientation, vector: get.axis("vector") ?? get.refuse("Specify the vector") };
        case "faceNormals": {
          const picked = get.entities("orientationFaces").names;
          if (picked.length === 0) get.refuse("Select the faces whose normals orient the section");
          return { orientation, orientationFaces: picked };
        }
        case "curve": {
          const curve = get.curves("orientationCurve");
          if (curve.length === 0) get.refuse("Select the curve the section turns toward");
          return { orientation, orientationCurve: oneOrList(curve) };
        }
        case "point":
          return { orientation, orientationPoint: get.point("orientationPoint") ?? get.refuse("Specify the point") };
        case "angularLaw":
          return get.text("angleLaw") === "constant"
            ? { orientation, angleLaw: "constant", angleStart: get.num("angleStart") }
            : { orientation, angleStart: get.num("angleStart"), angleEnd: get.num("angleEnd") };
        default:
          return {};
      }
    };
    const scalingParams = (): Partial<P<"swept">> => {
      if (guides === 3) return {};
      if (guides === 2) return get.text("scaling2") === "lateral" ? { scaling: "lateral" } : {};
      const scaling = get.text("scaling") as SweptScaling;
      switch (scaling) {
        case "blend":
          return { scaling, ...(get.text("blend") === "cubic" ? { blend: "cubic" as const } : {}), scaleStart: get.num("scaleStart"), scaleEnd: get.num("scaleEnd") };
        case "curve": {
          const curve = get.curves("scalingCurve");
          if (curve.length === 0) get.refuse("Select the curve that scales the section");
          return { scaling, scalingCurve: oneOrList(curve) };
        }
        case "point":
          return { scaling, scalingPoint: get.point("scalingPoint") ?? get.refuse("Specify the point") };
        case "area":
        case "perimeter":
          return get.text("law") === "linear" ? { scaling, lawStart: get.num("lawStart"), lawEnd: get.num("lawEnd") } : { scaling, law: "constant", lawStart: get.num("lawStart") };
        default:
          return get.value("factor") !== 1 ? { factor: get.num("factor") } : {};
      }
    };
    return {
      type: "swept",
      params: {
        sections: sections.map(oneOrList),
        guide: oneOrList(guide),
        ...(guide2.length > 0 ? { guide2: oneOrList(guide2) } : {}),
        ...(guide3.length > 0 ? { guide3: oneOrList(guide3) } : {}),
        ...(spine.length > 0 ? { spine: oneOrList(spine) } : {}),
        ...(sections.length === 1 && get.text("location") === "ends" ? { location: "ends" as const } : {}),
        ...orientationParams(),
        ...scalingParams(),
        ...bodyTypeOf(get),
        ...get.combination(),
      },
    };
  },
  load(feature, load) {
    const p = paramsOf<P<"swept">>(feature);
    load.set("sections", String(p.sections.length));
    p.sections.forEach((section, k) => load.curves(`sections.${k}`, section));
    load.curves("guide", p.guide);
    if (p.guide2) load.curves("guide2", p.guide2);
    if (p.guide3) load.curves("guide3", p.guide3);
    if (p.spine) load.curves("spine", p.spine);
    load.set("location", p.location ?? "anywhere");
    load.set("orientation", p.orientation ?? "fixed");
    if (p.vector) load.axis("vector", p.vector);
    if (p.orientationFaces?.length) load.entities("orientationFaces", "face", p.orientationFaces);
    if (p.orientationCurve) load.curves("orientationCurve", p.orientationCurve);
    if (p.orientationPoint) load.point("orientationPoint", p.orientationPoint);
    load.set("angleLaw", p.angleLaw ?? "linear");
    load.num("angleStart", p.angleStart ?? 0);
    load.num("angleEnd", p.angleEnd ?? 90);
    const twoGuides = p.scaling === "uniform" || p.scaling === "lateral";
    load.set("scaling", twoGuides ? "constant" : (p.scaling ?? "constant"));
    load.set("scaling2", p.scaling === "lateral" ? "lateral" : "uniform");
    load.num("factor", p.factor ?? 1);
    load.set("blend", p.blend ?? "linear");
    load.num("scaleStart", p.scaleStart ?? 1);
    load.num("scaleEnd", p.scaleEnd ?? 2);
    if (p.scalingCurve) load.curves("scalingCurve", p.scalingCurve);
    if (p.scalingPoint) load.point("scalingPoint", p.scalingPoint);
    load.set("law", p.law ?? "linear");
    load.num("lawStart", p.lawStart ?? 1);
    load.num("lawEnd", p.lawEnd ?? 2);
    load.set("bodyType", p.bodyType ?? "solid");
    load.combination(p);
  },
};

// --- legacy form features, groove, thread ------------------------------------------------------

const PLACEMENT = (cue = "Select the planar placement face"): Block => ({
  title: "Placement",
  rows: [step("face", "Select Placement Face", cue, ["face"]), point("point", { optional: true, label: "Specify Location", cue: "Specify where the centre goes, or leave it at the centroid of the face" }), vector("horizontal", { optional: true, label: "Horizontal Reference", cue: "Select the edge or the axis the length runs along" })],
});

function placement(get: Getter): { face: { type: "face"; name: string; body?: string }; point?: PointRef; horizontal?: AxisRef } {
  const face = get.plane("face") as unknown as { type: "face"; name: string; body?: string };
  const at = get.point("point");
  const horizontal = get.axis("horizontal");
  return { face, ...(at ? { point: at } : {}), ...(horizontal ? { horizontal } : {}) };
}

function loadPlacement(load: Loader, p: { face: unknown; point?: unknown; horizontal?: unknown }): void {
  load.plane("face", p.face as never);
  load.point("point", p.point as PointRef | undefined);
  load.axis("horizontal", p.horizontal as AxisRef | undefined);
}

const optional = (get: Getter, id: string): Record<string, Value> => (get.value(id) !== 0 ? { [id]: get.num(id) } : {});

const boss: CommandDef = {
  kind: "boss",
  title: "Boss",
  icon: "boss",
  type: "boss",
  ready: "Specify the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, diameter: "20", height: "10", taperAngle: "0" }),
  blocks: () => withPreview([PLACEMENT(), { title: "Dimensions", rows: [number("diameter", "Diameter", "mm"), number("height", "Height", "mm"), number("taperAngle", "Taper Angle", "deg", "nonNegative")] }]),
  params: (get) => ({ type: "boss", params: { ...placement(get), diameter: get.num("diameter"), height: get.num("height"), ...optional(get, "taperAngle") } as P<"boss"> }),
  load(feature, load) {
    const p = paramsOf<P<"boss">>(feature);
    loadPlacement(load, p);
    for (const key of ["diameter", "height", "taperAngle"] as const) load.num(key, p[key]);
  },
};

const pocket: CommandDef = {
  kind: "pocket",
  title: "Pocket",
  icon: "pocket",
  type: "pocket",
  ready: "Specify the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, shape: "cylindrical", diameter: "20", length: "40", width: "20", depth: "10", cornerRadius: "0", floorRadius: "0", taperAngle: "0" }),
  blocks(state) {
    const rectangular = state.values.shape === "rectangular";
    return withPreview([
      { title: "Type", rows: [choice("shape", "Type", [["cylindrical", "Cylindrical"], ["rectangular", "Rectangular"]])] },
      PLACEMENT(),
      {
        title: "Dimensions",
        rows: [
          ...(rectangular ? [number("length", "Length", "mm"), number("width", "Width", "mm"), number("cornerRadius", "Corner Radius", "mm", "nonNegative")] : [number("diameter", "Diameter", "mm")]),
          number("depth", "Depth", "mm"),
          number("floorRadius", "Floor Radius", "mm", "nonNegative"),
          number("taperAngle", "Taper Angle", "deg", "nonNegative"),
        ],
      },
    ]);
  },
  params(get) {
    const shape = get.text("shape") === "rectangular" ? { shape: "rectangular", length: get.num("length"), width: get.num("width"), ...optional(get, "cornerRadius") } : { diameter: get.num("diameter") };
    return { type: "pocket", params: { ...placement(get), ...shape, depth: get.num("depth"), ...optional(get, "floorRadius"), ...optional(get, "taperAngle") } as P<"pocket"> };
  },
  load(feature, load) {
    const p = paramsOf<P<"pocket"> & Record<string, Value | undefined>>(feature);
    loadPlacement(load, p);
    load.set("shape", (p.shape as string | undefined) ?? "cylindrical");
    for (const key of ["diameter", "length", "width", "cornerRadius", "depth", "floorRadius", "taperAngle"]) load.num(key, p[key] as Value | undefined);
  },
};

const pad: CommandDef = {
  kind: "pad",
  title: "Pad",
  icon: "pad",
  type: "pad",
  ready: "Specify the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, length: "40", width: "20", height: "10", cornerRadius: "0", taperAngle: "0" }),
  blocks: () =>
    withPreview([
      { title: "Type", rows: [fixed("Type", "Rectangular")] },
      PLACEMENT(),
      { title: "Dimensions", rows: [number("length", "Length", "mm"), number("width", "Width", "mm"), number("height", "Height", "mm"), number("cornerRadius", "Corner Radius", "mm", "nonNegative"), number("taperAngle", "Taper Angle", "deg", "nonNegative")] },
    ]),
  params: (get) => ({ type: "pad", params: { ...placement(get), length: get.num("length"), width: get.num("width"), height: get.num("height"), ...optional(get, "cornerRadius"), ...optional(get, "taperAngle") } as P<"pad"> }),
  load(feature, load) {
    const p = paramsOf<P<"pad">>(feature);
    loadPlacement(load, p);
    for (const key of ["length", "width", "height", "cornerRadius", "taperAngle"] as const) load.num(key, p[key]);
  },
};

const slot: CommandDef = {
  kind: "slot",
  title: "Slot",
  icon: "slot",
  type: "slot",
  ready: "Specify the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, shape: "rectangular", width: "10", depth: "8", length: "40", cornerRadius: "2" }),
  blocks: (state) =>
    withPreview([
      { title: "Type", rows: [choice("shape", "Type", [["rectangular", "Rectangular"], ["ballEnd", "Ball-End"], ["uSlot", "U-Slot"]])] },
      PLACEMENT(),
      { title: "Dimensions", rows: [number("width", "Width", "mm"), number("depth", "Depth", "mm"), number("length", "Length", "mm"), ...(state.values.shape === "uSlot" ? [number("cornerRadius", "Corner Radius", "mm")] : [])] },
    ]),
  params(get) {
    const shape = get.text("shape");
    if (shape === "ballEnd" && !(get.value("depth") > get.value("width") / 2)) get.refuse("A ball-end slot must be deeper than half its width");
    const typed = shape === "uSlot" ? { shape, cornerRadius: get.num("cornerRadius") } : shape === "ballEnd" ? { shape } : {};
    return { type: "slot", params: { ...placement(get), ...typed, width: get.num("width"), depth: get.num("depth"), length: get.num("length") } as P<"slot"> };
  },
  load(feature, load) {
    const p = paramsOf<P<"slot"> & { cornerRadius?: Value }>(feature);
    loadPlacement(load, p);
    load.set("shape", (p.shape as string | undefined) ?? "rectangular");
    for (const key of ["width", "depth", "length", "cornerRadius"] as const) load.num(key, p[key]);
  },
};

const groove: CommandDef = {
  kind: "groove",
  title: "Groove",
  icon: "groove",
  type: "groove",
  ready: "Specify the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, shape: "rectangular", diameter: "20", width: "4", cornerRadius: "1" }),
  blocks: (state) =>
    withPreview([
      { title: "Type", rows: [choice("shape", "Type", [["rectangular", "Rectangular"], ["ballEnd", "Ball End"], ["uGroove", "U Groove"]])] },
      { title: "Placement", rows: [step("face", "Select Placement Face", "Select the cylindrical face", ["face"]), point("point", { optional: true, label: "Specify Location", cue: "Specify where along the axis the middle of the groove goes" })] },
      { title: "Dimensions", rows: [number("diameter", "Groove Diameter", "mm"), number("width", "Width", "mm"), ...(state.values.shape === "uGroove" ? [number("cornerRadius", "Corner Radius", "mm")] : [])] },
    ]),
  params(get) {
    const shape = get.text("shape");
    const at = get.point("point");
    const typed = shape === "uGroove" ? { shape, cornerRadius: get.num("cornerRadius") } : shape === "ballEnd" ? { shape } : {};
    return { type: "groove", params: { face: get.plane("face"), ...(at ? { point: at } : {}), ...typed, diameter: get.num("diameter"), width: get.num("width") } as unknown as P<"groove"> };
  },
  load(feature, load) {
    const p = paramsOf<P<"groove"> & { cornerRadius?: Value }>(feature);
    load.plane("face", p.face as never);
    load.point("point", p.point as PointRef | undefined);
    load.set("shape", (p.shape as string | undefined) ?? "rectangular");
    for (const key of ["diameter", "width", "cornerRadius"] as const) load.num(key, p[key]);
  },
};

/** The ISO metric sizes the engine holds (`engine/src/standards.cpp`): coarse pitch, then fine pitches. */
export const METRIC_SIZES: { size: string; fine: string[]; countersunk: boolean }[] = [
  ["M1.6", [], true], ["M2", [], true], ["M2.5", [], true], ["M3", [], true], ["M4", [], true], ["M5", [], true], ["M6", [], true],
  ["M8", ["1"], true], ["M10", ["1.25", "1"], true], ["M12", ["1.5", "1.25"], false], ["M14", ["1.5"], false], ["M16", ["1.5"], false],
  ["M20", ["2", "1.5"], false], ["M24", ["2", "1.5"], false], ["M30", ["2", "1.5"], false], ["M36", ["3", "2"], false],
].map(([size, fine, countersunk]) => ({ size: size as string, fine: fine as string[], countersunk: countersunk as boolean }));
export const SCREW_SIZES: [string, string][] = METRIC_SIZES.map(({ size }) => [size, size]);
export const THREAD_SIZES: [string, string][] = METRIC_SIZES.flatMap(({ size, fine }) => [[size, size] as [string, string], ...fine.map((pitch): [string, string] => [`${size}x${pitch}`, `${size} x ${pitch}`])]);

const THREAD_METHODS: [string, string][] = [["cut", "Cut"], ["rolled", "Rolled"], ["milled", "Milled"], ["ground", "Ground"]];

const thread: CommandDef = {
  kind: "thread",
  title: "Thread",
  icon: "thread",
  type: "thread",
  ready: "Click OK or MB2",
  defaults: () => ({ ...BASE, threadType: "symbolic", sizing: "fromFace", size: "M10", majorDiameter: "10", pitch: "1.5", full: "true", length: "10", handedness: "right", method: "cut", chamfer: "", includeInstances: "true" }),
  blocks(state) {
    const sizing = state.values.sizing ?? "fromFace";
    const symbolic = (state.values.threadType ?? "symbolic") === "symbolic";
    return withPreview([
      { title: "Thread Type", rows: [choice("threadType", "Thread Type", [["symbolic", "Symbolic"], ["detailed", "Detailed"]])] },
      { title: "Cylinder", rows: [step("face", "Select Cylinder", "Select a cylindrical face", ["face"])] },
      {
        title: "Size",
        rows: [
          choice("sizing", "Shaft Size", [["fromFace", "From the Face"], ["table", "From the Table"], ["manual", "Manual Input"]]),
          ...(sizing === "table" ? [choice("size", "Size", THREAD_SIZES)] : []),
          ...(sizing === "manual" ? [number("majorDiameter", "Major Diameter", "mm"), number("pitch", "Pitch", "mm")] : []),
        ],
      },
      { title: "Length", rows: [check("full", "Full Thread"), ...(state.values.full === "true" ? [] : [number("length", "Length", "mm")]), plane("startFace", "Select Start", "Select the plane or the face the thread starts at", true), toggle("reverse")] },
      {
        title: "Settings",
        rows: [
          choice("handedness", "Rotation", [["right", "Right Hand"], ["left", "Left Hand"]]),
          choice("method", "Method", THREAD_METHODS),
          check("chamfer", "Chamfer"),
          ...(symbolic ? [check("includeInstances", "Include Instances")] : []),
        ],
      },
    ]);
  },
  params(get) {
    const sizing = get.text("sizing") || "fromFace";
    const size = sizing === "table" ? { size: get.text("size") } : sizing === "manual" ? { majorDiameter: get.num("majorDiameter"), pitch: get.num("pitch") } : {};
    const start = get.given("startFace") ? { startFace: get.plane("startFace") } : {};
    const detailed = get.text("threadType") === "detailed";
    const method = get.text("method") || "cut";
    return {
      type: "thread",
      params: {
        ...(detailed ? { type: "detailed" } : {}),
        face: get.plane("face"),
        ...size,
        ...(get.on("full") ? {} : { length: get.num("length") }),
        ...start,
        ...(get.on("reverse") ? { reverse: true } : {}),
        ...(get.text("handedness") === "left" ? { handedness: "left" } : {}),
        ...(method !== "cut" ? { method } : {}),
        ...(get.on("chamfer") ? { chamfer: true } : {}),
        ...(detailed || get.on("includeInstances") ? {} : { includeInstances: false }),
      } as unknown as P<"thread">,
    };
  },
  load(feature, load) {
    const p = paramsOf<P<"thread"> & { type?: string; size?: string; majorDiameter?: Value; pitch?: Value; method?: string; chamfer?: boolean; includeInstances?: boolean }>(feature);
    load.set("threadType", p.type ?? "symbolic");
    load.plane("face", p.face as never);
    load.set("sizing", p.size ? "table" : p.majorDiameter !== undefined ? "manual" : "fromFace");
    load.set("size", p.size);
    load.num("majorDiameter", p.majorDiameter);
    load.num("pitch", p.pitch);
    load.set("full", p.length === undefined);
    load.num("length", p.length);
    load.plane("startFace", p.startFace as never);
    load.set("reverse", Boolean(p.reverse));
    load.set("handedness", p.handedness ?? "right");
    load.set("method", p.method ?? "cut");
    load.set("chamfer", Boolean(p.chamfer));
    load.set("includeInstances", p.includeInstances !== false);
  },
};

// --- layouts of patterns ------------------------------------------------------------------

export const LAYOUTS: [string, string][] = [["linear", "Linear"], ["circular", "Circular"], ["general", "General"], ["along", "Along"]];

/** The Pattern Definition blocks of Pattern Feature, Pattern Geometry and Pattern Face, as the layout stands. */
export function layoutBlocks(state: CommandState): Block[] {
  const layout = state.values.layout ?? "linear";
  if (layout === "circular")
    return [
      // A direction of the list places no axis: its point is asked for, never the origin taken in silence.
      { title: "Rotation Axis", rows: [vector("axis"), toggle("axis.reverse"), ...(state.values["axis.type"] && state.values["axis.type"] !== "inferred" ? [point("axisPoint", { cue: "Specify the point the rotation axis passes through", optional: !/^-?[xyz]c$/.test(state.values["axis.type"]) })] : [])] },
      { title: "Angular Direction", rows: spacingRows(state, "A", "deg") },
    ];
  if (layout === "general")
    return [
      { title: "From", rows: [point("from", { label: "Specify Point", cue: "Specify the point the original stands at" })] },
      { title: "To", rows: [step("to", "Specify Point", "Select the points the instances go to", ["sketchPoint", "pointFeature", "wireVertex", "vertex"], { multiple: true, intent: "point", rule: "sketchPoints" })] },
    ];
  if (layout === "along") {
    const percent = state.values.percent === "true";
    return [
      { title: "Path", rows: [step("path", "Select Path", "Select the path the instances follow", [...CURVE_ACCEPTS, "wireCurve", "curve", "sketch"], { multiple: true, intent: "curve", rule: "tangent" }), choice("pathMethod", "Path Method", [["translate", "Translate"], ["rigid", "Rigid"]])] },
      { title: "Spacing", rows: [check("percent", "% Arc Length"), ...spacingRows(state, "P", percent ? "" as never : "mm")] },
    ];
  }
  return [
    { title: "Direction 1", rows: [vector("direction1"), toggle("direction1.reverse"), ...spacingRows(state, "1", "mm"), check("symmetric1", "Symmetric")] },
    {
      title: "Direction 2",
      collapsed: state.values.useDirection2 !== "true",
      rows: [check("useDirection2", "Use Direction 2"), ...(state.values.useDirection2 === "true" ? [vector("direction2"), toggle("direction2.reverse"), ...spacingRows(state, "2", "mm"), check("symmetric2", "Symmetric")] : [])],
    },
  ];
}

/** A direction of the list chosen for the rotation axis: its point is the step in progress. */
export function layoutChanged(state: CommandState, id: string): CommandState {
  const type = state.values["axis.type"];
  return id === "axis.type" && state.values.layout === "circular" && type && type !== "inferred" ? { ...state, step: "axisPoint" } : state;
}

export const LAYOUT_DEFAULTS = { layout: "linear", spacing1: "countAndPitch", count1: "2", pitch1: "10", span1: "100", spacing2: "countAndPitch", count2: "2", pitch2: "10", span2: "100", spacingA: "countAndSpan", countA: "4", pitchA: "90", spanA: "360", spacingP: "countAndSpan", countP: "3", pitchP: "10", spanP: "100", pathMethod: "translate" };

export function layoutParams(get: Getter): Record<string, unknown> {
  const layout = get.text("layout") || "linear";
  if (layout === "circular") {
    if (get.direction("axis") && !get.point("axisPoint")) return get.refuse("Specify the point the rotation axis passes through");
    return { layout, axis: placedAxis(get, "axis", "axisPoint")!, angular: spacingOf(get, "A") };
  }
  if (layout === "general") {
    const to = get.points("to");
    if (to.length === 0) return get.refuse("Select the points the instances go to");
    const only = get.one("to");
    // All the free points of one sketch are what the engine stores as that sketch.
    const whole = to.length === 1 && only?.kind === "rule" && only.rule === "sketchPoints" ? { type: "sketch", sketch: only.feature } : to;
    return { layout, from: get.point("from") ?? get.refuse("Specify the point the original stands at"), to: whole };
  }
  if (layout === "along") {
    const path = get.curves("path");
    if (path.length === 0) return get.refuse("Select the path");
    return { layout, path: path.length === 1 ? path[0] : path, along: { ...spacingOf(get, "P"), ...(get.on("percent") ? { percent: true } : {}) }, ...(get.text("pathMethod") === "rigid" ? { pathMethod: "rigid" } : {}) };
  }
  const direction = (key: string) => ({ direction: get.axis(`direction${key}`)!, ...spacingOf(get, key), ...(get.on(`symmetric${key}`) ? { symmetric: true } : {}) });
  return { layout: "linear", direction1: direction("1"), ...(get.on("useDirection2") ? { direction2: direction("2") } : {}) };
}

type LooseLayout = { layout?: string; axis?: AxisRef; angular?: never; direction1?: { direction: AxisRef; symmetric?: boolean }; direction2?: { direction: AxisRef; symmetric?: boolean }; from?: PointRef; to?: unknown; path?: CurveRef | CurveRef[]; along?: { percent?: boolean }; pathMethod?: string };

export function loadLayout(load: Loader, p: LooseLayout): void {
  const layout = p.layout ?? "linear";
  load.set("layout", layout);
  if (layout === "circular") {
    loadPlacedAxis(load, "axis", "axisPoint", p.axis);
    // An axis of the WCS or of the datum frame passes through its origin: said as the point's coordinates.
    const through = p.axis && !Array.isArray(p.axis) ? (p.axis as { type?: string }).type : undefined;
    if (through === "wcs" || through === "datum") load.set("axisPoint.type", "coordinates");
    loadSpacing(load, "A", p.angular!);
  } else if (layout === "general") {
    load.point("from", p.from);
    const to = p.to as { type?: string; sketch?: number } | unknown[];
    if (Array.isArray(to)) load.points("to", to);
    else if (to?.type === "sketch") load.add("to", { kind: "rule", of: "point", rule: "sketchPoints", feature: to.sketch });
  } else if (layout === "along") {
    load.curves("path", p.path);
    loadSpacing(load, "P", p.along as never);
    load.set("percent", Boolean(p.along?.percent));
    load.set("pathMethod", p.pathMethod ?? "translate");
  } else {
    for (const key of ["1", "2"] as const) {
      const direction = key === "1" ? p.direction1 : p.direction2;
      if (!direction) continue;
      if (key === "2") load.set("useDirection2", true);
      load.axis(`direction${key}`, direction.direction);
      loadSpacing(load, key, direction as never);
      load.set(`symmetric${key}`, Boolean(direction.symmetric));
    }
  }
}

const patternGeometry: CommandDef = {
  kind: "patternGeometry",
  title: "Pattern Geometry",
  icon: "patternGeometry",
  type: "patternGeometry",
  ready: "Specify the spacing, then click OK or MB2",
  changed: layoutChanged,
  defaults: () => ({ ...BASE, ...LAYOUT_DEFAULTS }),
  blocks: (state, context) => withPreview([{ title: "Geometry to Pattern", rows: [BODY_STEP(context, "Select Object", "Select the body to pattern")] }, { title: "Pattern Definition", rows: [choice("layout", "Layout", LAYOUTS)] }, ...layoutBlocks(state)]),
  params: (get) => ({ type: "patternGeometry", params: { ...bodyParam(get), ...layoutParams(get) } as unknown as P<"patternGeometry"> }),
  load(feature, load) {
    const p = paramsOf<LooseLayout & { body?: string }>(feature);
    load.body("body", p.body);
    loadLayout(load, p);
  },
};

const patternFace: CommandDef = {
  kind: "patternFace",
  title: "Pattern Face",
  icon: "patternFace",
  type: "patternFace",
  ready: "Specify the spacing, then click OK or MB2",
  changed: layoutChanged,
  defaults: () => ({ ...BASE, ...LAYOUT_DEFAULTS }),
  blocks: (state) => withPreview([{ title: "Face", rows: [FACES("faces", "Select all the faces of a pocket, a hole or a boss", "featureFaces")] }, { title: "Pattern Definition", rows: [choice("layout", "Layout", LAYOUTS)] }, ...layoutBlocks(state)]),
  params: (get) => ({ type: "patternFace", params: { ...faces(get), ...layoutParams(get) } as unknown as P<"patternFace"> }),
  load(feature, load) {
    const p = paramsOf<LooseLayout & { faces?: string[]; body?: string }>(feature);
    loadFaces(load, p);
    loadLayout(load, p);
  },
};

const mirrorFace: CommandDef = {
  kind: "mirrorFace",
  title: "Mirror Face",
  icon: "mirrorFace",
  type: "mirrorFace",
  ready: "Click OK or MB2",
  defaults: () => ({ ...BASE }),
  blocks(state) {
    const made = (state.values["plane.type"] ?? "inferred") !== "inferred";
    const fresh = (state.values.planeOption ?? (made ? "new" : "existing")) === "new";
    return withPreview([
      { title: "Face", rows: [FACES("faces", "Select all the faces of a pocket, a hole or a boss", "featureFaces")] },
      {
        title: "Mirror Plane",
        rows: [
          choice("planeOption", "Plane", [["existing", "Existing Plane"], ["new", "New Plane"]]),
          fresh ? plane("plane", "Specify Plane", "Specify the mirror plane") : ({ ...plane("plane", "Select Plane", "Select the mirror plane"), existing: true } as Row),
        ],
      },
    ]);
  },
  changed(state, id) {
    if (id === "planeOption" && state.values.planeOption === "existing" && (state.values["plane.type"] ?? "inferred") !== "inferred") return { ...state, values: { ...state.values, "plane.type": "inferred" }, picks: { ...state.picks, plane: [] }, step: "plane" };
    if (id === "plane.type" && state.values["plane.type"] !== "inferred") return { ...state, values: { ...state.values, planeOption: "new" } };
    return state;
  },
  params: (get) => ({ type: "mirrorFace", params: { ...faces(get), plane: get.plane("plane") } as unknown as P<"mirrorFace"> }),
  load(feature, load) {
    const p = paramsOf<{ faces?: string[]; body?: string; plane: P<"mirrorFace">["plane"] }>(feature);
    loadFaces(load, p);
    load.plane("plane", p.plane);
  },
};

export const CORE_COMMANDS: CommandDef[] = [deleteFace, moveFace, moveObject, offsetRegion, replaceFace, resizeBlend, resizeHole, linearDimension, faceBlend, boundedPlane, thicken, sew, trimSheet, extendSheet, offsetSurface, variableOffset, variableOffsetFace, unsew, untrim, trimAndExtend, patch, throughCurves, ruled, swept, fillSurface, nSidedSurface, bridgeSurface, lawExtension, globalShaping, throughCurveMesh, patchOpenings, boss, pocket, pad, slot, groove, thread, patternGeometry, patternFace, mirrorFace];
