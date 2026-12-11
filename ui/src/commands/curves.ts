// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ArcParams, AxisRef, CircleParams, CurveRef, Feature, HelixParams, LineLimit, LineParams, PlaneRef, PointParams, PointRef, PolygonParams, RectangleParams, ReferenceFeatureParams, RegionRef, Section, SplineParams } from "../engine/types";
import { axisRef, BASE, booleanBlock, check, choice, CURVE_ACCEPTS, curveRef, fixed, number, plane, planeRef, point, POINT_ACCEPTS, pointRef, step, toggle, vector, withPreview, PLANE_ACCEPTS, type Accept, type Block, type CommandDef, type Getter, type Loader, type Picked, type Row } from "./model";

// Points and curves in space, and the sweeps along them, block by block as
// the reference modeler lists them. What the engine does not build (a line tangent
// to two curves, a projection toward a point, law-controlled helices) is absent.

type Params<T extends keyof ReferenceFeatureParams> = ReferenceFeatureParams[T];
const paramsOf = <T>(feature: Feature): T => feature.params as unknown as T;

// --- sections and chains of curves ----------------------------------------------------

/** What a chain of curves is picked from: curves in space, curves of sketches, whole sketches. */
const CHAIN: Accept[] = ["wireEdge", "wireCurve", "sketch", "curve"];

export const SECTION: Row = step("section", "Select Curve", "Select section geometry", ["sketch", "curve", "region", "wireEdge", "wireCurve"], { multiple: true, intent: "curve", rule: "infer" });

const inSpace = (picked: Picked): boolean => picked.kind === "wireEdge" || picked.kind === "wireCurve";

/** A rule of curves that starts from a curve of a sketch: it lies in the plane of that sketch. */
const sketchSeed = (picked: Picked): number | null => (picked.kind === "rule" && picked.seed?.kind === "curve" ? picked.seed.sketch : null);
/** What goes in the `section` list: curves in space, edges of bodies, and every rule of curves. */
const listed = (picked: Picked): boolean => inSpace(picked) || picked.kind === "edge" || picked.kind === "rule";

/**
 * A section taken from one sketch, made of curves in space, or both. A rule that starts from a curve
 * of a sketch is stored as a rule of the `section` list, with that sketch and none of its own curves,
 * so that its plane still gives the direction and the chain follows the sketch.
 */
export function sectionOf(get: Getter, regions = true): Section | { section: CurveRef[] } {
  const picks = get.picks("section");
  const others = picks.filter((picked) => !listed(picked));
  const section = picks.filter(listed).map((picked) => curveRef(get.context, picked));
  const withSection = section.length > 0 ? { section } : {};
  const first = others[0];
  if (!first) {
    const sketch = picks.map(sketchSeed).find((id) => id !== null);
    return sketch != null ? { sketch, curves: [], section } : { section };
  }
  if (first.kind === "sketch") return { sketch: first.id, ...withSection };
  if (first.kind === "region") {
    if (!regions) return get.refuse("This command sweeps whole curves: choose another Curve Rule than Region Boundary Curves");
    const found = others.flatMap((picked): RegionRef[] => (picked.kind === "region" ? [{ ...(picked.curves ? { curves: picked.curves } : {}), point: picked.point }] : []));
    return { sketch: first.sketch, regions: found, ...withSection };
  }
  if (first.kind === "curve") return { sketch: first.sketch, curves: others.flatMap((picked) => (picked.kind === "curve" ? [picked.entity] : [])), ...withSection };
  return get.refuse("Select the curves of a sketch, or curves in space, for the section");
}

export function loadSection(params: Partial<Section> & { section?: CurveRef | CurveRef[] }, load: Loader): void {
  if (params.section !== undefined) {
    load.curves("section", params.section);
    if (params.sketch === undefined || (params.curves !== undefined && params.curves.length === 0)) return;
  }
  if (params.sketch === undefined) return;
  const sketch = params.sketch;
  if (params.regions) load.add("section", ...params.regions.map((region): Picked => ({ kind: "region", sketch, ...(region.curves ? { curves: region.curves } : {}), point: region.point ?? [0, 0] })));
  else if (params.curves) load.add("section", ...params.curves.map((entity): Picked => ({ kind: "curve", sketch, entity })));
  else load.add("section", { kind: "sketch", id: sketch });
}

const chain = (id: string, label: string, cue: string, more: Accept[] = []): Row => step(id, label, cue, [...CHAIN, ...more], { multiple: true, intent: "curve", rule: "infer" });

/** One reference when one curve is held, a list otherwise: what the engine stores back. */
const oneOrMany = (refs: CurveRef[]): CurveRef | CurveRef[] => (refs.length === 1 ? refs[0]! : refs);

/** Support plane: the one selected, else XC-YC of the WCS, which the engine takes by default while it is the absolute system. */
function supportPlane(get: Getter, id = "plane"): { plane?: PlaneRef } {
  const picked = get.one(id);
  if (picked) return { plane: planeRef(get.context, picked) };
  return get.context.wcs ? { plane: { type: "wcs", plane: "XY" } as unknown as PlaneRef } : {};
}

const SUPPORT: Block = { title: "Support Plane", rows: [plane("plane", "Select Plane", "Select the plane the curve lies parallel to", true)] };

// --- Point ----------------------------------------------------------------------------

const pointCommand: CommandDef = {
  kind: "point",
  title: "Point",
  icon: "point",
  type: "point",
  wireframe: true,
  ready: "Click OK or MB2 to create the point",
  defaults: () => ({ ...BASE }),
  blocks: () => withPreview([{ title: "Point", rows: [{ ...point("point", { free: true }), full: true } as Row] }], false),
  params(get) {
    const built = get.pointParams("point");
    return built ? { type: "point", params: built } : { missing: "Specify the point" };
  },
  load(feature, load) {
    load.pointParams("point", paramsOf<PointParams>(feature));
  },
};

// --- Line -----------------------------------------------------------------------------

const END_OPTIONS: [string, string][] = [["point", "Point"], ["vector", "Along Vector"], ["tangent", "Tangent"], ["atAngle", "At Angle"], ["normal", "Normal"]];
const LIMITS: [string, string][] = [["atPoint", "At Point"], ["value", "Value"]];
const LINEAR: Accept[] = ["edge", "datumAxis", "axisFeature", "sketchLine", "wireEdge"];

const line: CommandDef = {
  kind: "line",
  title: "Line",
  icon: "line",
  type: "line",
  wireframe: true,
  ready: "Click OK or MB2 to create the line",
  defaults: () => ({ ...BASE, endOption: "point", startLimit: "atPoint", startValue: "0", endLimit: "atPoint", endValue: "50", angle: "45" }),
  blocks(state) {
    const option = state.values.endOption ?? "point";
    const through = option === "point" || option === "tangent";
    const end: Record<string, Row[]> = {
      point: [point("end", { free: true, label: "Specify End Point", cue: "Specify the end point" })],
      vector: [vector("direction", { cue: "Select an object to infer the direction of the line" }), toggle("direction.reverse")],
      tangent: [step("curve", "Select Object", "Select the arc or the circle the line is tangent to", CURVE_ACCEPTS), check("alternate", "Alternate Solution")],
      atAngle: [step("reference", "Select Object", "Select the line the angle is measured from", LINEAR), number("angle", "Angle", "deg", "any")],
      normal: [step("face", "Select Object", "Select the face or the plane the line is normal to", PLANE_ACCEPTS)],
    };
    const limit = (side: "start" | "end"): Row[] => {
      const title = side === "start" ? "Start Limit" : "End Limit";
      // A line given by a direction has no end point to stop at: its end is a distance.
      const fixedValue = side === "end" && !through;
      const type = fixedValue ? "value" : (state.values[`${side}Limit`] ?? "atPoint");
      return [fixedValue ? fixed(title, "Value") : choice(`${side}Limit`, title, LIMITS), ...(type === "value" ? [number(`${side}Value`, "Distance", "mm", "any", { aria: `${title} Distance`, name: title })] : [])];
    };
    return withPreview(
      [
        { title: "Start Point", rows: [point("start", { free: true, label: "Specify Start Point", cue: "Specify the start point" })] },
        { title: "End Point or Direction", rows: [choice("endOption", "End Option", END_OPTIONS), ...(end[option] ?? [])] },
        ...(option === "atAngle" ? [{ title: "Support Plane", rows: [plane("plane", "Select Plane", "Select the plane the angle is measured in", true)] }] : []),
        { title: "Limits", rows: [...limit("start"), ...limit("end")] },
      ],
      false,
    );
  },
  params(get) {
    const option = get.text("endOption");
    const start = get.point("start") ?? get.refuse("Specify the start point");
    const through = option === "point" || option === "tangent";
    const limit = (side: "start" | "end"): LineLimit | undefined => (side === "end" && !through ? get.num("endValue") : get.text(`${side}Limit`) === "value" ? get.num(`${side}Value`) : undefined);
    const limits = { ...(limit("start") !== undefined ? { start: limit("start") } : {}), ...(limit("end") !== undefined ? { end: limit("end") } : {}) };
    let params: LineParams;
    if (option === "vector") params = { type: "pointAndDirection", point: start, direction: get.axis("direction") ?? get.refuse("Specify the direction"), ...limits };
    else if (option === "tangent") params = { type: "tangent", point: start, curve: get.curves("curve")[0]!, ...(get.on("alternate") ? { alternate: true } : {}), ...limits };
    else if (option === "atAngle") params = { type: "atAngle", point: start, reference: axisRef(get.context, get.one("reference")!), angle: get.num("angle"), ...(get.given("plane") ? { plane: get.plane("plane") } : {}), ...limits };
    else if (option === "normal") params = { type: "normalToFace", point: start, face: get.plane("face"), ...limits };
    else params = { type: "twoPoints", points: [start, get.point("end") ?? get.refuse("Specify the end point")], ...limits };
    return { type: "line", params };
  },
  load(feature, load) {
    const p = paramsOf<LineParams>(feature);
    const side = (name: "start" | "end", limit: LineLimit | undefined) => {
      if (limit === undefined || (typeof limit === "object" && limit.type !== "value")) return;
      load.set(`${name}Limit`, "value");
      load.num(`${name}Value`, typeof limit === "object" ? limit.value : limit);
    };
    side("start", p.start);
    side("end", p.end ?? p.length);
    if (p.type === "pointAndDirection") {
      load.set("endOption", "vector");
      load.point("start", p.point as PointRef);
      load.axis("direction", p.direction as AxisRef);
    } else if (p.type === "tangent") {
      load.set("endOption", "tangent");
      load.point("start", p.point as PointRef);
      load.curves("curve", p.curve);
      load.set("alternate", Boolean(p.alternate));
    } else if (p.type === "atAngle") {
      load.set("endOption", "atAngle");
      load.point("start", p.point as PointRef);
      load.line("reference", p.reference as AxisRef);
      load.num("angle", p.angle);
      load.plane("plane", p.plane as PlaneRef | undefined);
    } else if (p.type === "normalToFace") {
      load.set("endOption", "normal");
      load.point("start", p.point as PointRef);
      load.plane("face", p.face as PlaneRef);
    } else {
      load.set("endOption", "point");
      load.point("start", p.points[0] as PointRef);
      load.point("end", p.points[1] as PointRef);
    }
  },
};

// --- Arc/Circle -----------------------------------------------------------------------

const ARC_TYPES: [string, string][] = [["threePoints", "Three Point Arc"], ["centre", "Arc/Circle from Center"], ["centreRadius", "Center and Radius"]];

const arc: CommandDef = {
  kind: "arc",
  title: "Arc/Circle",
  icon: "arc",
  type: ["arc", "circle"],
  wireframe: true,
  ready: "Click OK or MB2 to create the arc",
  defaults: () => ({ ...BASE, type: "threePoints", radius: "25", startAngle: "0", endAngle: "90" }),
  blocks(state) {
    const type = state.values.type ?? "threePoints";
    const full = state.values.full === "true";
    const typed: Record<string, Block[]> = {
      threePoints: [
        { title: "Start Point", rows: [point("start", { free: true, label: "Specify Start Point", cue: "Specify the start point" })] },
        { title: "End Point", rows: [point("end", { free: true, label: "Specify End Point", cue: "Specify the end point" })] },
        { title: "Mid Point", rows: [point("mid", { free: true, label: "Specify Mid Point", cue: "Specify a point the arc passes through" })] },
      ],
      centre: [
        { title: "Center Point", rows: [point("center", { free: true, label: "Specify Center Point", cue: "Specify the centre" })] },
        { title: "Through Point", rows: [point("start", { free: true, label: "Specify Through Point", cue: "Specify the point the arc starts at" })] },
        { title: "End Point", rows: [point("end", { free: true, label: "Specify End Point", cue: "Specify the point the arc turns to" })] },
      ],
      centreRadius: [{ title: "Center Point", rows: [point("center", { free: true, optional: true, label: "Specify Center Point", cue: "Specify the centre" })] }, { title: "Size", rows: [number("radius", "Radius", "mm")] }, SUPPORT],
    };
    return withPreview(
      [
        { title: "Type", rows: [choice("type", "Type", ARC_TYPES)] },
        ...(typed[type] ?? []),
        { title: "Limits", rows: [check("full", "Full Circle"), ...(type === "centreRadius" && !full ? [number("startAngle", "Start Angle", "deg", "any"), number("endAngle", "End Angle", "deg", "any")] : []), ...(full ? [] : [check("complement", "Complement Arc")])] },
      ],
      false,
    );
  },
  changed(state, id) {
    // An arc from its centre and a radius is a whole circle until angles are given.
    return id === "type" && state.values.type === "centreRadius" && state.editing === null ? { ...state, values: { ...state.values, full: "true" } } : state;
  },
  params(get) {
    const type = get.text("type");
    const full = get.on("full");
    const more = { ...(full ? { full: true } : {}), ...(get.on("complement") && !full ? { complement: true } : {}) };
    const need = (id: string, what: string): PointRef => get.point(id) ?? get.refuse(`Specify ${what}`);
    let params: ArcParams;
    if (type === "centre") params = { type, center: need("center", "the centre"), startPoint: need("start", "the through point"), endPoint: need("end", "the end point"), ...more };
    else if (type === "centreRadius") {
      const center = get.point("center");
      params = { type, ...(center ? { center } : {}), radius: get.num("radius"), ...supportPlane(get), ...(full ? {} : { startAngle: get.num("startAngle"), endAngle: get.num("endAngle") }), ...more };
    } else params = { type: "threePoints", startPoint: need("start", "the start point"), midPoint: need("mid", "the mid point"), endPoint: need("end", "the end point"), ...more };
    return { type: "arc", params };
  },
  load(feature, load) {
    const p = paramsOf<ArcParams & CircleParams>(feature);
    const circle = (feature.type as string) === "circle";
    const type = p.type ?? (circle ? "centreRadius" : "threePoints");
    load.set("type", type);
    load.set("full", circle || Boolean((p as ArcParams).full));
    load.set("complement", Boolean((p as ArcParams).complement));
    if (p.type === "centre") {
      load.point("center", p.center as PointRef);
      load.point("start", p.startPoint as PointRef);
      load.point("end", p.endPoint as PointRef);
    } else if (type === "centreRadius") {
      const q = p as Extract<ArcParams, { type: "centreRadius" }> & { radius?: number | string; diameter?: number | string };
      load.point("center", q.center as PointRef | undefined);
      if (q.radius !== undefined) load.num("radius", q.radius);
      else if (typeof q.diameter === "number") load.num("radius", q.diameter / 2);
      else if (q.diameter !== undefined) load.num("radius", `(${q.diameter})/2`);
      load.plane("plane", q.plane as PlaneRef | undefined);
      load.num("startAngle", q.startAngle);
      load.num("endAngle", q.endAngle);
    } else {
      const q = p as { startPoint?: PointRef; midPoint?: PointRef; endPoint?: PointRef; points?: PointRef[] };
      load.point("start", q.startPoint ?? q.points?.[0]);
      load.point("mid", q.midPoint ?? q.points?.[1]);
      load.point("end", q.endPoint ?? q.points?.[2]);
    }
  },
};

// --- Rectangle and Polygon ------------------------------------------------------------

const rectangle: CommandDef = {
  kind: "rectangle",
  title: "Rectangle",
  icon: "rectangle",
  type: "rectangle",
  wireframe: true,
  ready: "Click OK or MB2 to create the rectangle",
  defaults: () => ({ ...BASE, type: "twoPoints", width: "100", height: "50", angle: "0" }),
  blocks(state) {
    const sized = state.values.type === "originAndSize";
    return withPreview(
      [
        { title: "Type", rows: [choice("type", "Type", [["twoPoints", "By 2 Points"], ["originAndSize", "Origin and Size"]])] },
        ...(sized
          ? [{ title: "Origin", rows: [point("origin", { free: true, optional: true, label: "Specify Origin", cue: "Specify the corner the rectangle starts at" })] }, { title: "Size", rows: [number("width", "Width", "mm"), number("height", "Height", "mm"), number("angle", "Rotation", "deg", "any")] }]
          : [{ title: "Corners", rows: [point("point", { free: true, label: "Specify Point 1", cue: "Specify the first corner" }), point("point2", { free: true, label: "Specify Point 2", cue: "Specify the opposite corner" })] }]),
        SUPPORT,
      ],
      false,
    );
  },
  params(get) {
    const support = supportPlane(get);
    if (get.text("type") === "originAndSize") {
      const origin = get.point("origin");
      const params: RectangleParams = { type: "originAndSize", ...(origin ? { origin } : {}), width: get.num("width"), height: get.num("height"), ...(get.value("angle") !== 0 ? { angle: get.num("angle") } : {}), ...support };
      return { type: "rectangle", params };
    }
    const params: RectangleParams = { type: "twoPoints", point: get.point("point") ?? get.refuse("Specify the first corner"), point2: get.point("point2") ?? get.refuse("Specify the opposite corner"), ...support };
    return { type: "rectangle", params };
  },
  load(feature, load) {
    const p = paramsOf<RectangleParams>(feature);
    load.plane("plane", p.plane as PlaneRef | undefined);
    if (p.type === "originAndSize") {
      load.set("type", "originAndSize");
      load.point("origin", p.origin as PointRef | undefined);
      load.num("width", p.width);
      load.num("height", p.height);
      load.num("angle", p.angle ?? 0);
    } else {
      load.set("type", "twoPoints");
      load.point("point", p.point as PointRef);
      load.point("point2", p.point2 as PointRef);
    }
  },
};

const polygon: CommandDef = {
  kind: "polygon",
  title: "Polygon",
  icon: "polygon",
  type: "polygon",
  wireframe: true,
  ready: "Click OK or MB2 to create the polygon",
  defaults: () => ({ ...BASE, sides: "6", sizeType: "inscribedRadius", radius: "25", sideLength: "25", angle: "0" }),
  blocks(state) {
    const side = state.values.sizeType === "sideLength";
    return withPreview(
      [
        { title: "Center Point", rows: [point("center", { free: true, optional: true, label: "Specify Center Point", cue: "Specify the centre of the polygon" })] },
        { title: "Sides", rows: [number("sides", "Number of Sides", "", "count")] },
        { title: "Size", rows: [choice("sizeType", "Size", [["inscribedRadius", "Inscribed Radius"], ["circumscribedRadius", "Circumscribed Radius"], ["sideLength", "Side Length"]]), side ? number("sideLength", "Length", "mm") : number("radius", "Radius", "mm"), number("angle", "Rotation", "deg", "any")] },
        SUPPORT,
      ],
      false,
    );
  },
  params(get) {
    if (!(get.value("sides") >= 3)) get.refuse("A polygon has 3 sides or more");
    const center = get.point("center");
    const size = get.text("sizeType") === "sideLength" ? { sizeType: "sideLength" as const, sideLength: get.num("sideLength") } : { sizeType: get.text("sizeType") as "inscribedRadius" | "circumscribedRadius", radius: get.num("radius") };
    const params: PolygonParams = { ...(center ? { center } : {}), sides: get.num("sides"), ...size, ...(get.value("angle") !== 0 ? { angle: get.num("angle") } : {}), ...supportPlane(get) };
    return { type: "polygon", params };
  },
  load(feature, load) {
    const p = paramsOf<PolygonParams>(feature);
    load.point("center", p.center as PointRef | undefined);
    load.num("sides", p.sides);
    load.set("sizeType", p.sizeType ?? "inscribedRadius");
    if ("sideLength" in p) load.num("sideLength", p.sideLength);
    else load.num("radius", p.radius);
    load.num("angle", p.angle ?? 0);
    load.plane("plane", p.plane as PlaneRef | undefined);
  },
};

// --- Helix ----------------------------------------------------------------------------

const helix: CommandDef = {
  kind: "helix",
  title: "Helix",
  icon: "helix",
  type: "helix",
  wireframe: true,
  ready: "Specify the size, the pitch and the length, then click OK or MB2",
  defaults: () => ({ ...BASE, "axis.type": "zc", sizeType: "diameter", size: "20", pitch: "5", method: "turns", turns: "5", height: "25", startAngle: "0", handedness: "right" }),
  blocks(state) {
    const radius = state.values.sizeType === "radius";
    const turns = state.values.method !== "limits";
    return withPreview(
      [
        { title: "Type", rows: [fixed("Type", "Along Vector")] },
        { title: "Orientation", rows: [vector("axis", { optional: true, cue: "Select an object to infer the axis of the helix" }), toggle("axis.reverse"), point("point", { optional: true, cue: "Specify the centre of the base of the helix" }), number("startAngle", "Angle", "deg", "any")] },
        { title: "Size", rows: [choice("sizeType", "Size", [["diameter", "Diameter"], ["radius", "Radius"]]), fixed("Law Type", "Constant"), number("size", "Value", "mm", "positive", { aria: radius ? "Radius" : "Diameter", name: radius ? "Radius" : "Diameter" })] },
        { title: "Pitch", rows: [fixed("Law Type", "Constant"), number("pitch", "Value", "mm", "positive", { aria: "Pitch", name: "Pitch" })] },
        { title: "Length", rows: [choice("method", "Method", [["turns", "Turns"], ["limits", "Limits"]]), turns ? number("turns", "Number of Turns", "") : number("height", "End Limit", "mm")] },
        { title: "Settings", rows: [choice("handedness", "Turn Direction", [["right", "Right Hand"], ["left", "Left Hand"]])] },
      ],
      false,
    );
  },
  params(get) {
    const axis = get.axis("axis");
    const at = get.point("point");
    const size = get.text("sizeType") === "radius" ? { radius: get.num("size") } : { diameter: get.num("size") };
    const length = get.text("method") === "limits" ? { height: get.num("height") } : { turns: get.num("turns") };
    const params: HelixParams = { ...(axis ? { axis } : {}), ...(at ? { point: at } : {}), ...size, pitch: get.num("pitch"), ...length, ...(get.value("startAngle") !== 0 ? { startAngle: get.num("startAngle") } : {}), ...(get.text("handedness") === "left" ? { handedness: "left" as const } : {}) };
    return { type: "helix", params };
  },
  load(feature, load) {
    const p = paramsOf<HelixParams>(feature);
    if (p.axis) {
      load.set("axis.type", "inferred");
      load.axis("axis", p.axis as AxisRef);
    }
    load.point("point", p.point as PointRef | undefined);
    load.set("sizeType", "radius" in p ? "radius" : "diameter");
    load.num("size", "radius" in p ? p.radius : p.diameter);
    load.num("pitch", p.pitch);
    load.set("method", "height" in p ? "limits" : "turns");
    if ("height" in p) load.num("height", p.height);
    else load.num("turns", p.turns);
    load.num("startAngle", p.startAngle ?? 0);
    load.set("handedness", p.handedness ?? "right");
  },
};

// --- Studio Spline --------------------------------------------------------------------

const spline: CommandDef = {
  kind: "spline",
  title: "Spline",
  icon: "spline",
  type: "spline",
  wireframe: true,
  ready: "Specify more points, or click OK or MB2",
  defaults: () => ({ ...BASE }),
  blocks: () =>
    withPreview(
      [
        { title: "Type", rows: [fixed("Type", "Through Points")] },
        { title: "Point Location", rows: [step("points", "Specify Point", "Specify the points the spline passes through, in order", [...POINT_ACCEPTS, "location"], { multiple: true })] },
        { title: "Parameterization", rows: [fixed("Degree", "3"), check("closed", "Closed")] },
      ],
      false,
    ),
  params(get) {
    const points = get.picks("points").map((picked) => pointRef(get.context, picked));
    const closed = get.on("closed");
    if (points.length < (closed ? 3 : 2)) return { missing: closed ? "A closed spline passes through 3 points or more" : "A spline passes through 2 points or more" };
    const params: SplineParams = { points, ...(closed ? { closed: true } : {}) };
    return { type: "spline", params };
  },
  load(feature, load) {
    const p = paramsOf<SplineParams>(feature);
    for (const each of p.points) load.pointPick("points", each as PointRef);
    load.set("closed", Boolean(p.closed));
  },
};

// --- derived curves -------------------------------------------------------------------

const projectCurve: CommandDef = {
  kind: "projectCurve",
  title: "Project Curve",
  icon: "projectCurve",
  type: "projectCurve",
  wireframe: true,
  ready: "Click OK or MB2 to project the curves",
  defaults: () => ({ ...BASE, direction: "normal" }),
  blocks(state) {
    return withPreview(
      [
        { title: "Curves or Points to Project", rows: [chain("curves", "Select Curve", "Select the curves to project", ["edge"])] },
        { title: "Objects to Project To", rows: [step("onto", "Select Object", "Select the face or the plane to project onto", PLANE_ACCEPTS)] },
        { title: "Projection Direction", rows: [choice("direction", "Direction", [["normal", "Along Face Normal"], ["vector", "Along Vector"]]), ...(state.values.direction === "vector" ? [vector("vector"), toggle("vector.reverse")] : [])] },
      ],
      false,
    );
  },
  params(get) {
    const direction = get.text("direction") === "vector" ? (get.axis("vector") ?? get.refuse("Specify the vector")) : undefined;
    return { type: "projectCurve", params: { curves: oneOrMany(get.curves("curves")), onto: get.plane("onto"), ...(direction ? { direction } : {}) } };
  },
  load(feature, load) {
    const p = paramsOf<Params<"projectCurve">>(feature);
    load.curves("curves", p.curves);
    load.plane("onto", p.onto as PlaneRef);
    if (p.direction && p.direction !== "normal") {
      load.set("direction", "vector");
      load.axis("vector", p.direction as AxisRef);
    }
  },
};

const OPERAND: Accept[] = ["face", "datumPlane", "planeFeature"];

const intersectionCurve: CommandDef = {
  kind: "intersectionCurve",
  title: "Intersection Curve",
  icon: "intersectionCurve",
  type: "intersectionCurve",
  wireframe: true,
  ready: "Click OK or MB2 to create the intersection curve",
  defaults: () => ({ ...BASE, set1: "face", set2: "face" }),
  blocks(state) {
    const set = (id: "set1" | "set2", title: string): Block => {
      const body = state.values[id] === "body";
      return { title, rows: [choice(id, "Object", [["face", "Face or Plane"], ["body", "Whole Body"]]), body ? step(`${id}Object`, "Select Body", "Select the body to intersect", ["body"]) : step(`${id}Object`, "Select Face", "Select a face or a plane to intersect", OPERAND)] };
    };
    return withPreview([set("set1", "Set 1"), set("set2", "Set 2")], false);
  },
  changed(state, id) {
    return id === "set1" || id === "set2" ? { ...state, picks: { ...state.picks, [`${id}Object`]: [] } } : state;
  },
  params(get) {
    const operand = (id: string) => (get.text(id) === "body" ? { type: "body" as const, name: get.body(`${id}Object`) ?? get.refuse("Select the body") } : get.plane(`${id}Object`));
    return { type: "intersectionCurve", params: { object: operand("set1"), object2: operand("set2") } };
  },
  load(feature, load) {
    const p = paramsOf<Params<"intersectionCurve">>(feature);
    for (const [id, operand] of [["set1", p.object], ["set2", p.object2]] as const) {
      const name = typeof operand === "string" || typeof operand === "number" ? String(operand) : (operand as { type?: string; name?: string }).type === "body" ? String((operand as { name: string }).name) : null;
      if (name !== null) {
        load.set(id, "body");
        load.body(`${id}Object`, name);
      } else load.plane(`${id}Object`, operand as PlaneRef);
    }
  },
};

const offsetCurve: CommandDef = {
  kind: "offsetCurve",
  title: "Offset Curve",
  icon: "offsetCurve",
  type: "offsetCurve",
  wireframe: true,
  ready: "Specify the distance, then click OK or MB2",
  defaults: () => ({ ...BASE, distance: "5" }),
  blocks: () =>
    withPreview(
      [
        { title: "Type", rows: [fixed("Type", "Distance")] },
        { title: "Curve", rows: [chain("curve", "Select Curve", "Select the curves to offset: one chain in a plane")] },
        { title: "Offset", rows: [number("distance", "Distance", "mm"), toggle("reverse")] },
        { title: "Offset Plane", collapsed: true, rows: [plane("plane", "Specify Plane", "Select the plane of the offset: needed for a single line", true)] },
      ],
      false,
    ),
  params(get) {
    return { type: "offsetCurve", params: { curve: oneOrMany(get.curves("curve")), distance: get.num("distance"), ...(get.given("plane") ? { plane: get.plane("plane") } : {}), ...(get.on("reverse") ? { reverse: true } : {}) } };
  },
  load(feature, load) {
    const p = paramsOf<Params<"offsetCurve">>(feature);
    load.curves("curve", p.curve);
    load.num("distance", p.distance);
    load.plane("plane", p.plane as PlaneRef | undefined);
    load.set("reverse", Boolean(p.reverse));
  },
};

const compositeCurve: CommandDef = {
  kind: "compositeCurve",
  title: "Composite Curve",
  icon: "compositeCurve",
  type: ["compositeCurve", "extractCurve"],
  wireframe: true,
  ready: "Select more curves, or click OK or MB2",
  defaults: () => ({ ...BASE }),
  blocks: () => withPreview([{ title: "Curve", rows: [chain("curves", "Select Curve", "Select the curves or the edges to copy as one curve", ["edge"])] }], false),
  params: (get) => ({ type: "compositeCurve", params: { curves: get.curves("curves") } }),
  load(feature, load) {
    const p = paramsOf<Params<"compositeCurve"> & { edges?: (string | CurveRef)[]; body?: string }>(feature);
    if (p.curves) load.curves("curves", p.curves);
    // An Extract Curve of edges reopens as the composite of the same edges.
    for (const edge of p.edges ?? []) load.curves("curves", typeof edge === "string" ? { type: "edge", name: edge, ...(p.body ? { body: p.body } : {}) } : edge);
  },
};

const CONTINUITY: [string, string][] = [["G0", "G0 (Position)"], ["G1", "G1 (Tangent)"], ["G2", "G2 (Curvature)"]];
const POSITION: [string, string][] = [["percent", "% Arc Length"], ["arcLength", "Arc Length"], ["parameter", "Parameter"]];
type BridgeEnd = "1" | "2";
type BridgeParams = Params<"bridgeCurve">;

const bridgeCurve: CommandDef = {
  kind: "bridgeCurve",
  title: "Bridge Curve",
  icon: "bridgeCurve",
  type: "bridgeCurve",
  wireframe: true,
  ready: "Click OK or MB2 to create the bridge curve",
  defaults: () => ({ ...BASE, constraint: "1", continuity1: "G1", continuity2: "G1", position1: "percent", position2: "percent", value1: "100", value2: "0", magnitude1: "1", magnitude2: "1" }),
  blocks(state) {
    const end = (state.values.constraint === "2" ? "2" : "1") as BridgeEnd;
    const position = state.values[`position${end}`];
    return withPreview(
      [
        { title: "Start Object", rows: [chain("curve1", "Select Curve", "Select the curve the bridge starts from")] },
        { title: "End Object", rows: [chain("curve2", "Select Curve", "Select the curve the bridge ends on")] },
        {
          title: "Connectivity",
          rows: [
            choice("constraint", "Specify Constraint", [["1", "Start"], ["2", "End"]]),
            choice(`continuity${end}`, "Continuity", CONTINUITY),
            choice(`position${end}`, "Position", POSITION),
            number(`value${end}`, position === "arcLength" ? "Arc Length" : position === "parameter" ? "Parameter" : "% Arc Length", position === "arcLength" ? "mm" : "", "nonNegative"),
            toggle(`reverse${end}`),
          ],
        },
        { title: "Shape Control", rows: [fixed("Method", "Tangent Magnitude"), number("magnitude1", "Start", "", "positive"), number("magnitude2", "End", "", "positive")] },
      ],
      false,
    );
  },
  params(get) {
    const params: Record<string, unknown> = {};
    for (const end of ["1", "2"] as const) {
      params[`curve${end}`] = oneOrMany(get.curves(`curve${end}`));
      if (get.text(`continuity${end}`) !== "G1") params[`continuity${end}`] = get.text(`continuity${end}`);
      params[`${get.text(`position${end}`) || "percent"}${end}`] = get.num(`value${end}`);
      if (get.value(`magnitude${end}`) !== 1) params[`magnitude${end}`] = get.num(`magnitude${end}`);
      if (get.on(`reverse${end}`)) params[`reverse${end}`] = true;
    }
    return { type: "bridgeCurve", params: params as unknown as BridgeParams };
  },
  load(feature, load) {
    const p = paramsOf<Record<string, unknown>>(feature);
    for (const end of ["1", "2"] as const) {
      const curve = p[`curve${end}`] as BridgeParams["curve1"];
      if (curve) load.curves(`curve${end}`, curve);
      load.set(`continuity${end}`, (p[`continuity${end}`] as string | undefined) ?? "G1");
      const position = POSITION.map(([key]) => key).find((key) => p[`${key}${end}`] !== undefined);
      load.set(`position${end}`, position ?? "percent");
      if (position) load.num(`value${end}`, p[`${position}${end}`] as BridgeParams["percent1"]);
      if (p[`magnitude${end}`] !== undefined) load.num(`magnitude${end}`, p[`magnitude${end}`] as BridgeParams["magnitude1"]);
      load.set(`reverse${end}`, Boolean(p[`reverse${end}`]));
    }
  },
};

export const CURVES: CommandDef[] = [pointCommand, line, arc, rectangle, polygon, helix, spline, projectCurve, intersectionCurve, offsetCurve, compositeCurve, bridgeCurve];

// --- sweeps along curves --------------------------------------------------------------

const sweepAlongGuide: CommandDef = {
  kind: "sweepAlongGuide",
  title: "Sweep along Guide",
  icon: "sweep",
  type: "sweepAlongGuide",
  ready: "Click OK or MB2 to sweep the section",
  defaults: () => ({ ...BASE, boolean: "none", offset1: "0", offset2: "0" }),
  blocks: (state, context) =>
    withPreview([
      { title: "Section", rows: [SECTION] },
      { title: "Guide", rows: [chain("guide", "Select Curve", "Select the guide: one chain of curves", ["edge"])] },
      { title: "Offsets", rows: [number("offset1", "First Offset", "mm", "any"), number("offset2", "Second Offset", "mm", "any")] },
      booleanBlock(state, context, false),
    ]),
  params(get) {
    const walled = get.value("offset1") !== 0 || get.value("offset2") !== 0;
    if (walled && get.value("offset1") === get.value("offset2")) get.refuse("The First Offset and the Second Offset must differ");
    const offset = walled ? { offset: { type: "twoSided" as const, ...(get.value("offset1") !== 0 ? { start: get.num("offset1") } : {}), end: get.num("offset2") } } : {};
    const section = sectionOf(get, false);
    if (walled && "section" in section && ([] as CurveRef[]).concat(section.section ?? []).length > 0) get.refuse("An offset of the section is not available for curves in space");
    return { type: "sweepAlongGuide", params: { ...section, guide: oneOrMany(get.curves("guide")), ...offset, ...get.combination() } };
  },
  load(feature, load) {
    const p = paramsOf<Params<"sweepAlongGuide">>(feature);
    loadSection(p, load);
    load.curves("guide", p.guide);
    if (p.offset?.type === "twoSided") {
      load.num("offset1", p.offset.start ?? 0);
      load.num("offset2", p.offset.end);
    } else if (p.offset?.type === "symmetric") {
      load.num("offset1", typeof p.offset.end === "number" ? -p.offset.end : `-(${p.offset.end})`);
      load.num("offset2", p.offset.end);
    }
    load.combination(p);
  },
};

const tube: CommandDef = {
  kind: "tube",
  title: "Tube",
  icon: "tube",
  type: "tube",
  ready: "Specify the diameters, then click OK or MB2",
  defaults: () => ({ ...BASE, outerDiameter: "10", innerDiameter: "0", boolean: "none" }),
  blocks: (state, context) =>
    withPreview([{ title: "Path", rows: [chain("path", "Select Curve", "Select the path: one smooth chain of curves", ["edge"])] }, { title: "Cross Section", rows: [number("outerDiameter", "Outer Diameter", "mm"), number("innerDiameter", "Inner Diameter", "mm", "nonNegative")] }, booleanBlock(state, context, false)]),
  params(get) {
    if (!(get.value("innerDiameter") < get.value("outerDiameter"))) get.refuse("The Inner Diameter must be less than the Outer Diameter");
    return { type: "tube", params: { path: oneOrMany(get.curves("path")), outerDiameter: get.num("outerDiameter"), ...(get.value("innerDiameter") !== 0 ? { innerDiameter: get.num("innerDiameter") } : {}), ...get.combination() } };
  },
  load(feature, load) {
    const p = paramsOf<Params<"tube">>(feature);
    load.curves("path", p.path);
    load.num("outerDiameter", p.outerDiameter);
    load.num("innerDiameter", p.innerDiameter ?? 0);
    load.combination(p);
  },
};

export const SWEEPS: CommandDef[] = [sweepAlongGuide, tube];
