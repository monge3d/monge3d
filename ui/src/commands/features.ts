// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import type { AxisRef, ChamferDistances, CurveRef, ExtendedFeatureParams, ExtrudeLimit, FaceRef, FailedCopy, Feature, FeatureParams, PlaneRef, PointParams, PointRef, RevolveLimit, SectionOffset, Value } from "../engine/types";
import { freePoints, openEnds } from "../app/rules";
import { readEntry } from "./formula";
import { CURVES, loadSection, SECTION, sectionOf, SWEEPS } from "./curves";
import { axisRef, BASE, booleanBlock, check, choice, CURVE_ACCEPTS, curveRef, fixed, number, plane, planeRef, point, pointRef, registerConstructor, step, toggle, vector, withPreview, PLANE_ACCEPTS, POINT_ACCEPTS, type Accept, type Block, type CommandDef, type CommandState, type Context, type Getter, type Loader, type Picked, type Row, type Rule } from "./model";
import { WCS_COMMANDS } from "./wcs";
import { waveLink } from "./links";
import { assemblyCut, isPromotion, promoteBody } from "./assemblyFeatures";
import { DISPLAY_COMMANDS } from "./display";
import { SIMULATION_COMMANDS } from "./simulation";
import { BODY_STEP, bodyParam, FACES, loadPlacedAxis, placedAxis, UNTIL } from "./shared";
import { rib } from "./rib";
import { SHEET_METAL_COMMANDS } from "./sheetMetal";
import { rasterImage } from "./rasterImage";
import { CORE_COMMANDS, LAYOUT_DEFAULTS, METRIC_SIZES, SCREW_SIZES, THREAD_SIZES, LAYOUTS, layoutBlocks, layoutChanged, layoutParams, loadLayout } from "./core";

// The dialogs of the Modeling commands, block by block as the reference modeler
// lists them. An option the engine cannot honour is absent rather than shown dead; where
// a list is wanted and the engine has one entry, the entry is shown as plain text.

type Of<T extends Feature["type"]> = Extract<Feature, { type: T }>["params"];

// --- Extrude --------------------------------------------------------------------------

const EXTRUDE_LIMITS: [string, string][] = [["value", "Value"], ["symmetricValue", "Symmetric Value"], ["untilNext", "Until Next"], ["untilSelected", "Until Selected"], ["untilExtended", "Until Extended"], ["throughAll", "Through All"]];

function limitRows(state: CommandState, side: "start" | "end", options: [string, string][], unit: "mm" | "deg"): Row[] {
  const title = side === "start" ? "Start" : "End";
  const type = state.values[`${side}Type`];
  const field = unit === "mm" ? "Distance" : "Angle";
  return [
    choice(`${side}Type`, title, options),
    ...(type === "value" ? [number(side, field, unit, "any", { aria: `${title} ${field}`, name: title })] : []),
    ...(type === "symmetricValue" && side === "end" ? [number("end", field, unit, "positive", { aria: `End ${field}`, name: field })] : []),
    ...(type === "untilSelected" ? [step(`${side}Object`, "Select Object", "Select the faces, the plane or the body the sweep stops on", [...UNTIL, "body"], unit === "mm" ? { multiple: true } : {})] : []),
    ...(type === "untilExtended" ? [step(`${side}Object`, "Select Object", "Select the planar face whose plane the sweep stops on", ["face"])] : []),
    // The distance of a selected limit, in a length unit, is its offset from the object.
    ...((type === "untilSelected" || type === "untilExtended") && unit === "mm" ? [number(`${side}Offset`, field, unit, "any", { aria: `${title} Offset`, name: `${title} Offset` })] : []),
  ];
}

/** A selected limit: a body, or a face or plane. */
function selectedLimit<T extends string>(get: Getter, side: "start" | "end", type: T): { type: T; body: string } | { type: T; face: PlaneRef } {
  const body = get.body(`${side}Object`);
  return body !== undefined ? { type, body } : { type, face: get.plane(`${side}Object`) };
}

function loadSelected(load: Loader, side: "start" | "end", limit: { face: PlaneRef } | { body: string } | { faces: FaceRef[] }): void {
  if ("body" in limit) load.body(`${side}Object`, limit.body);
  else if ("faces" in limit) for (const face of limit.faces) load.plane(`${side}Object`, face as unknown as PlaneRef);
  else load.plane(`${side}Object`, limit.face);
}

/**
 * The ends where the section held stops without closing, in the sketch it is of: an open section
 * sweeps a sheet whatever Body Type says. Curves in space and rules are not looked at: the engine
 * says what they made.
 */
export function sectionOpenEnds(state: CommandState, context: Context): { sketch: number; ends: number[] } | null {
  const picks = state.picks.section ?? [];
  const first = picks[0];
  const sketch = first?.kind === "sketch" ? first.id : first?.kind === "curve" ? first.sketch : null;
  if (sketch === null || picks.some((picked) => picked.kind !== "sketch" && picked.kind !== "curve")) return null;
  const found = context.features.find((candidate) => candidate.id === sketch);
  if (found?.type !== "sketch") return null;
  const curves = first!.kind === "curve" ? picks.flatMap((picked) => (picked.kind === "curve" ? [picked.entity] : [])) : undefined;
  const ends = openEnds(found.params.entities, found.params.constraints, curves);
  return ends.length > 0 ? { sketch, ends } : null;
}

const makesSheet = (state: CommandState, context: Context): boolean => state.values.bodyType === "sheet" || sectionOpenEnds(state, context) !== null;

/** A sheet takes no boolean: the block offers None alone then. */
function sweptBoolean(state: CommandState, context: Context): Block {
  return makesSheet(state, context) ? { title: "Boolean", rows: [fixed("Boolean", "None")] } : booleanBlock(state, context, true);
}

function sweptCombination(get: Getter): Record<string, unknown> {
  if (!makesSheet(get.state, get.context)) return get.combination();
  return { ...(get.text("bodyType") === "sheet" ? { bodyType: "sheet" } : {}), boolean: "none" };
}

function bodyTypeBlock(state: CommandState, context: Context): Block {
  const open = sectionOpenEnds(state, context);
  const rows: Row[] = [choice("bodyType", "Body Type", [["solid", "Solid"], ["sheet", "Sheet"]])];
  if (open && state.values.bodyType !== "sheet") rows.push({ row: "note", text: `Open section (${open.ends.length} ${open.ends.length === 1 ? "end" : "ends"}): sheet body` });
  return { title: "Settings", collapsed: !open && state.values.bodyType !== "sheet", rows };
}

const extrude: CommandDef = {
  kind: "extrude",
  title: "Extrude",
  icon: "extrude",
  type: "extrude",
  ready: "Specify the limits or drag the handle, then click OK or MB2",
  defaults: () => ({ ...BASE, bodyType: "solid", startType: "value", start: "0", endType: "value", end: "25", startOffset: "0", endOffset: "0", boolean: "inferred", draft: "none", draftAngle: "2", offset: "none", offsetStart: "0", offsetEnd: "5" }),
  blocks(state, context) {
    const { draft, offset } = state.values;
    return withPreview([
      { title: "Section", rows: [SECTION, { row: "action", id: "sketchSection", label: "Sketch Section" }] },
      { title: "Direction", rows: [vector("direction", { optional: true, inferredLabel: "Inferred Vector" }), toggle("direction.reverse")] },
      { title: "Limits", rows: [...limitRows(state, "start", EXTRUDE_LIMITS, "mm"), ...limitRows(state, "end", EXTRUDE_LIMITS, "mm")] },
      sweptBoolean(state, context),
      {
        title: "Draft",
        collapsed: draft === "none",
        rows: [choice("draft", "Draft", [["none", "None"], ["fromStartLimit", "From Start Limit"]]), ...(draft === "fromStartLimit" ? [number("draftAngle", "Angle", "deg", "any")] : [])],
      },
      {
        title: "Offset",
        collapsed: offset === "none",
        rows: [
          choice("offset", "Offset", [["none", "None"], ["singleSided", "Single-Sided"], ["twoSided", "Two-Sided"], ["symmetric", "Symmetric"]]),
          ...(offset === "twoSided" ? [number("offsetStart", "Start", "mm", "any", { aria: "Offset Start" })] : []),
          ...(offset !== "none" ? [number("offsetEnd", "End", "mm", offset === "symmetric" ? "positive" : "nonZero", { aria: "Offset End" })] : []),
        ],
      },
      bodyTypeBlock(state, context),
    ]);
  },
  changed(state, id) {
    // Symmetric Value chosen on one limit holds for both; leaving it on one frees the other.
    const other = id === "startType" ? "endType" : id === "endType" ? "startType" : null;
    if (!other) return state;
    const symmetric = state.values[id] === "symmetricValue";
    if (symmetric) return { ...state, values: { ...state.values, [other]: "symmetricValue" } };
    return state.values[other] === "symmetricValue" ? { ...state, values: { ...state.values, [other]: "value" } } : state;
  },
  params(get) {
    const limit = (side: "start" | "end"): ExtrudeLimit => {
      const type = get.text(`${side}Type`);
      if (type === "value") return get.num(side);
      if (type === "untilSelected" || type === "untilExtended") {
        const picked = get.picks(`${side}Object`);
        if (type === "untilSelected" && picked.length > 1 && picked.some((one) => one.kind !== "face")) get.refuse("Several objects to stop at must all be faces");
        const selected: Extract<ExtrudeLimit, { face: PlaneRef } | { body: string } | { faces: FaceRef[] }> =
          type === "untilExtended"
            ? { type: "untilExtended", face: get.plane(`${side}Object`) }
            : picked.length > 1
              ? { type: "untilSelected", faces: picked.map((one) => planeRef(get.context, one) as unknown as FaceRef) }
              : selectedLimit(get, side, "untilSelected");
        return get.value(`${side}Offset`) !== 0 ? { ...selected, offset: get.num(`${side}Offset`) } : selected;
      }
      return { type: type as "untilNext" | "throughAll" };
    };
    const symmetric = get.text("endType") === "symmetricValue";
    const end: ExtrudeLimit = symmetric ? { type: "symmetricValue", value: get.num("end") } : limit("end");
    const start = symmetric ? undefined : limit("start");
    if (!symmetric && get.text("startType") === "value" && get.text("endType") === "value" && get.value("start") === get.value("end")) get.refuse("Start and End must differ");
    const axis = get.axis("direction");
    const direction = axis ?? (get.on("direction.reverse") ? "reversed" : undefined);
    const draft = get.text("draft");
    if (draft !== "none" && get.text("startType") !== "value") get.refuse("A draft from the start limit needs a Start limit given as a value");
    const kind = get.text("offset");
    const offset: SectionOffset | undefined =
      kind === "singleSided" || kind === "symmetric" ? { type: kind, end: get.num("offsetEnd") } : kind === "twoSided" ? { type: kind, start: get.num("offsetStart"), end: get.num("offsetEnd") } : undefined;
    const section = sectionOf(get);
    if ("section" in section && offset) get.refuse("An offset of the section is not available for curves in space");
    const combination = sweptCombination(get);
    if (combination.boolean === "none" && [get.text("startType"), get.text("endType")].includes("throughAll")) get.refuse("Through All goes through a body: choose a Boolean other than None");
    const params = {
      ...section,
      ...(start !== undefined && start !== 0 ? { start } : {}),
      end,
      ...(direction ? { direction } : {}),
      ...(draft === "fromStartLimit" ? { draft: { type: "fromStartLimit", angle: get.num("draftAngle") } } : {}),
      ...(offset ? { offset } : {}),
      ...combination,
    };
    return { type: "extrude", params };
  },
  load(feature, load) {
    const p = feature.params as Of<"extrude">;
    loadSection(p, load);
    if ("section" in p) load.set("boolean", "none");
    const side = (name: "start" | "end", limit: ExtrudeLimit | undefined) => {
      if (limit === undefined) return;
      if (typeof limit !== "object") return load.set(`${name}Type`, "value"), load.num(name, limit);
      load.set(`${name}Type`, limit.type);
      if (limit.type === "value") load.num(name, limit.value);
      if (limit.type === "symmetricValue") {
        load.set("startType", "symmetricValue");
        load.set("endType", "symmetricValue");
        load.num("end", limit.value);
      }
      if (limit.type === "untilSelected" || limit.type === "untilExtended") {
        loadSelected(load, name, limit);
        if (limit.offset !== undefined) load.num(`${name}Offset`, limit.offset);
      }
    };
    side("start", p.start);
    side("end", p.end);
    if (p.throughAll) {
      load.set("endType", "throughAll");
      load.set("direction.reverse", typeof p.end === "number" && p.end < 0);
    }
    if (p.direction === "reversed") load.set("direction.reverse", true);
    else if (p.direction && p.direction !== "normal") load.axis("direction", p.direction);
    if (p.draft && p.draft.type !== "none") {
      load.set("draft", p.draft.type);
      load.num("draftAngle", p.draft.angle);
    }
    if (p.offset && p.offset.type !== "none") {
      load.set("offset", p.offset.type);
      load.num("offsetEnd", p.offset.end);
      if (p.offset.type === "twoSided") load.num("offsetStart", p.offset.start ?? 0);
    }
    load.combination(p);
    load.set("bodyType", (p as { bodyType?: string }).bodyType ?? "solid");
  },
};

// --- Revolve --------------------------------------------------------------------------

const REVOLVE_LIMITS: [string, string][] = [["value", "Value"], ["untilSelected", "Until Selected"]];



const revolve: CommandDef = {
  kind: "revolve",
  title: "Revolve",
  icon: "revolve",
  type: "revolve",
  ready: "Specify the angles, then click OK or MB2",
  defaults: () => ({ ...BASE, bodyType: "solid", startType: "value", start: "0", endType: "value", end: "360", boolean: "inferred" }),
  blocks(state, context) {
    return withPreview([
      { title: "Section", rows: [SECTION] },
      { title: "Axis", rows: [vector("axis"), toggle("axis.reverse"), ...(state.values["axis.type"] && state.values["axis.type"] !== "inferred" ? [point("axisPoint", { optional: true })] : [])] },
      { title: "Limits", rows: [...limitRows(state, "start", REVOLVE_LIMITS, "deg"), ...limitRows(state, "end", REVOLVE_LIMITS, "deg")] },
      sweptBoolean(state, context),
      bodyTypeBlock(state, context),
    ]);
  },
  params(get) {
    const limit = (side: "start" | "end"): RevolveLimit => (get.text(`${side}Type`) === "untilSelected" ? selectedLimit(get, side, "untilSelected") : get.num(side));
    if (get.text("startType") === "untilSelected" && get.text("endType") === "untilSelected") get.refuse("Only one of the two limits can be Until Selected");
    const [start, end] = [limit("start"), limit("end")];
    if (typeof start !== "object" && typeof end !== "object") {
      const turn = get.value("end") - get.value("start");
      if (!(turn > 0 && turn <= 360)) get.refuse("The End angle must be greater than the Start angle, by 360 degrees at most");
    }
    return { type: "revolve", params: { ...sectionOf(get), axis: placedAxis(get, "axis", "axisPoint")!, ...(start !== 0 ? { start } : {}), end, ...sweptCombination(get) } as ExtendedFeatureParams["revolve"] };
  },
  load(feature, load) {
    const p = feature.params as Of<"revolve">;
    loadSection(p, load);
    loadPlacedAxis(load, "axis", "axisPoint", p.axis);
    for (const side of ["start", "end"] as const) {
      const limit = p[side];
      if (limit === undefined) continue;
      if (typeof limit === "object" && limit.type === "untilSelected") {
        load.set(`${side}Type`, "untilSelected");
        loadSelected(load, side, limit);
      }
      else load.num(side, typeof limit === "object" ? limit.value : limit);
    }
    load.combination(p);
    load.set("bodyType", (p as { bodyType?: string }).bodyType ?? "solid");
  },
};

// --- Hole -----------------------------------------------------------------------------

const HOLE_DIRECTIONS: [string, string][] = [["0", "Normal to Sketch, into the Body"], ["normalToFace", "Normal to Face"], ["vector", "Along Vector"], ["1", "Along Sketch Normal"], ["-1", "Against Sketch Normal"]];
const HOLE_POINTS: Row = step("points", "Specify Point", "Select planar face to sketch or specify point", ["sketchPoint", "pointFeature", "wireVertex", "vertex"], { multiple: true, intent: "point", rule: "sketchPoints" });

/** The sketch every point of a hole is of, which then says which way the holes go; null when there is none. */
export function oneSketch(state: CommandState): number | null {
  const sketches = new Set((state.picks.points ?? []).map((picked) => (picked.kind === "rule" && picked.rule === "sketchPoints" ? picked.feature : picked.kind === "sketchPoint" ? picked.sketch : picked.kind === "sketch" ? picked.id : -1)));
  return sketches.size === 1 && !sketches.has(-1) ? ([...sketches][0] ?? null) : null;
}

/** How many holes the points held make: the rules counted by the free points they take. */
export function holeCount(state: CommandState, context: Context): number | null {
  let count = 0;
  for (const picked of state.picks.points ?? []) {
    if (picked.kind !== "rule") count += 1;
    else if (picked.resolved) count += picked.resolved.count;
    else {
      const found = context.features.find((candidate) => candidate.id === picked.feature);
      if (found?.type === "sketch") count += freePoints(found.params.entities).length;
      else if ((found?.type as string | undefined) === "point") count += 1;
      else {
        const curve = context.wire?.curves.find((candidate) => candidate.feature === picked.feature);
        if (!curve) return null;
        count += curve.vertices.length;
      }
    }
  }
  return count;
}

function holeCountText(state: CommandState, context: Context): string {
  const count = holeCount(state, context);
  if ((state.picks.points ?? []).length === 0) return "Rule of points";
  return count === null ? "Holes: counted once applied" : `${count} ${count === 1 ? "hole" : "holes"}`;
}

const HOLE_TYPES: [string, string][] = [["general", "General Hole"], ["screwClearance", "Screw Clearance Hole"], ["threaded", "Threaded Hole"]];
const COUNTERSUNK_SCREWS: [string, string][] = [["ISO 7721", "Countersunk Head, 7721"], ["ISO 10642", "Socket Countersunk Head, 10642"]];
const ISO_10642_SIZES = ["M3", "M4", "M5", "M6", "M8", "M10", "M12", "M16", "M20"];

/** The screw sizes a clearance hole of this form and screw type has a standard screw of. */
export function clearanceSizes(form: string | undefined, screwType: string | undefined): [string, string][] {
  if (form !== "countersunk") return SCREW_SIZES;
  if (screwType === "ISO 10642") return SCREW_SIZES.filter(([size]) => ISO_10642_SIZES.includes(size));
  return SCREW_SIZES.filter(([size]) => METRIC_SIZES.find((entry) => entry.size === size)?.countersunk);
}
const DEPTH_LIMITS: [string, string][] = [["value", "Value"], ["untilSelected", "Until Selected"], ["untilNext", "Until Next"], ["throughBody", "Through Body"]];
const THREAD_DEPTHS: [string, string][] = [["full", "Full"], ["1.0x", "1.0 x Diameter"], ["1.5x", "1.5 x Diameter"], ["2.0x", "2.0 x Diameter"], ["2.5x", "2.5 x Diameter"], ["3.0x", "3.0 x Diameter"], ["custom", "Custom"]];

const CHAMFER_DEFAULTS = { startChamferOffset: "0.6", startChamferDiameter: "8", startChamferAngle: "45", endChamferOffset: "0.6", endChamferDiameter: "8", endChamferAngle: "45" };
/** The thread size of a hole whose thread is not of the table: its sizes are kept as they are. */
const ENTERED = "entered";
const majorOf =(size: string | undefined) => /^M([\d.]+)/.exec(size ?? "")?.[1];

/** The chamfers the hole of these values can have: a countersunk or tapered one has no start chamfer, only one through the body an end chamfer. */
function holeChamfers(values: Record<string, string | undefined>) {
  const type = values.type ?? "general";
  const form = type === "general" ? values.form : type === "screwClearance" ? values.screwForm : "simple";
  const opened = form !== "countersunk" && form !== "tapered";
  return { start: opened, end: values.depthLimit === "throughBody" && form !== "tapered", byDiameter: type === "threaded" };
}

const hole: CommandDef = {
  kind: "hole",
  title: "Hole",
  icon: "hole",
  type: "hole",
  ready: "Specify the form and the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, type: "general", form: "simple", diameter: "8", depthLimit: "throughBody", depth: "10", depthTo: "cylinderBottom", tipAngle: "118", cboreDiameter: "14", cboreDepth: "5", csinkDiameter: "14", csinkAngle: "90", taperAngle: "10", direction: "0", boolean: "subtract", screwSize: "M6", fit: "normal", screwForm: "simple", screwType: "ISO 7721", threadSize: "M8", threadDepthType: "full", threadDepth: "12", handedness: "right", ...CHAMFER_DEFAULTS }),
  changed(state, id) {
    if (id === "threadSize") {
      const major = majorOf(state.values.threadSize);
      return major ? { ...state, values: { ...state.values, startChamferDiameter: major, endChamferDiameter: major } } : state;
    }
    if (id !== "screwType" && id !== "screwForm") return state;
    const offered = clearanceSizes(state.values.screwForm, state.values.screwType).map(([size]) => size);
    const size = state.values.screwSize;
    if (!size || offered.includes(size)) return state;
    const order = SCREW_SIZES.map(([each]) => each);
    const at = order.indexOf(size);
    const nearest = offered.reduce((best, each) => (Math.abs(order.indexOf(each) - at) < Math.abs(order.indexOf(best) - at) ? each : best), offered[0]!);
    return { ...state, values: { ...state.values, screwSize: nearest } };
  },
  blocks(state, context) {
    const { form, depthLimit, direction } = state.values;
    const type = state.values.type ?? "general";
    const general = type === "general";
    const valued = depthLimit === "value";
    const tapered = general && form === "tapered";
    const chamfers = holeChamfers(state.values);
    const chamferRows = (end: "start" | "end", label: string, offered: boolean): Row[] =>
      !offered
        ? []
        : [
            check(`${end}Chamfer`, label),
            ...(state.values[`${end}Chamfer`] === "true"
              ? [chamfers.byDiameter ? number(`${end}ChamferDiameter`, "Diameter", "mm") : number(`${end}ChamferOffset`, "Offset", "mm"), number(`${end}ChamferAngle`, "Angle", "deg")]
              : []),
          ];
    const typed: Record<string, Row[]> = {
      general: [
        choice("form", "Form", [["simple", "Simple"], ["counterbored", "Counterbored"], ["countersunk", "Countersunk"], ["tapered", "Tapered"]]),
        ...(form === "counterbored" ? [number("cboreDiameter", "C-Bore Diameter", "mm"), number("cboreDepth", "C-Bore Depth", "mm")] : []),
        ...(form === "countersunk" ? [number("csinkDiameter", "C-Sink Diameter", "mm"), number("csinkAngle", "C-Sink Angle", "deg")] : []),
        number("diameter", "Diameter", "mm"),
        ...(form === "tapered" ? [number("taperAngle", "Taper Angle", "deg")] : []),
      ],
      screwClearance: [
        fixed("Standard", "ISO"),
        choice("screwForm", "Form", [["simple", "Simple"], ["counterbored", "Counterbored (Socket Head Cap Screw)"], ["countersunk", "Countersunk"]]),
        ...(state.values.screwForm === "countersunk" ? [choice("screwType", "Screw Type", COUNTERSUNK_SCREWS)] : []),
        choice("screwSize", "Screw Size", clearanceSizes(state.values.screwForm, state.values.screwType)),
        choice("fit", "Fit", [["close", "Close (H12)"], ["normal", "Normal (H13)"], ["loose", "Loose (H14)"]]),
      ],
      threaded: [
        ...(state.values.threadSize === ENTERED ? [] : [fixed("Standard", "ISO Metric")]),
        choice("threadSize", "Size", state.values.enteredThread ? [[ENTERED, (JSON.parse(state.values.enteredThread) as { callout?: string }).callout || "Custom"], ...THREAD_SIZES] : THREAD_SIZES),
        choice("threadDepthType", "Thread Depth", THREAD_DEPTHS),
        ...(state.values.threadDepthType === "custom" ? [number("threadDepth", "Depth of Thread", "mm")] : []),
        choice("handedness", "Rotation", [["right", "Right Hand"], ["left", "Left Hand"]]),
      ],
    };
    return withPreview([
      { title: "Type", rows: [choice("type", "Type", HOLE_TYPES)] },
      { title: "Position", rows: [HOLE_POINTS, { row: "action", id: "sketchSection", label: "Sketch Section" }, { row: "note", text: holeCountText(state, context) }] },
      {
        title: "Direction",
        rows: [
          choice("direction", "Hole Direction", oneSketch(state) !== null ? HOLE_DIRECTIONS : HOLE_DIRECTIONS.filter(([key]) => key === "normalToFace" || key === "vector")),
          ...(direction === "vector" ? [vector("vector"), toggle("vector.reverse")] : []),
        ],
      },
      {
        title: "Form and Dimensions",
        rows: [
          ...(typed[type] ?? []),
          choice("depthLimit", "Depth Limit", DEPTH_LIMITS),
          ...(valued ? [number("depth", "Depth", "mm")] : []),
          ...(valued && !tapered ? [choice("depthTo", "Depth To", [["cylinderBottom", "Cylinder Bottom"], ["coneTip", "Cone Tip"]]), number("tipAngle", "Tip Angle", "deg", "nonNegative")] : []),
          ...(depthLimit === "untilSelected" ? [step("until", "Select Object", "Select the face or the plane the holes stop on", UNTIL)] : []),
        ],
      },
      ...(chamfers.start || chamfers.end ? [{ title: "Chamfer", collapsed: true, rows: [...chamferRows("start", "Start Chamfer", chamfers.start), ...chamferRows("end", "End Chamfer", chamfers.end)] }] : []),
      booleanBlock(state, context, false, [["none", "None"], ["subtract", "Subtract"]]),
      { title: "Settings", collapsed: true, rows: [check("extendStart", "Extend Start")] },
    ]);
  },
  params(get) {
    const type = get.text("type") || "general";
    const form = (type === "general" ? get.text("form") : "simple") as NonNullable<Of<"hole">["form"]>;
    const depthLimit = get.text("depthLimit") as NonNullable<Of<"hole">["depthLimit"]>;
    // Points of several sketches, or not of a sketch, say no way to go: Normal to Face is the first offered then.
    const way = oneSketch(get.state) === null && get.text("direction") !== "vector" ? "normalToFace" : get.text("direction");
    const direction = way === "vector" ? get.axis("vector") : way === "normalToFace" ? "normalToFace" : (Number(way) as -1 | 0 | 1);
    const valued = depthLimit === "value";
    const chamfersOf = () => {
      const offered = holeChamfers(get.state.values);
      const one = (end: "start" | "end") =>
        offered[end] && get.on(`${end}Chamfer`)
          ? { [`${end}Chamfer`]: { ...(offered.byDiameter ? { diameter: get.num(`${end}ChamferDiameter`) } : { offset: get.num(`${end}ChamferOffset`) }), angle: get.num(`${end}ChamferAngle`) } }
          : {};
      return { ...one("start"), ...one("end") };
    };
    const common = {
      points: get.points("points", true),
      depthLimit,
      ...(valued ? { depth: get.num("depth") } : {}),
      ...(valued && form !== "tapered" ? { depthTo: get.text("depthTo") as "cylinderBottom" | "coneTip", tipAngle: get.num("tipAngle") } : {}),
      ...(depthLimit === "untilSelected" ? { until: get.plane("until") } : {}),
      ...(direction !== 0 && direction !== undefined ? { direction } : {}),
      ...(get.on("extendStart") ? { extendStart: true } : {}),
      ...chamfersOf(),
      ...(get.text("boolean") === "none" ? { boolean: "none" as const } : {}),
      ...(get.body("target") ? { target: get.body("target") } : {}),
    };
    if (type === "screwClearance") {
      const screwForm = get.text("screwForm") || "simple";
      const size = get.text("screwSize");
      const screwType = get.text("screwType") || "ISO 7721";
      if (screwForm === "countersunk" && screwType === "ISO 10642" && !ISO_10642_SIZES.includes(size)) get.refuse(`ISO 10642 has no ${size} screw`);
      if (screwForm === "countersunk" && screwType !== "ISO 10642" && !METRIC_SIZES.find((entry) => entry.size === size)?.countersunk) get.refuse(`The table holds countersinks up to M10 only: ${size} needs a General Hole`);
      const sunk = screwForm === "countersunk" ? { screwType } : {};
      return { type: "hole", params: { type, size, ...(get.text("fit") !== "normal" ? { fit: get.text("fit") } : {}), ...(screwForm !== "simple" ? { form: screwForm } : {}), ...sunk, ...common } as unknown as ExtendedFeatureParams["hole"] };
    }
    if (type === "threaded") {
      const depthType = get.text("threadDepthType") || "full";
      const threadDepth = depthType === "custom" ? { threadDepth: get.num("threadDepth") } : {};
      const size = get.text("threadSize");
      const sized = size === ENTERED ? (JSON.parse(get.text("enteredThread")) as object) : { size };
      return { type: "hole", params: { type, ...sized, ...(depthType !== "full" ? { threadDepthType: depthType } : {}), ...threadDepth, ...(get.text("handedness") === "left" ? { handedness: "left" } : {}), ...common } as unknown as ExtendedFeatureParams["hole"] };
    }
    const params = {
      ...common,
      form,
      diameter: get.num("diameter"),
      ...(form === "counterbored" ? { cboreDiameter: get.num("cboreDiameter"), cboreDepth: get.num("cboreDepth") } : {}),
      ...(form === "countersunk" ? { csinkDiameter: get.num("csinkDiameter"), csinkAngle: get.num("csinkAngle") } : {}),
      ...(form === "tapered" ? { taperAngle: get.num("taperAngle") } : {}),
    };
    if (form === "counterbored" && !(get.value("cboreDiameter") > get.value("diameter"))) get.refuse("C-Bore Diameter must be greater than Diameter");
    if (form === "countersunk" && !(get.value("csinkDiameter") > get.value("diameter"))) get.refuse("C-Sink Diameter must be greater than Diameter");
    return { type: "hole", params: params as unknown as ExtendedFeatureParams["hole"] };
  },
  load(feature, load) {
    const p = feature.params as Of<"hole"> & { points?: unknown[]; type?: string; size?: string; fit?: string; threadDepthType?: string; threadDepth?: Value; handedness?: string };
    if (p.points) load.points("points", p.points);
    if (p.sketch !== undefined) load.add("points", { kind: "rule", of: "point", rule: "sketchPoints", feature: p.sketch });
    const type = p.type ?? "general";
    load.set("type", type);
    if (type === "screwClearance") {
      load.set("screwSize", p.size);
      load.set("fit", p.fit ?? "normal");
      load.set("screwForm", p.form ?? "simple");
      load.set("screwType", (p as { screwType?: string }).screwType ?? "ISO 7721");
    } else if (type === "threaded") {
      load.set("threadSize", p.size ?? ENTERED);
      if (p.size === undefined) {
        const { callout, majorDiameter, minorDiameter, pitch, tapDrill } = p as unknown as Record<string, unknown>;
        load.set("enteredThread", JSON.stringify({ callout, majorDiameter, minorDiameter, pitch, tapDrill }));
      }
      load.set("threadDepthType", p.threadDepthType ?? "full");
      load.num("threadDepth", p.threadDepth);
      load.set("handedness", p.handedness ?? "right");
    } else load.set("form", p.form ?? "simple");
    load.num("diameter", p.diameter);
    load.set("depthLimit", p.depthType ? (p.depthType === "through" ? "throughBody" : "value") : (p.depthLimit ?? "throughBody"));
    load.num("depth", p.depth);
    load.set("depthTo", p.depthTo);
    load.num("tipAngle", p.tipAngle ?? (p.depthType ? 0 : undefined));
    for (const key of ["cboreDiameter", "cboreDepth", "csinkDiameter", "csinkAngle", "taperAngle"] as const) load.num(key, p[key]);
    load.plane("until", p.until);
    load.set("extendStart", Boolean(p.extendStart));
    for (const end of ["start", "end"] as const) {
      const chamfer = p[`${end}Chamfer`];
      load.set(`${end}Chamfer`, Boolean(chamfer));
      if (!chamfer) continue;
      load.num(`${end}ChamferOffset`, chamfer.offset);
      load.num(`${end}ChamferDiameter`, chamfer.diameter);
      load.num(`${end}ChamferAngle`, chamfer.angle ?? 45);
    }
    if (typeof p.direction === "number" || p.direction === undefined) load.set("direction", String(p.direction ?? 0));
    else if (p.direction === "normalToFace") load.set("direction", "normalToFace");
    else {
      load.set("direction", "vector");
      load.axis("vector", p.direction);
    }
    load.combination(p, "subtract");
  },
};

// --- primitives -----------------------------------------------------------------------

const block: CommandDef = {
  kind: "block",
  title: "Block",
  icon: "block",
  type: "block",
  ready: "Specify the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, type: "originAndEdgeLengths", dx: "100", dy: "100", dz: "100", height: "100", boolean: "none" }),
  blocks(state, context) {
    const type = state.values.type;
    return withPreview([
      { title: "Type", rows: [choice("type", "Type", [["originAndEdgeLengths", "Origin and Edge Lengths"], ["twoPointsAndHeight", "Two Points and Height"], ["twoDiagonalPoints", "Two Diagonal Points"]])] },
      { title: "Origin", rows: [point("origin", { optional: true })] },
      ...(type !== "originAndEdgeLengths" ? [{ title: "Point from Origin", rows: [point("point2")] }] : []),
      ...(type === "originAndEdgeLengths" ? [{ title: "Dimensions", rows: [number("dx", "Length (XC)", "mm"), number("dy", "Width (YC)", "mm"), number("dz", "Height (ZC)", "mm")] }] : []),
      ...(type === "twoPointsAndHeight" ? [{ title: "Dimensions", rows: [number("height", "Height (ZC)", "mm")] }] : []),
      booleanBlock(state, context, false),
    ]);
  },
  params(get) {
    const origin = get.point("origin");
    const base = { ...(origin ? { origin } : {}), ...get.combination() };
    const type = get.text("type");
    const second = (): PointRef => get.point("point2") ?? get.refuse("Specify the point opposite the origin");
    if (type === "twoPointsAndHeight") return { type: "block", params: { ...base, type, point2: second(), height: get.num("height") } };
    if (type === "twoDiagonalPoints") return { type: "block", params: { ...base, type, point2: second() } };
    return { type: "block", params: { ...base, dx: get.num("dx"), dy: get.num("dy"), dz: get.num("dz") } };
  },
  load(feature, load) {
    const p = feature.params as Of<"block">;
    load.set("type", p.type ?? "originAndEdgeLengths");
    load.point("origin", p.origin);
    if ("point2" in p) load.point("point2", p.point2);
    if ("dx" in p) {
      load.num("dx", p.dx);
      load.num("dy", p.dy);
      load.num("dz", p.dz);
    }
    if ("height" in p) load.num("height", p.height);
    load.combination(p);
  },
};

const axisBlock = (): Block => ({ title: "Axis", rows: [vector("axis", { optional: true }), toggle("axis.reverse"), point("point", { optional: true })] });

function axisParams(get: Getter): { axis?: AxisRef; point?: PointRef } {
  const axis = get.axis("axis");
  const at = get.point("point");
  const implicit = get.text("axis.type") === "zc" && !get.on("axis.reverse");
  return { ...(axis && !implicit ? { axis } : {}), ...(at ? { point: at } : {}) };
}

function loadAxis(p: { axis?: AxisRef; point?: PointRef }, load: Loader): void {
  if (p.axis) {
    load.set("axis.type", "inferred");
    load.axis("axis", p.axis);
  }
  load.point("point", p.point);
}

const cylinder: CommandDef = {
  kind: "cylinder",
  title: "Cylinder",
  icon: "cylinder",
  type: "cylinder",
  ready: "Specify the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, "axis.type": "zc", diameter: "50", height: "100", boolean: "none" }),
  blocks: (state, context) =>
    withPreview([{ title: "Type", rows: [fixed("Type", "Axis, Diameter, and Height")] }, axisBlock(), { title: "Dimensions", rows: [number("diameter", "Diameter", "mm"), number("height", "Height", "mm")] }, booleanBlock(state, context, false)]),
  params: (get) => ({ type: "cylinder", params: { ...axisParams(get), diameter: get.num("diameter"), height: get.num("height"), ...get.combination() } }),
  load(feature, load) {
    const p = feature.params as Of<"cylinder">;
    loadAxis(p, load);
    load.num("diameter", p.diameter);
    load.num("height", p.height);
    load.combination(p);
  },
};

const CONE_FIELDS: Record<string, string[]> = {
  diametersAndHeight: ["baseDiameter", "topDiameter", "height"],
  diametersAndHalfAngle: ["baseDiameter", "topDiameter", "halfAngle"],
  baseDiameterHeightAndHalfAngle: ["baseDiameter", "height", "halfAngle"],
  topDiameterHeightAndHalfAngle: ["topDiameter", "height", "halfAngle"],
};
const CONE_ROWS: Record<string, Row> = {
  baseDiameter: number("baseDiameter", "Base Diameter", "mm", "nonNegative"),
  topDiameter: number("topDiameter", "Top Diameter", "mm", "nonNegative"),
  height: number("height", "Height", "mm"),
  halfAngle: number("halfAngle", "Half Angle", "deg"),
};

const cone: CommandDef = {
  kind: "cone",
  title: "Cone",
  icon: "cone",
  type: "cone",
  ready: "Specify the dimensions, then click OK or MB2",
  defaults: () => ({ ...BASE, type: "diametersAndHeight", "axis.type": "zc", baseDiameter: "50", topDiameter: "0", height: "25", halfAngle: "45", boolean: "none" }),
  blocks: (state, context) =>
    withPreview([
      {
        title: "Type",
        rows: [choice("type", "Type", [["diametersAndHeight", "Diameters and Height"], ["diametersAndHalfAngle", "Diameters and Half Angle"], ["baseDiameterHeightAndHalfAngle", "Base Diameter, Height, and Half Angle"], ["topDiameterHeightAndHalfAngle", "Top Diameter, Height, and Half Angle"]])],
      },
      axisBlock(),
      { title: "Dimensions", rows: (CONE_FIELDS[state.values.type ?? ""] ?? CONE_FIELDS.diametersAndHeight!).map((field) => CONE_ROWS[field]!) },
      booleanBlock(state, context, false),
    ]),
  params(get) {
    const type = get.text("type");
    const fields = Object.fromEntries((CONE_FIELDS[type] ?? []).map((field) => [field, get.num(field)]));
    return { type: "cone", params: { ...axisParams(get), type, ...fields, ...get.combination() } as FeatureParams["cone"] };
  },
  load(feature, load) {
    const p = feature.params as Of<"cone"> & Record<string, Value | undefined>;
    load.set("type", p.type ?? "diametersAndHeight");
    loadAxis(p, load);
    for (const field of Object.keys(CONE_ROWS)) load.num(field, p[field] as Value | undefined);
    load.combination(p);
  },
};

const sphere: CommandDef = {
  kind: "sphere",
  title: "Sphere",
  icon: "sphere",
  type: "sphere",
  ready: "Specify the diameter, then click OK or MB2",
  defaults: () => ({ ...BASE, diameter: "100", boolean: "none" }),
  blocks: (state, context) =>
    withPreview([{ title: "Type", rows: [fixed("Type", "Center Point and Diameter")] }, { title: "Center Point", rows: [point("center", { optional: true })] }, { title: "Dimensions", rows: [number("diameter", "Diameter", "mm")] }, booleanBlock(state, context, false)]),
  params(get) {
    const center = get.point("center");
    return { type: "sphere", params: { ...(center ? { center } : {}), diameter: get.num("diameter"), ...get.combination() } };
  },
  load(feature, load) {
    const p = feature.params as Of<"sphere">;
    load.point("center", p.center);
    load.num("diameter", p.diameter);
    load.combination(p);
  },
};

// --- Unite, Subtract, Intersect ---------------------------------------------------------

function combine(kind: "unite" | "subtract" | "intersect", title: string): CommandDef {
  return {
    kind,
    title,
    icon: kind,
    type: kind,
    ready: "Click OK or MB2",
    defaults: () => ({ ...BASE }),
    blocks: () =>
      withPreview([
        { title: "Target", rows: [step("target", "Select Body", "Select target body", ["body"])] },
        { title: "Tool", rows: [step("tools", "Select Body", "Select tool bodies", ["body"], { multiple: true })] },
        { title: "Settings", rows: [check("keepTarget", "Keep Target"), check("keepTools", "Keep Tool")] },
      ]),
    params(get) {
      const target = get.body("target")!;
      const tools = get.bodies("tools");
      if (tools.includes(target)) get.refuse("The target body cannot also be a tool body");
      return { type: kind, params: { target, tools, ...(get.on("keepTools") ? { keepTools: true } : {}), ...(get.on("keepTarget") ? { keepTarget: true } : {}) } };
    },
    load(feature, load) {
      const p = feature.params as Of<"unite">;
      load.body("target", p.target);
      for (const tool of p.tools) load.body("tools", tool);
      load.set("keepTools", Boolean(p.keepTools));
      load.set("keepTarget", Boolean(p.keepTarget));
    },
  };
}

// --- datums ---------------------------------------------------------------------------

type Sort = "plane" | "line" | "point" | "other";

/** What a picked object can stand for when a datum is inferred from it. */
export function sortOf(picked: Picked, context: Context): Sort {
  if (picked.kind === "face" || picked.kind === "datumPlane" || picked.kind === "fixedPlane") return "plane";
  if (picked.kind === "edge" || picked.kind === "datumAxis" || picked.kind === "curve" || picked.kind === "wireEdge" || picked.kind === "wcsAxis" || picked.kind === "fixedVector") return "line";
  if (picked.kind === "vertex" || picked.kind === "sketchPoint" || picked.kind === "wireVertex" || picked.kind === "pointFeature" || picked.kind === "location") return "point";
  if (picked.kind === "componentDatum") return picked.as === "plane" ? "plane" : picked.as === "axis" ? "line" : "point";
  if (picked.kind !== "datumFeature") return "other";
  const type = context.features.find((feature) => feature.id === picked.id)?.type;
  if (type === "datumPlane" || picked.plane) return "plane";
  if (type === "datumAxis" || picked.axis) return "line";
  return type === "datumCsys" ? "point" : "other";
}

const POINTS: Accept[] = ["vertex", "sketchPoint", "csysFeature", "wireVertex", "pointFeature"];
const ANY_DEFINING: Accept[] = ["face", "datumPlane", "planeFeature", "edge", "datumAxis", "axisFeature", "sketchLine", "wireEdge", ...POINTS];
const LINEAR: Accept[] = ["edge", "datumAxis", "axisFeature", "sketchLine", "wireEdge", "wcsAxis"];

/** The type Inferred would take for the objects selected. */
export function inferPlaneType(picks: Picked[], context: Context): string | null {
  const sorts = picks.map((picked) => sortOf(picked, context)).sort().join("+");
  return { plane: "atDistance", "plane+plane": "bisector", "line+plane": "atAngle", "point+point+point": "threePoints", "line+point": "pointAndDirection", line: "throughObject", "line+line": "twoLines", "plane+point": "pointAndPlane" }[sorts] ?? null;
}

export function inferAxisType(picks: Picked[], context: Context): string | null {
  const sorts = picks.map((picked) => sortOf(picked, context)).sort().join("+");
  return { "point+point": "twoPoints", "plane+plane": "intersection", line: "curveFaceAxis", plane: "curveFaceAxis", "line+point": "pointAndDirection" }[sorts] ?? null;
}

const PLANE_TYPES: [string, string][] = [
  ["inferred", "Inferred"],
  ["atDistance", "At Distance"],
  ["atAngle", "At Angle"],
  ["bisector", "Bisector"],
  ["threePoints", "Curves and Points"],
  ["tangent", "Tangent"],
  ["twoLines", "Two Lines"],
  ["throughObject", "Through Object"],
  ["pointAndDirection", "Point and Direction"],
  ["onCurve", "On Curve"],
  ["yczc", "YC-ZC Plane"],
  ["xczc", "XC-ZC Plane"],
  ["xcyc", "XC-YC Plane"],
  ["byCoefficients", "By Equation"],
];
const POINT_SUBTYPES: [string, string][] = [["threePoints", "Three Points"], ["twoPoints", "Two Points"], ["pointAndCurve", "Point and Curve/Axis"], ["pointAndPlane", "Point and Plane/Face"]];
const TANGENT_SUBTYPES: [string, string][] = [["angle", "Angle to Plane"], ["point", "One Face"], ["throughPoint", "Through Point"], ["throughLine", "Through Line"]];
const ON_CURVE_LOCATIONS: [string, string][] = [["percent", "% Arc Length"], ["arcLength", "Arc Length"], ["parameter", "Parameter Percent"], ["point", "Through Point"]];
// A plane takes the direction as its normal, an axis as its own direction: the same value reads the other way round.
export const ON_CURVE_PLANE_ORIENTATIONS: [string, string][] = [["tangent", "Normal to Path"], ["normal", "Tangent to Path"], ["binormal", "Bi-Normal to Path"]];
export const ON_CURVE_AXIS_ORIENTATIONS: [string, string][] = [["tangent", "Tangent to Path"], ["normal", "Normal to Path"], ["binormal", "Bi-Normal to Path"]];
const WCS_PLANES: Record<string, "XY" | "XZ" | "YZ"> = { xcyc: "XY", xczc: "XZ", yczc: "YZ" };
const label = (types: [string, string][], key: string | null): string => types.find(([candidate]) => candidate === key)?.[1] ?? "";

/** The parameters of a datum as stored, whichever type it has: what its dialog is filled from. */
interface LooseDatum {
  type?: string;
  reverse?: boolean;
  offset?: Value;
  plane?: PlaneRef;
  plane2?: PlaneRef;
  alternate?: boolean;
  percent?: Value;
  distance?: Value;
  axis?: AxisRef;
  angle?: Value;
  points?: PointRef[];
  point?: PointRef;
  curve?: CurveRef | AxisRef;
  face?: PlaneRef;
  throughPoint?: PointRef;
  throughLine?: AxisRef;
  object?: unknown;
  direction?: AxisRef;
  line?: AxisRef;
  line2?: AxisRef;
}

type OnCurveParams = { curve: CurveRef; location?: { type: "arcLength" | "percent" | "parameter"; value: Value }; point?: PointRef; fromEnd?: boolean; orientation?: "tangent" | "normal" | "binormal" };

/** Location on Curve and Orientation on Curve, for a datum plane or a datum axis. */
function onCurveBlocks(state: CommandState, orientations: [string, string][]): Block[] {
  const location = state.values.location ?? "percent";
  return [
    { title: "Curve", rows: [step("curve", "Select Curve", "Select the curve or the edge", CURVE_ACCEPTS)] },
    {
      title: "Location on Curve",
      rows: [
        choice("location", "Location", ON_CURVE_LOCATIONS),
        ...(location === "point" ? [point("at", { cue: "Select the point the place on the curve is nearest to" })] : [number("locationValue", label(ON_CURVE_LOCATIONS, location), location === "arcLength" ? "mm" : "", "nonNegative"), check("fromEnd", "Measure from the End of the Curve")]),
      ],
    },
    { title: "Orientation on Curve", rows: [choice("orientation", "Direction", orientations)] },
  ];
}

function onCurveParams(get: Getter): OnCurveParams {
  const location = get.text("location") || "percent";
  const orientation = get.text("orientation") as "tangent" | "normal" | "binormal" | "";
  const where = location === "point" ? { point: get.point("at") ?? get.refuse("Specify the point") } : { location: { type: location as "percent" | "arcLength" | "parameter", value: get.num("locationValue") }, ...(get.on("fromEnd") ? { fromEnd: true } : {}) };
  return { curve: curveRef(get.context, get.one("curve")!), ...where, ...(orientation && orientation !== "tangent" ? { orientation } : {}) };
}

function loadOnCurve(p: OnCurveParams, load: Loader): void {
  load.curves("curve", p.curve);
  if (p.point) {
    load.set("location", "point");
    load.point("at", p.point);
  } else {
    load.set("location", p.location?.type ?? "percent");
    load.num("locationValue", p.location?.value);
    load.set("fromEnd", Boolean(p.fromEnd));
  }
  load.set("orientation", p.orientation ?? "tangent");
}

type PlaneParams = ExtendedFeatureParams["datumPlane"];

const datumPlane: CommandDef = {
  kind: "datumPlane",
  title: "Datum Plane",
  icon: "datumPlane",
  type: "datumPlane",
  wireframe: true,
  ready: "Click OK or MB2 to create the datum plane",
  defaults: () => ({ ...BASE, type: "inferred", distance: "0", angle: "45", tangentAngle: "0", location: "percent", locationValue: "50", orientation: "tangent", pointsSubtype: "threePoints", tangentSubtype: "angle", percent: "50", a: "0", b: "0", c: "1", d: "0" }),
  blocks(state, context) {
    const type = state.values.type ?? "inferred";
    const inferred = type === "inferred" ? inferPlaneType(state.picks.objects ?? [], context) : null;
    const planar = (id: string, title: string): Block => ({ title, rows: [plane(id, "Select Planar Object", "Select a planar object")] });
    const distance: Block = { title: "Offset", rows: [number("distance", "Distance", "mm", "any")] };
    const angle: Block = { title: "Angle", rows: [fixed("Angle Option", "Value"), number("angle", "Angle", "deg", "any")] };
    const subtype = state.values.pointsSubtype ?? "threePoints";
    const pointRows: Record<string, Row[]> = {
      threePoints: [step("points", "Specify Point", "Select three points", POINT_ACCEPTS, { multiple: true, exactly: 3 })],
      twoPoints: [step("points", "Specify Point", "Select the point the plane stands at, then the point its normal runs to", POINT_ACCEPTS, { multiple: true, exactly: 2 })],
      pointAndCurve: [point("point", { cue: "Select the point the plane passes through" }), step("curve", "Select Curve or Axis", "Select a line the plane holds, or a curve it is normal to", [...LINEAR])],
      pointAndPlane: [point("point", { cue: "Select the point the plane passes through" }), plane("plane", "Select Planar Object", "Select the plane or the planar face it is parallel to")],
    };
    const touching = state.values.tangentSubtype ?? "angle";
    const tangentRows: Record<string, Row[]> = {
      angle: [number("tangentAngle", "Angle", "deg", "any")],
      point: [point("point", { cue: "Select a point on the side the plane touches the face" })],
      throughPoint: [point("point", { cue: "Select the point the plane passes through" }), check("alternate", "Alternate Solution")],
      throughLine: [step("line", "Select Linear Object", "Select a line parallel to the axis of the face", LINEAR), check("alternate", "Alternate Solution")],
    };
    const typed: Record<string, Block[]> = {
      inferred: [
        {
          title: "Objects to Define Plane",
          rows: [step("objects", "Select Object", "Select objects to define plane", ANY_DEFINING, { multiple: true }), ...((state.picks.objects ?? []).length > 0 ? [{ row: "note", text: inferred ? `Inferred: ${label(PLANE_TYPES, inferred) || { pointAndPlane: "Point and Plane/Face" }[inferred]}` : "No plane defined" } as Row] : [])],
        },
        ...(inferred === "atDistance" ? [distance] : inferred === "atAngle" ? [angle] : []),
      ],
      atDistance: [planar("plane", "Planar Reference"), distance],
      atAngle: [planar("plane", "Planar Reference"), { title: "Through Axis", rows: [step("axis", "Select Linear Object", "Select a linear object for the plane to pass through", LINEAR)] }, angle],
      bisector: [planar("plane", "First Planar Object"), planar("plane2", "Second Planar Object"), { title: "Settings", rows: [check("alternate", "Alternate Solution"), number("percent", "% Between Parallel Planes", "", "any")] }],
      threePoints: [{ title: "Curves and Points", rows: [choice("pointsSubtype", "Subtype", POINT_SUBTYPES), ...(pointRows[subtype] ?? [])] }],
      tangent: [{ title: "Tangent", rows: [choice("tangentSubtype", "Subtype", TANGENT_SUBTYPES), step("face", "Select Face", touching === "point" ? "Select a cylindrical or a spherical face" : "Select a cylindrical face", ["face"]), ...(tangentRows[touching] ?? [])] }],
      throughObject: [{ title: "Through Object", rows: [step("object", "Select Object", "Select a planar face, a plane, a planar curve, or a linear object the plane is normal to", [...PLANE_ACCEPTS, ...LINEAR, "wireCurve"])] }],
      pointAndDirection: [{ title: "Through Point", rows: [point("point")] }, { title: "Normal", rows: [vector("direction")] }],
      twoLines: [{ title: "First Line", rows: [step("line", "Select Linear Object", "Select the first line", LINEAR)] }, { title: "Second Line", rows: [step("line2", "Select Linear Object", "Select the second line", LINEAR)] }],
      onCurve: onCurveBlocks(state, ON_CURVE_PLANE_ORIENTATIONS),
      byCoefficients: [{ title: "Coefficients", rows: [number("a", "a", "", "any"), number("b", "b", "", "any"), number("c", "c", "", "any"), number("d", "d", "mm", "any"), { row: "note", text: "The plane a X + b Y + c Z = d" }] }],
    };
    return withPreview([{ title: "Type", rows: [choice("type", "Type", PLANE_TYPES)] }, ...(typed[type] ?? [distance]), { title: "Plane Orientation", rows: [toggle("reverse")] }], false);
  },
  params(get) {
    const chosen = get.text("type");
    const picks = get.picks("objects");
    const type = chosen === "inferred" ? inferPlaneType(picks, get.context) : chosen;
    // The offset off the plane a type defines has no row: a plane rebuilt from another modeler keeps it.
    const reverse = { ...(get.on("reverse") ? { reverse: true } : {}), ...(get.text("planeOffset") ? { offset: get.entry("planeOffset", "Offset") } : {}) };
    const of = (sort: Sort): Picked[] => picks.filter((picked) => sortOf(picked, get.context) === sort);
    const context = get.context;
    const need = (id: string): PointRef => get.point(id) ?? get.refuse("Specify the point");
    const p = (): PlaneParams | null => {
      if (chosen === "inferred") {
        if (type === "atDistance") return { type, plane: planeRef(context, of("plane")[0]!), distance: get.num("distance") };
        if (type === "bisector") return { type, plane: planeRef(context, of("plane")[0]!), plane2: planeRef(context, of("plane")[1]!) };
        if (type === "atAngle") return { type, plane: planeRef(context, of("plane")[0]!), axis: axisRef(context, of("line")[0]!), angle: get.num("angle") };
        if (type === "threePoints") return { type, points: of("point").map((picked) => pointRef(context, picked)) as [PointRef, PointRef, PointRef] };
        if (type === "pointAndDirection") return { type, point: pointRef(context, of("point")[0]!), direction: axisRef(context, of("line")[0]!) };
        if (type === "throughObject") return { type, object: axisRef(context, of("line")[0]!) };
        if (type === "twoLines") return { type, line: axisRef(context, of("line")[0]!), line2: axisRef(context, of("line")[1]!) };
        if (type === "pointAndPlane") return { type, point: pointRef(context, of("point")[0]!), plane: planeRef(context, of("plane")[0]!) };
        return null;
      }
      if (type === "atDistance") return { type, plane: get.plane("plane"), distance: get.num("distance") };
      if (type === "atAngle") return { type, plane: get.plane("plane"), axis: axisRef(context, get.one("axis")!), angle: get.num("angle") };
      if (type === "bisector") return { type, plane: get.plane("plane"), plane2: get.plane("plane2"), ...(get.on("alternate") ? { alternate: true } : {}), ...(get.value("percent") !== 50 ? { percent: get.num("percent") } : {}) };
      if (type === "threePoints") {
        const subtype = get.text("pointsSubtype") || "threePoints";
        const points = get.picks("points").map((picked) => pointRef(context, picked));
        if (subtype === "twoPoints") return { type: "twoPoints", points: points as [PointRef, PointRef] };
        if (subtype === "pointAndCurve") return { type: "pointAndCurve", point: need("point"), curve: axisRef(context, get.one("curve")!) };
        if (subtype === "pointAndPlane") return { type: "pointAndPlane", point: need("point"), plane: get.plane("plane") };
        return { type, points: points as [PointRef, PointRef, PointRef] };
      }
      if (type === "tangent") {
        const face = planeRef(context, get.one("face")!) as Extract<PlaneRef, { type: "face" }>;
        const subtype = get.text("tangentSubtype") || "angle";
        const alternate = get.on("alternate") ? { alternate: true } : {};
        if (subtype === "point") return { type, face, point: need("point") };
        if (subtype === "throughPoint") return { type, face, throughPoint: need("point"), ...alternate };
        if (subtype === "throughLine") return { type, face, throughLine: axisRef(context, get.one("line")!), ...alternate };
        return { type, face, angle: get.num("tangentAngle") };
      }
      if (type === "throughObject") {
        const object = get.one("object")!;
        return { type, object: object.kind === "wireCurve" || sortOf(object, context) === "plane" ? planeRef(context, object) : axisRef(context, object) };
      }
      if (type === "pointAndDirection") return { type, point: need("point"), direction: get.axis("direction") ?? get.refuse("Specify the vector") };
      // The fixed planes are those of the WCS, which are the absolute ones until it is moved.
      if (type === "xcyc" || type === "xczc" || type === "yczc") return context.wcs ? { type: "atDistance", plane: { type: "wcs", plane: WCS_PLANES[type]! } as unknown as PlaneRef, distance: get.num("distance") } : { type, distance: get.num("distance") };
      if (type === "twoLines") return { type, line: axisRef(context, get.one("line")!), line2: axisRef(context, get.one("line2")!) };
      if (type === "onCurve") return { type, ...onCurveParams(get) };
      if (type === "byCoefficients") {
        if (get.value("a") === 0 && get.value("b") === 0 && get.value("c") === 0) get.refuse("a, b and c cannot all be 0");
        return { type, direction: [get.num("a"), get.num("b"), get.num("c")], distance: get.num("d") };
      }
      return null;
    };
    const built = p();
    return built ? { type: "datumPlane", params: { ...built, ...reverse } } : { missing: "Select objects that define a plane" };
  },
  load(feature, load) {
    const p = feature.params as unknown as LooseDatum;
    const type = p.type ?? "atDistance";
    const shown: Record<string, string> = { twoPoints: "threePoints", pointAndCurve: "threePoints", pointAndPlane: "threePoints" };
    load.set("type", shown[type] ?? type);
    load.set("reverse", Boolean(p.reverse));
    load.num("planeOffset", p.offset);
    if (shown[type] || type === "threePoints") load.set("pointsSubtype", type);
    load.plane("plane", p.plane);
    if (p.plane2) {
      load.plane("plane2", p.plane2);
      load.set("alternate", Boolean(p.alternate));
      load.num("percent", p.percent ?? 50);
    }
    load.num(p.type === "byCoefficients" ? "d" : "distance", p.distance);
    if (p.type === "atAngle") {
      load.line("axis", p.axis);
      load.num("angle", p.angle);
    }
    if (p.type === "threePoints" || p.type === "twoPoints") for (const each of p.points ?? []) load.pointPick("points", each);
    if (p.type === "pointAndCurve") {
      load.point("point", p.point);
      load.line("curve", p.curve as AxisRef);
    }
    if (p.type === "pointAndPlane") load.point("point", p.point);
    if (p.type === "tangent") {
      load.plane("face", p.face);
      load.set("tangentSubtype", p.throughPoint ? "throughPoint" : p.throughLine ? "throughLine" : p.point ? "point" : "angle");
      load.point("point", p.throughPoint ?? p.point);
      load.line("line", p.throughLine);
      load.num("tangentAngle", p.angle);
      load.set("alternate", Boolean(p.alternate));
    }
    if (p.type === "throughObject") {
      const object = p.object as { type?: string };
      if (Array.isArray(p.object) || (object.type === "edge" || object.type === "sketch" || object.type === "vector")) load.line("object", p.object as AxisRef);
      else load.plane("object", p.object as PlaneRef);
    }
    if (p.type === "pointAndDirection") {
      load.point("point", p.point);
      load.axis("direction", p.direction);
    }
    if (p.type === "twoLines") {
      load.line("line", p.line);
      load.line("line2", p.line2);
    }
    if (p.type === "onCurve") loadOnCurve(p as OnCurveParams, load);
    if (p.type === "byCoefficients") (["a", "b", "c"] as const).forEach((name, k) => load.num(name, (p.direction as Value[])[k]));
  },
};

const AXIS_TYPES: [string, string][] = [
  ["inferred", "Inferred"],
  ["intersection", "Intersection"],
  ["curveFaceAxis", "Curve/Face Axis"],
  ["onCurve", "On Curve Vector"],
  ["xc", "XC-Axis"],
  ["yc", "YC-Axis"],
  ["zc", "ZC-Axis"],
  ["pointAndDirection", "Point and Direction"],
  ["pointPerpendicular", "Point and Perpendicular Line"],
  ["normalToFace", "Point and Normal to Face"],
  ["twoPoints", "Two Points"],
];

type AxisParams = ExtendedFeatureParams["datumAxis"];

const datumAxis: CommandDef = {
  kind: "datumAxis",
  title: "Datum Axis",
  icon: "datumAxis",
  type: "datumAxis",
  wireframe: true,
  ready: "Click OK or MB2 to create the datum axis",
  defaults: () => ({ ...BASE, type: "inferred", location: "percent", locationValue: "50", orientation: "tangent" }),
  blocks(state, context) {
    const type = state.values.type ?? "inferred";
    const inferred = type === "inferred" ? inferAxisType(state.picks.objects ?? [], context) : null;
    const typed: Record<string, Block[]> = {
      inferred: [
        {
          title: "Objects to Define Axis",
          rows: [step("objects", "Select Object", "Select objects to define axis", ANY_DEFINING, { multiple: true }), ...((state.picks.objects ?? []).length > 0 ? [{ row: "note", text: inferred ? `Inferred: ${label(AXIS_TYPES, inferred)}` : "No axis defined" } as Row] : [])],
        },
      ],
      intersection: [{ title: "Objects to Intersect", rows: [plane("plane", "Select Object", "Select the first plane"), plane("plane2", "Select Object", "Select the second plane")] }],
      curveFaceAxis: [{ title: "Curve or Face", rows: [step("object", "Select Curve or Face", "Select a line, an arc, a circular edge, or a cylindrical or conical face", ["edge", "face", "wireEdge"])] }],
      onCurve: onCurveBlocks(state, ON_CURVE_AXIS_ORIENTATIONS),
      pointAndDirection: [{ title: "Through Point", rows: [point("point")] }, { title: "Direction", rows: [vector("direction")] }],
      pointPerpendicular: [{ title: "Through Point", rows: [point("point")] }, { title: "Perpendicular to", rows: [step("line", "Select Linear Object", "Select the line the axis runs to, at a right angle", LINEAR)] }],
      normalToFace: [{ title: "Through Point", rows: [point("point")] }, { title: "Normal to", rows: [step("face", "Select Face", "Select the face or the plane the axis is normal to", PLANE_ACCEPTS)] }],
      twoPoints: [{ title: "Through Points", rows: [step("points", "Specify Point", "Select the two points of the axis", POINT_ACCEPTS, { multiple: true, exactly: 2 })] }],
    };
    return withPreview([{ title: "Type", rows: [choice("type", "Type", AXIS_TYPES)] }, ...(typed[type] ?? []), { title: "Axis Orientation", rows: [toggle("reverse")] }], false);
  },
  params(get) {
    const chosen = get.text("type");
    const picks = get.picks("objects");
    const context = get.context;
    const type = chosen === "inferred" ? inferAxisType(picks, context) : chosen;
    const of = (sort: Sort): Picked[] => picks.filter((picked) => sortOf(picked, context) === sort);
    const need = (): PointRef => get.point("point") ?? get.refuse("Specify the point");
    const p = (): AxisParams | null => {
      if (chosen === "inferred") {
        if (type === "twoPoints") return { type, points: of("point").map((picked) => pointRef(context, picked)) as [PointRef, PointRef] };
        if (type === "intersection") return { type, plane: planeRef(context, of("plane")[0]!), plane2: planeRef(context, of("plane")[1]!) };
        if (type === "curveFaceAxis") return { type, object: axisRef(context, picks[0]!) as Extract<FeatureParams["datumAxis"], { type: "curveFaceAxis" }>["object"] };
        if (type === "pointAndDirection") return { type, point: pointRef(context, of("point")[0]!), direction: axisRef(context, of("line")[0]!) };
        return null;
      }
      if (type === "intersection") return { type, plane: get.plane("plane"), plane2: get.plane("plane2") };
      if (type === "curveFaceAxis") return { type, object: axisRef(context, get.one("object")!) as Extract<FeatureParams["datumAxis"], { type: "curveFaceAxis" }>["object"] };
      if (type === "pointAndDirection") return { type, point: need(), direction: get.axis("direction") ?? get.refuse("Specify the vector") };
      if (type === "pointPerpendicular") return { type, point: need(), line: axisRef(context, get.one("line")!) };
      if (type === "normalToFace") return { type, face: get.plane("face"), point: need() };
      if (type === "onCurve") return { type, ...onCurveParams(get) };
      if (type === "twoPoints") return { type, points: get.picks("points").map((picked) => pointRef(context, picked)) as [PointRef, PointRef] };
      if (type === "xc" || type === "yc" || type === "zc") {
        // The fixed axes are those of the WCS, which are the absolute ones until it is moved.
        if (!context.wcs) return { type };
        return { type: "pointAndDirection", point: { type: "point", at: [0, 0, 0], relativeTo: "wcs" } as unknown as PointRef, direction: { type: "wcs", axis: type[0]!.toUpperCase() } as unknown as AxisRef };
      }
      return null;
    };
    const built = p();
    return built ? { type: "datumAxis", params: { ...built, ...(get.on("reverse") ? { reverse: true } : {}) } } : { missing: "Select objects that define an axis" };
  },
  load(feature, load) {
    const p = feature.params as unknown as LooseDatum;
    load.set("type", p.type ?? "twoPoints");
    load.set("reverse", Boolean(p.reverse));
    if (p.type === "intersection") {
      load.plane("plane", p.plane);
      load.plane("plane2", p.plane2);
    } else if (p.type === "curveFaceAxis") load.line("object", p.object as AxisRef);
    else if (p.type === "pointAndDirection") {
      load.point("point", p.point);
      load.axis("direction", p.direction);
    } else if (p.type === "pointPerpendicular") {
      load.point("point", p.point);
      load.line("line", p.line);
    } else if (p.type === "normalToFace") {
      load.point("point", p.point);
      load.plane("face", p.face);
    } else if (p.type === "onCurve") loadOnCurve(p as OnCurveParams, load);
    else for (const each of p.points ?? []) load.pointPick("points", each);
  },
};

registerConstructor("datumPlane", datumPlane, PLANE_TYPES);
registerConstructor("datumAxis", datumAxis, AXIS_TYPES);

const CSYS_TYPES: [string, string][] = [
  ["offset", "Offset CSYS"],
  ["originXPointYPoint", "Origin, X-Point, Y-Point"],
  ["xAxisYAxisOrigin", "X-Axis, Y-Axis, Origin"],
  ["zAxisXAxisOrigin", "Z-Axis, X-Axis, Origin"],
  ["zAxisYAxisOrigin", "Z-Axis, Y-Axis, Origin"],
  ["planeXAxisPoint", "Plane, X-Axis, Point"],
  ["planeYAxisPoint", "Plane, Y-Axis, Point"],
  ["threePlanes", "Three Planes"],
  ["absolute", "Absolute CSYS"],
  ["wcs", "At the WCS"],
];
/** The two axes each type takes, the exact one first, as the engine names them. */
const CSYS_AXES: Record<string, [string, string]> = { xAxisYAxisOrigin: ["xAxis", "yAxis"], zAxisXAxisOrigin: ["zAxis", "xAxis"], zAxisYAxisOrigin: ["zAxis", "yAxis"] };
const AXIS_TITLES: Record<string, string> = { xAxis: "X-Axis", yAxis: "Y-Axis", zAxis: "Z-Axis" };

type CsysParams = ExtendedFeatureParams["datumCsys"];

const datumCsys: CommandDef = {
  kind: "datumCsys",
  title: "DCS",
  icon: "datumCsys",
  type: "datumCsys",
  wireframe: true,
  ready: "Click OK or MB2 to create the datum coordinate system",
  defaults: () => ({ ...BASE, type: "offset", reference: "absolute", x: "0", y: "0", z: "0", rx: "0", ry: "0", rz: "0" }),
  blocks(state) {
    const type = state.values.type ?? "offset";
    const axisBlock = (id: string): Block => ({ title: AXIS_TITLES[id]!, rows: [vector(id, { label: `Specify ${AXIS_TITLES[id]}`, cue: `Select an object to infer the ${AXIS_TITLES[id]}` }), toggle(`${id}.reverse`, `Reverse ${AXIS_TITLES[id]}`)] });
    const origin = (optional: boolean): Block => ({ title: "Origin", rows: [point("origin", { optional, label: "Specify Origin", cue: "Specify the origin" })] });
    const planeAxis = (axis: "xAxis" | "yAxis"): Block[] => [{ title: "Plane", rows: [plane("plane", "Select Planar Object", "Select the plane or the planar face the Z axis is normal to")] }, axisBlock(axis), { title: "Origin", rows: [point("point", { cue: "Specify the point whose projection on the plane is the origin" })] }];
    const typed: Record<string, Block[]> = {
      offset: [
        {
          title: "Reference CSYS",
          rows: [choice("reference", "Reference", [["absolute", "Absolute - Displayed Part"], ["selected", "Selected CSYS"]]), ...(state.values.reference === "selected" ? [step("csys", "Select CSYS", "Select the datum coordinate system to offset from", ["csysFeature"])] : [])],
        },
        { title: "Translation", rows: [number("x", "X", "mm", "any"), number("y", "Y", "mm", "any"), number("z", "Z", "mm", "any")] },
        { title: "Rotation", rows: [number("rx", "Angle X", "deg", "any"), number("ry", "Angle Y", "deg", "any"), number("rz", "Angle Z", "deg", "any")] },
      ],
      originXPointYPoint: [origin(false), { title: "X-Axis Point", rows: [point("xPoint", { label: "Specify X-Axis Point", cue: "Specify a point on the X axis" })] }, { title: "Point on XY Plane", rows: [point("yPoint", { label: "Specify Y Point", cue: "Specify a point on the side of the Y axis" })] }],
      planeXAxisPoint: planeAxis("xAxis"),
      planeYAxisPoint: planeAxis("yAxis"),
      threePlanes: [{ title: "Planes", rows: [plane("plane", "X-Plane", "Select the plane whose normal is the X axis"), plane("plane2", "Y-Plane", "Select the plane whose normal gives the Y axis"), plane("plane3", "Z-Plane", "Select the third plane: the origin is where the three meet")] }],
      absolute: [],
      wcs: [],
    };
    for (const [key, [first, second]] of Object.entries(CSYS_AXES)) typed[key] = [axisBlock(first), axisBlock(second), origin(true)];
    return withPreview([{ title: "Type", rows: [choice("type", "Type", CSYS_TYPES)] }, ...(typed[type] ?? [])], false);
  },
  params(get) {
    const type = get.text("type");
    const need = (id: string, what: string): PointRef => get.point(id) ?? get.refuse(`Specify ${what}`);
    const axis = (id: string): AxisRef => get.axis(id) ?? get.refuse(`Specify the ${AXIS_TITLES[id]}`);
    let params: CsysParams;
    if (type === "absolute") params = { type: "absolute" };
    else if (type === "wcs") {
      const wcs = get.context.wcs;
      params = wcs ? { type: "xAxisYAxisOrigin", xAxis: [...wcs.x], yAxis: [...wcs.y], origin: [...wcs.origin] } : { type: "absolute" };
    } else if (type === "originXPointYPoint") params = { type, origin: need("origin", "the origin"), xPoint: need("xPoint", "the X-axis point"), yPoint: need("yPoint", "the point on the XY plane") };
    else if (type in CSYS_AXES) {
      const [first, second] = CSYS_AXES[type]!;
      const origin = get.point("origin");
      params = { type, [first]: axis(first), [second]: axis(second), ...(origin ? { origin } : {}) } as CsysParams;
    } else if (type === "planeXAxisPoint") params = { type, plane: get.plane("plane"), xAxis: axis("xAxis"), point: need("point", "the point") };
    else if (type === "planeYAxisPoint") params = { type, plane: get.plane("plane"), yAxis: axis("yAxis"), point: need("point", "the point") };
    else if (type === "threePlanes") params = { type, planes: [get.plane("plane"), get.plane("plane2"), get.plane("plane3")] };
    else {
      // Dynamic is an offset from the absolute system, given by dragging: it is stored and reopened as Offset CSYS.
      const reference = type !== "dynamic" && get.text("reference") === "selected" ? get.one("csys") : undefined;
      params = {
        type: "offset",
        // The absolute system, picked as id 0, is the reference the engine takes when none is given.
        ...(reference?.kind === "datumFeature" && reference.id > 0 ? { reference: { type: "feature", id: reference.id } } : {}),
        translation: [get.num("x"), get.num("y"), get.num("z")],
        rotation: [get.num("rx"), get.num("ry"), get.num("rz")],
        // Rotated first, the order a frame rebuilt from another modeler may have: kept, though no row shows it.
        ...(get.text("order") === "rotateTranslate" ? { order: "rotateTranslate" as const } : {}),
      };
    }
    return { type: "datumCsys", params };
  },
  load(feature, load) {
    const p = feature.params as unknown as CsysParams & { type?: string };
    const type = p.type ?? "offset";
    load.set("type", type);
    if (p.type === "originXPointYPoint") {
      load.point("origin", p.origin as PointRef);
      load.point("xPoint", p.xPoint as PointRef);
      load.point("yPoint", p.yPoint as PointRef);
    } else if (type in CSYS_AXES) {
      const q = p as unknown as Record<string, AxisRef | PointRef | undefined>;
      for (const id of CSYS_AXES[type]!) {
        load.set(`${id}.type`, "inferred");
        load.axis(id, q[id] as AxisRef);
      }
      load.point("origin", q.origin as PointRef | undefined);
    } else if (p.type === "planeXAxisPoint" || p.type === "planeYAxisPoint") {
      const id = p.type === "planeXAxisPoint" ? "xAxis" : "yAxis";
      load.plane("plane", p.plane as PlaneRef);
      load.set(`${id}.type`, "inferred");
      load.axis(id, (p as unknown as Record<string, AxisRef>)[id]);
      load.point("point", p.point as PointRef);
    } else if (p.type === "threePlanes") p.planes.forEach((each, k) => load.plane(["plane", "plane2", "plane3"][k]!, each as PlaneRef));
    else if (p.type === undefined || p.type === "offset" || p.type === "absolute") {
      const q = p as Of<"datumCsys">;
      if (q.reference) {
        load.set("reference", "selected");
        load.add("csys", { kind: "datumFeature", id: q.reference.id });
      }
      load.set("order", q.order);
      (["x", "y", "z"] as const).forEach((name, k) => {
        load.num(name, q.translation?.[k]);
        load.num(`r${name}`, q.rotation?.[k]);
      });
    }
  },
};

// --- Edge Blend and Chamfer -----------------------------------------------------------

const setCount = (state: CommandState): number => Math.max(1, Number(state.values.sets ?? "1"));
export const activeSet = (state: CommandState): number => Math.min(setCount(state) - 1, Number(state.values.set ?? "0"));

/** The places of variable radius of a set: the picks of its Specify New Location step. */
const placesOf = (state: CommandState, set: number): Picked[] => state.picks[`points.${set}`] ?? [];

type ConicMethod = "boundaryAndRho" | "boundaryAndCenter" | "centerAndRho";
const usesBoundary = (method: string | undefined): boolean => method !== "centerAndRho";
const usesCenter = (method: string | undefined): boolean => method === "boundaryAndCenter" || method === "centerAndRho";
const usesRho = (method: string | undefined): boolean => method !== "boundaryAndCenter";
const BLEND_KEYS = ["radius", "center", "rho"];

const edgeBlend: CommandDef = {
  kind: "edgeBlend",
  title: "Edge Blend",
  icon: "edgeBlend",
  type: "edgeBlend",
  ready: "Select more edges, Shift+click to deselect, or click OK or MB2",
  defaults: () => ({ ...BASE, shape: "circular", conicMethod: "boundaryAndRho", sets: "1", set: "0", "radius.0": "3", "center.0": "3", "rho.0": "0.5" }),
  blocks(state, context) {
    const active = activeSet(state);
    const count = setCount(state);
    const conic = state.values.shape === "conic";
    const edges = (k: number) => {
      const picks = state.picks[`edges.${k}`] ?? [];
      const n = context?.held ? context.held(picks) : picks.length;
      return `${n} ${n === 1 ? "edge" : "edges"}`;
    };
    const method = state.values.conicMethod;
    const value = (key: string, k: number) => state.values[`${key}.${k}`] ?? "";
    const describe = (k: number): string =>
      conic
        ? [usesBoundary(method) ? `Boundary ${value("radius", k)}` : "", usesCenter(method) ? `Center ${value("center", k)}` : "", usesRho(method) ? `Rho ${value("rho", k)}` : ""].filter(Boolean).join(", ")
        : t("Radius {n} = {value}", { n: k + 1, value: value("radius", k) });
    const items = Array.from({ length: count }, (_, k) => ({
      text: `${describe(k)}  (${edges(k)}${!conic && placesOf(state, k).length > 0 ? `, ${placesOf(state, k).length} variable points` : ""})`,
      active: k === active,
      select: `set:${k}`,
      ...(count > 1 ? { remove: `removeSet:${k}` } : {}),
    }));
    const places = placesOf(state, active);
    return withPreview([
      {
        title: "Edge",
        rows: [
          step(`edges.${active}`, "Select Edge", "Select edges for new set", ["edge"], { multiple: true, intent: "edge", rule: "tangent" }),
          choice("shape", "Shape", [["circular", "Circular"], ["conic", "Conic"]]),
          ...(conic
            ? [
                choice("conicMethod", "Conic Method", [["boundaryAndCenter", "Boundary and Center"], ["boundaryAndRho", "Boundary and Rho"], ["centerAndRho", "Center and Rho"]]),
                ...(usesBoundary(method) ? [number(`radius.${active}`, "Boundary Radius", "mm")] : []),
                ...(usesCenter(method) ? [number(`center.${active}`, "Center Radius", "mm")] : []),
                ...(usesRho(method) ? [number(`rho.${active}`, "Rho", "")] : []),
              ]
            : [number(`radius.${active}`, t("Radius {n}", { n: active + 1 }), "mm")]),
          { row: "action", id: "addSet", label: "Add New Set" },
          ...(count > 1 ? [{ row: "list", label: "List", items } as Row] : []),
        ],
      },
      ...(conic
        ? []
        : [
            {
              title: "Variable Radius",
              collapsed: places.length === 0,
              rows: [
                step(`points.${active}`, "Specify New Location", "Select a point on an edge of the set: the radius there is given below", ["edgePoint"], { multiple: true, optional: true }),
                ...places.flatMap((_, k): Row[] => [number(`vradius.${active}.${k}`, t("V Radius {n}", { n: k + 1 }), "mm"), number(`vpercent.${active}.${k}`, t("% Arc Length {n}", { n: k + 1 }), "", "nonNegative")]),
              ],
            },
          ]),
    ]);
  },
  action(state, id) {
    const count = setCount(state);
    if (id === "addSet") {
      if ((state.picks[`edges.${activeSet(state)}`] ?? []).length === 0) return state;
      const values: Record<string, string> = { ...state.values, sets: String(count + 1), set: String(count) };
      for (const key of BLEND_KEYS) values[`${key}.${count}`] = state.values[`${key}.${activeSet(state)}`] ?? "";
      return { ...state, values, step: `edges.${count}` };
    }
    if (id.startsWith("set:")) return { ...state, values: { ...state.values, set: id.slice(4) }, step: `edges.${id.slice(4)}` };
    if (id.startsWith("removeSet:") && count > 1) {
      const gone = Number(id.slice(10));
      const values: Record<string, string> = { ...state.values, sets: String(count - 1), set: "0" };
      const picks = { ...state.picks };
      for (let k = gone; k < count; k++) {
        for (const key of BLEND_KEYS) values[`${key}.${k}`] = state.values[`${key}.${k + 1}`] ?? "";
        picks[`edges.${k}`] = state.picks[`edges.${k + 1}`] ?? [];
        picks[`points.${k}`] = state.picks[`points.${k + 1}`] ?? [];
        for (const key of Object.keys(state.values).filter((name) => name.startsWith(`vradius.${k + 1}.`) || name.startsWith(`vpercent.${k + 1}.`))) values[key.replace(`.${k + 1}.`, `.${k}.`)] = state.values[key]!;
      }
      for (const key of BLEND_KEYS) delete values[`${key}.${count - 1}`];
      delete picks[`edges.${count - 1}`];
      delete picks[`points.${count - 1}`];
      return { ...state, values, picks, step: "edges.0" };
    }
    return state;
  },
  params(get) {
    const sets = Array.from({ length: setCount(get.state) }, (_, k) => ({ k, ...get.entities(`edges.${k}`) })).filter((set) => set.names.length > 0);
    if (sets.length === 0) return { missing: "Select edges for new set" };
    const bodies = new Set(sets.map((set) => set.body).filter((body) => body !== undefined));
    if (bodies.size > 1) get.refuse("The edges of one Edge Blend must belong to one body");
    const body = bodies.size === 1 ? { body: [...bodies][0] } : {};
    if (get.text("shape") === "conic") {
      const method = (get.text("conicMethod") || "boundaryAndRho") as ConicMethod;
      const rows = sets.map((set) => {
        const rho = usesRho(method) ? get.entry(`rho.${set.k}`, ofSet(get.state, "Rho", set.k), "positive") : undefined;
        if (typeof rho === "number" && !(rho < 1)) get.refuse(`${ofSet(get.state, "Rho", set.k)} must be less than 1`);
        return {
          edges: set.names,
          ...(usesBoundary(method) ? { radius: get.entry(`radius.${set.k}`, ofSet(get.state, "Boundary Radius", set.k), "positive") } : {}),
          ...(usesCenter(method) ? { centerRadius: get.entry(`center.${set.k}`, ofSet(get.state, "Center Radius", set.k), "positive") } : {}),
          ...(rho !== undefined ? { rho } : {}),
        };
      });
      const common = { ...body, shape: "conic" as const, ...(method !== "boundaryAndRho" ? { conicMethod: method } : {}) };
      return { type: "edgeBlend", params: (rows.length === 1 ? { ...common, ...rows[0]! } : { ...common, sets: rows }) as ExtendedFeatureParams["edgeBlend"] };
    }
    const rows = sets.map((set) => {
      const points = placesOf(get.state, set.k).map((place, n) => {
        if (place.kind !== "edgePoint") return get.refuse("A variable radius point must be on an edge");
        const edge = place.id === 0 ? (place.name ?? "") : (get.context.names?.edges[place.id - 1] ?? get.refuse("The edge of a variable radius point no longer exists"));
        return { edge, percent: get.entry(`vpercent.${set.k}.${n}`, `% Arc Length ${n + 1}`, "nonNegative"), radius: get.entry(`vradius.${set.k}.${n}`, `V Radius ${n + 1}`, "positive") };
      });
      return { edges: set.names, radius: readRadius(get, set.k), ...(points.length > 0 ? { points } : {}) };
    });
    return { type: "edgeBlend", params: (rows.length === 1 ? { ...body, ...rows[0]! } : { ...body, sets: rows }) as ExtendedFeatureParams["edgeBlend"] };
  },
  load(feature, load) {
    const p = feature.params as Of<"edgeBlend"> & { shape?: "circular" | "conic"; conicMethod?: ConicMethod };
    const sets = ("sets" in p ? p.sets : [p]) as { edges?: string[]; radius?: Value; rho?: Value; centerRadius?: Value; points?: { edge: string; percent: Value; radius: Value }[] }[];
    load.set("sets", String(sets.length));
    if (p.shape === "conic") {
      load.set("shape", "conic");
      load.set("conicMethod", p.conicMethod ?? "boundaryAndRho");
    }
    sets.forEach((set, k) => {
      if (set.radius !== undefined) load.num(`radius.${k}`, set.radius);
      if (set.centerRadius !== undefined) load.num(`center.${k}`, set.centerRadius);
      if (set.rho !== undefined) load.num(`rho.${k}`, set.rho);
      if ("edges" in set) load.entities(`edges.${k}`, "edge", set.edges, p.body);
      (set.points ?? []).forEach((place, n) => {
        const found = load.entity("edge", place.edge, p.body);
        load.add(`points.${k}`, { kind: "edgePoint", id: found.id, ...(found.id === 0 ? { name: place.edge } : {}), percent: typeof place.percent === "number" ? place.percent : 50 });
        load.num(`vpercent.${k}.${n}`, place.percent);
        load.num(`vradius.${k}.${n}`, place.radius);
      });
    });
  },
};

function readRadius(get: Getter, set: number): Value {
  const entry = readEntry(get.text(`radius.${set}`), get.context.expressions, get.lengthOf(`radius.${set}`));
  if ("error" in entry) return get.refuse(`Radius ${set + 1}: ${entry.error}`);
  if (!(entry.value > 0)) get.refuse(`Radius ${set + 1} must be greater than 0`);
  return entry.stored;
}

/**
 * The List of a dialog that holds sets: each set `k` has its selection step `${stepId}.${k}` and its values
 * `${key}.${k}`; `sets` counts them, `set` is the one the dialog edits, whose step alone is shown, so
 * that only its objects are highlighted.
 */
function setListRows(state: CommandState, stepId: string, noun: string, describe: (k: number) => string): Row[] {
  const count = setCount(state);
  const active = activeSet(state);
  const items = Array.from({ length: count }, (_, k) => ({
    text: `${describe(k)}  (${(state.picks[`${stepId}.${k}`] ?? []).length} ${noun})`,
    active: k === active,
    select: `set:${k}`,
    ...(count > 1 ? { remove: `removeSet:${k}` } : {}),
  }));
  return [{ row: "action", id: "addSet", label: "Add New Set" }, ...(count > 1 ? [{ row: "list", label: "List", items } as Row] : [])];
}

/** Add New Set (once the set edited has objects; the new set starts with its values), select a set, remove one. */
function setListAction(state: CommandState, id: string, stepId: string, keys: string[]): CommandState {
  const count = setCount(state);
  const active = activeSet(state);
  if (id === "addSet") {
    if ((state.picks[`${stepId}.${active}`] ?? []).length === 0) return state;
    const values: Record<string, string> = { ...state.values, sets: String(count + 1), set: String(count) };
    for (const key of keys) values[`${key}.${count}`] = state.values[`${key}.${active}`] ?? "";
    return { ...state, values, step: `${stepId}.${count}` };
  }
  if (id.startsWith("set:")) return { ...state, values: { ...state.values, set: id.slice(4) }, step: `${stepId}.${id.slice(4)}` };
  if (id.startsWith("removeSet:") && count > 1) {
    const gone = Number(id.slice(10));
    const values: Record<string, string> = { ...state.values, sets: String(count - 1), set: "0" };
    const picks = { ...state.picks };
    for (let k = gone; k < count - 1; k++) {
      for (const key of keys) values[`${key}.${k}`] = state.values[`${key}.${k + 1}`] ?? "";
      picks[`${stepId}.${k}`] = state.picks[`${stepId}.${k + 1}`] ?? [];
    }
    for (const key of keys) delete values[`${key}.${count - 1}`];
    delete picks[`${stepId}.${count - 1}`];
    return { ...state, values, picks, step: `${stepId}.0` };
  }
  return state;
}

/** The sets that have objects, with their rank in the List. */
function filledSets(get: Getter, stepId: string): { k: number; names: string[]; body?: string }[] {
  return Array.from({ length: setCount(get.state) }, (_, k) => ({ k, ...get.entities(`${stepId}.${k}`) })).filter((set) => set.names.length > 0);
}

function oneBody(get: Getter, sets: { body?: string }[], title: string): { body?: string } {
  const bodies = new Set(sets.map((set) => set.body).filter((body) => body !== undefined));
  if (bodies.size > 1) get.refuse(`The objects of one ${title} must belong to one body`);
  return bodies.size === 1 ? { body: [...bodies][0] } : {};
}

const CHAMFER_KEYS = ["distance", "distance2", "angle"];

/** The label of a value of set `k`, as an error names it: plain while the feature has one set. */
const ofSet = (state: CommandState, label: string, k: number): string => (setCount(state) > 1 ? `${label} of set ${k + 1}` : label);

const chamfer: CommandDef = {
  kind: "chamfer",
  title: "Chamfer",
  icon: "chamfer",
  type: "chamfer",
  ready: "Select more edges, Shift+click to deselect, or click OK or MB2",
  defaults: () => ({ ...BASE, crossSection: "symmetric", sets: "1", set: "0", "distance.0": "2", "distance2.0": "4", "angle.0": "45" }),
  blocks(state) {
    const type = state.values.crossSection;
    const k = activeSet(state);
    const value = (key: string, j: number) => state.values[`${key}.${j}`] ?? "";
    const describe = (j: number) =>
      `Set ${j + 1}: ` + (type === "asymmetric" ? `Distance 1 = ${value("distance", j)}, Distance 2 = ${value("distance2", j)}` : type === "offsetAndAngle" ? `Distance = ${value("distance", j)}, Angle = ${value("angle", j)}` : `Distance = ${value("distance", j)}`);
    return withPreview([
      {
        title: "Edge",
        rows: [
          step(`edges.${k}`, "Select Edge", "Select edges to chamfer", ["edge"], { multiple: true, intent: "edge", rule: "tangent" }),
          choice("crossSection", "Cross Section", [["symmetric", "Symmetric"], ["asymmetric", "Asymmetric"], ["offsetAndAngle", "Offset and Angle"]]),
          number(`distance.${k}`, type === "asymmetric" ? "Distance 1" : "Distance", "mm"),
          ...(type === "asymmetric" ? [number(`distance2.${k}`, "Distance 2", "mm")] : []),
          ...(type === "offsetAndAngle" ? [number(`angle.${k}`, "Angle", "deg")] : []),
          ...(type !== "symmetric" ? [toggle("reverse")] : []),
          ...setListRows(state, "edges", "edges", describe),
        ],
      },
      { title: "Settings", collapsed: true, rows: [fixed("Offset Method", "Offset Edges along Faces")] },
    ]);
  },
  action: (state, id) => setListAction(state, id, "edges", CHAMFER_KEYS),
  params(get) {
    const sets = filledSets(get, "edges");
    if (sets.length === 0) return { missing: "Select edges to chamfer" };
    const type = get.text("crossSection");
    const rows = sets.map(({ k, names }) => {
      const distance = get.entry(`distance.${k}`, ofSet(get.state, type === "asymmetric" ? "Distance 1" : "Distance", k), "positive");
      if (type === "asymmetric") return { edges: names, distance, distance2: get.entry(`distance2.${k}`, ofSet(get.state, "Distance 2", k), "positive") };
      if (type === "offsetAndAngle") return { edges: names, distance, angle: get.entry(`angle.${k}`, ofSet(get.state, "Angle", k), "positive") };
      return { edges: names, distance };
    });
    const common = { ...oneBody(get, sets, "Chamfer"), ...(type !== "symmetric" ? { crossSection: type as "asymmetric" | "offsetAndAngle" } : {}), ...(type !== "symmetric" && get.on("reverse") ? { reverse: true } : {}) };
    return { type: "chamfer", params: rows.length === 1 ? { ...common, ...rows[0]! } : { ...common, sets: rows } };
  },
  load(feature, load) {
    const p = feature.params as Of<"chamfer">;
    const sets = ("sets" in p ? p.sets : [p]) as ({ edges?: string[] } & ChamferDistances)[];
    load.set("sets", String(sets.length));
    load.set("crossSection", p.crossSection ?? "symmetric");
    sets.forEach((set, k) => {
      if ("edges" in set) load.entities(`edges.${k}`, "edge", set.edges, p.body);
      load.num(`distance.${k}`, set.distance);
      if (set.distance2 !== undefined) load.num(`distance2.${k}`, set.distance2);
      if (set.angle !== undefined) load.num(`angle.${k}`, set.angle);
    });
    load.set("reverse", Boolean(p.reverse));
  },
};

// --- Pattern Feature, Mirror ------------------------------------------------------------





const FEATURES_STEP = (cue: string): Row => step("features", "Select Feature", cue, ["feature"], { multiple: true });

/** The instances left out, as the dialog keeps them. */
export function suppressedOf(state: CommandState): [number, number][] {
  try {
    return JSON.parse(state.values.suppressed || "[]") as [number, number][];
  } catch {
    return [];
  }
}

/** The copies the last preview left out because they could not be applied, as the engine said them. */
export function failedOf(state: CommandState): FailedCopy[] {
  try {
    return JSON.parse(state.values.failed || "[]") as FailedCopy[];
  } catch {
    return [];
  }
}

/** The rows that say which copies are left out and how to remove them, red in the dialog. */
function failedRows(state: CommandState, context: Context, how: string): Row[] {
  const failed = failedOf(state);
  if (failed.length === 0) return [];
  const named = (copy: FailedCopy) => {
    if (copy.instance) return copy.reason;
    const source = context.features.find((found) => found.id === copy.feature);
    return `${source ? (COMMANDS[source.type]?.title ?? source.type) : "Feature"} (${copy.feature}): ${copy.reason}`;
  };
  return [{ row: "warning", text: `Left out: ${failed.map(named).join("; ")}. ${how}` }];
}

const pattern: CommandDef = {
  kind: "pattern",
  title: "Pattern Feature",
  icon: "patternFeature",
  type: "pattern",
  ready: "Specify the spacing, then click OK or MB2",
  defaults: () => ({ ...BASE, ...LAYOUT_DEFAULTS, suppressed: "[]" }),
  changed: layoutChanged,
  transient: ["failed"],
  blocks(state, context) {
    const left = suppressedOf(state);
    return withPreview([
      { title: "Features to Pattern", rows: [FEATURES_STEP("Select features to pattern")] },
      { title: "Pattern Definition", rows: [choice("layout", "Layout", LAYOUTS)] },
      ...layoutBlocks(state),
      {
        title: "Instance Points",
        rows: [
          { row: "note", text: left.length === 0 ? "None suppressed" : `Suppressed instances: ${left.map(([i, j]) => `(${i}, ${j})`).join(" ")}` },
          ...(left.length > 0 ? [{ row: "action", id: "unsuppressAll", label: "Unsuppress All" } as Row] : []),
          ...failedRows(state, context, "Click the instance point of an instance to suppress it."),
        ],
      },
      { title: "Pattern Method", collapsed: true, rows: [fixed("Method", "Simple")] },
    ]);
  },
  action: (state, id) => (id === "unsuppressAll" ? { ...state, values: { ...state.values, suppressed: "[]" } } : state),
  params(get) {
    const left = suppressedOf(get.state);
    return { type: "pattern", params: { features: get.features("features"), ...(left.length > 0 ? { suppressed: left } : {}), ...layoutParams(get) } as ExtendedFeatureParams["pattern"] };
  },
  load(feature, load) {
    const p = feature.params as Of<"pattern">;
    load.add("features", ...p.features.map((id): Picked => ({ kind: "feature", id })));
    load.set("suppressed", JSON.stringify(p.suppressed ?? []));
    loadLayout(load, p as never);
  },
};

const mirrorFeature: CommandDef = {
  kind: "mirrorFeature",
  title: "Mirror Feature",
  icon: "mirrorFeature",
  type: "mirrorFeature",
  ready: "Click OK or MB2",
  defaults: () => ({ ...BASE }),
  transient: ["failed"],
  blocks(state, context) {
    // A plane built in place is a New Plane: the option follows the type, which a loaded feature holds.
    const made = (state.values["plane.type"] ?? "inferred") !== "inferred";
    const fresh = (state.values.planeOption ?? (made ? "new" : "existing")) === "new";
    return withPreview([
      { title: "Features to Mirror", rows: [FEATURES_STEP("Select features to mirror")] },
      {
        title: "Mirror Plane",
        rows: [
          choice("planeOption", "Plane", [["existing", "Existing Plane"], ["new", "New Plane"]]),
          fresh ? plane("plane", "Specify Plane", "Specify the mirror plane") : ({ ...plane("plane", "Select Plane", "Select the mirror plane"), existing: true } as Row),
          ...failedRows(state, context, "Remove that feature from the features to mirror, or choose another plane."),
        ],
      },
    ]);
  },
  changed(state, id) {
    if (id === "planeOption" && state.values.planeOption === "existing" && (state.values["plane.type"] ?? "inferred") !== "inferred") return { ...state, values: { ...state.values, "plane.type": "inferred" }, picks: { ...state.picks, plane: [] }, step: "plane" };
    if (id === "plane.type" && state.values["plane.type"] !== "inferred") return { ...state, values: { ...state.values, planeOption: "new" } };
    return state;
  },
  params: (get) => ({ type: "mirrorFeature", params: { features: get.features("features"), plane: get.plane("plane") } }),
  load(feature, load) {
    const p = feature.params as Of<"mirrorFeature">;
    load.add("features", ...p.features.map((id): Picked => ({ kind: "feature", id })));
    load.plane("plane", p.plane);
  },
};

// --- features that work on a body --------------------------------------------------------

const mirrorBody: CommandDef = {
  kind: "mirrorBody",
  title: "Mirror Geometry",
  icon: "mirrorGeometry",
  type: "mirrorBody",
  ready: "Click OK or MB2",
  soleBody: true,
  defaults: () => ({ ...BASE }),
  blocks: (_, context) => withPreview([{ title: "Geometry to Mirror", rows: [BODY_STEP(context, "Select Object", "Select the body to mirror")] }, { title: "Mirror Plane", rows: [plane("plane", "Specify Plane", "Select the mirror plane")] }]),
  params: (get) => ({ type: "mirrorBody", params: { ...bodyParam(get), plane: get.plane("plane") } }),
  load(feature, load) {
    const p = feature.params as Of<"mirrorBody">;
    load.body("body", p.body);
    load.plane("plane", p.plane);
  },
};


const shell: CommandDef = {
  kind: "shell",
  title: "Shell",
  icon: "shell",
  type: "shell",
  ready: "Specify the thickness, then click OK or MB2",
  defaults: () => ({ ...BASE, type: "removeFaces", thickness: "2", sets: "1", set: "0", "alternate.0": "4" }),
  blocks(state, context) {
    const k = activeSet(state);
    const held = (state.picks[`alternateFaces.${k}`] ?? []).length > 0 || setCount(state) > 1;
    return withPreview([
      { title: "Type", rows: [choice("type", "Type", [["removeFaces", "Remove Faces, Then Shell"], ["shellAllFaces", "Shell All Faces"]])] },
      state.values.type === "shellAllFaces" ? { title: "Body to Shell", rows: [BODY_STEP(context, "Select Body", "Select the body to shell")] } : { title: "Face to Pierce", rows: [FACES("faces", "Select faces to remove", "tangentFaces")] },
      { title: "Thickness", rows: [number("thickness", "Thickness", "mm"), toggle("outward")] },
      {
        title: "Alternate Thickness",
        collapsed: !held,
        rows: [
          step(`alternateFaces.${k}`, "Select Face", "Select faces for a wall of another thickness", ["face"], { multiple: true, intent: "face", rule: "tangentFaces", optional: true }),
          number(`alternate.${k}`, t("Thickness {n}", { n: k + 1 }), "mm"),
          ...setListRows(state, "alternateFaces", "faces", (j) => t("Thickness {n} = {value}", { n: j + 1, value: state.values[`alternate.${j}`] ?? "" })),
        ],
      },
    ]);
  },
  action: (state, id) => setListAction(state, id, "alternateFaces", ["alternate"]),
  params(get) {
    const direction = get.on("outward") ? { direction: "outward" as const } : {};
    const sets = filledSets(get, "alternateFaces");
    const alternate = sets.length > 0 ? { alternate: sets.map(({ k, names }) => ({ faces: names, thickness: get.entry(`alternate.${k}`, ofSet(get.state, "Thickness", k), "positive") })) } : {};
    if (get.text("type") === "shellAllFaces") return { type: "shell", params: { type: "shellAllFaces", ...bodyParam(get), thickness: get.num("thickness"), ...direction, ...alternate } };
    const { names: faces, body } = get.entities("faces");
    return { type: "shell", params: { faces, ...(body ? { body } : {}), thickness: get.num("thickness"), ...direction, ...alternate } };
  },
  load(feature, load) {
    const p = feature.params as Of<"shell">;
    load.set("type", p.type ?? "removeFaces");
    if ("faces" in p) load.entities("faces", "face", p.faces, p.body);
    else load.body("body", p.body);
    load.num("thickness", p.thickness);
    load.set("outward", p.direction === "outward");
    const alternate = p.alternate ?? [];
    load.set("sets", String(Math.max(1, alternate.length)));
    alternate.forEach((set, k) => {
      if ("faces" in set) load.entities(`alternateFaces.${k}`, "face", set.faces, p.body);
      load.num(`alternate.${k}`, set.thickness);
    });
  },
};

/** The faces of each filled set with its value, written flat when there is one set, as files without sets have it. */
function faceSetParams<K extends string>(get: Getter, step: string, key: K, label: (k: number) => string, rule: Rule, sign: (value: Value) => Value = (value) => value) {
  const sets = filledSets(get, step);
  const rows = sets.map(({ k, names }) => ({ faces: names, [key]: sign(get.entry(`${key}.${k}`, label(k), rule)) }) as { faces: string[] } & Record<K, Value>);
  return { ...oneBody(get, sets, "feature"), ...(rows.length === 1 ? rows[0]! : { sets: rows }) };
}

function loadFaceSets(load: Loader, sets: Record<string, unknown>[], key: string, body: string | undefined, value: (raw: Value) => Value = (raw) => raw): void {
  load.set("sets", String(sets.length));
  sets.forEach((set, k) => {
    if ("faces" in set) load.entities(`faces.${k}`, "face", set.faces as string[], body);
    load.num(`${key}.${k}`, value(set[key] as Value));
  });
}

const draft: CommandDef = {
  kind: "draft",
  title: "Draft",
  icon: "draft",
  type: "draft",
  ready: "Specify the angle, then click OK or MB2",
  defaults: () => ({ ...BASE, type: "face", sets: "1", set: "0", "angle.0": "10" }),
  blocks(state) {
    const k = activeSet(state);
    const type = state.values.type ?? "face";
    const typeRow = choice("type", "Type", [["face", "Face"], ["edges", "Edge"]]);
    const angles = (stepId: string) => [number(`angle.${k}`, `Angle ${k + 1}`, "deg", "nonZero"), ...setListRows(state, stepId, stepId, (j) => `Angle ${j + 1} = ${state.values[`angle.${j}`] ?? ""}`)];
    if (type === "edges") {
      return withPreview([
        { title: "Type", rows: [typeRow] },
        { title: "Draw Direction", rows: [vector("direction", { optional: true, inferredLabel: "ZC" }), toggle("direction.reverse")] },
        { title: "Stationary Edges", rows: [step(`edges.${k}`, "Select Edge", "Select stationary edges", ["edge"], { multiple: true, intent: "edge", rule: "tangent" }), ...angles("edges")] },
      ]);
    }
    return withPreview([
      { title: "Type", rows: [typeRow] },
      { title: "Draw Direction", rows: [vector("direction", { optional: true, inferredLabel: "Normal of the Stationary Face" }), toggle("direction.reverse")] },
      { title: "Draft References", rows: [fixed("Draft Method", "Stationary Face"), plane("plane", "Select Stationary Face", "Select stationary face")] },
      { title: "Faces to Draft", rows: [FACES(`faces.${k}`, "Select faces to draft", "tangentFaces"), ...angles("faces")] },
    ]);
  },
  action: (state, id) => setListAction(state, id, state.values.type === "edges" ? "edges" : "faces", ["angle"]),
  params(get) {
    const type = get.text("type") || "face";
    const direction = get.axis("direction");
    if (type === "edges") {
      const sets = filledSets(get, "edges");
      if (sets.length === 0) return { missing: "Select stationary edges" };
      const rows = sets.map(({ k, names }) => ({ edges: names, angle: get.entry(`angle.${k}`, `Angle ${k + 1}`, "nonZero") }));
      // Without a vector the draw direction is ZC, which the engine takes when none is given.
      const pull: AxisRef | undefined = direction ?? (get.on("direction.reverse") ? [0, 0, -1] : undefined);
      return { type: "draft", params: { ...oneBody(get, sets, "feature"), type: "edges", ...(rows.length === 1 ? rows[0]! : { sets: rows }), ...(pull ? { direction: pull } : {}) } };
    }
    if (filledSets(get, "faces").length === 0) return { missing: "Select faces to draft" };
    const faces = faceSetParams(get, "faces", "angle", (k) => `Angle ${k + 1}`, "nonZero");
    // Without a vector the draw direction is the normal of the stationary plane: reversing it turns that plane round.
    return { type: "draft", params: { ...faces, plane: get.plane("plane", direction ? undefined : "direction.reverse"), ...(direction ? { direction } : {}) } };
  },
  load(feature, load) {
    const p = feature.params as Of<"draft">;
    if ("type" in p && p.type === "edges") {
      load.set("type", "edges");
      const sets = ("sets" in p ? p.sets : [p]) as Record<string, unknown>[];
      load.set("sets", String(sets.length));
      sets.forEach((set, k) => {
        if ("edges" in set) load.entities(`edges.${k}`, "edge", set.edges as string[], p.body);
        load.num(`angle.${k}`, set.angle as Value);
      });
      const down = Array.isArray(p.direction) && p.direction[0] === 0 && p.direction[1] === 0 && p.direction[2] === -1;
      if (down) load.set("direction.reverse", "true");
      else load.axis("direction", p.direction);
      return;
    }
    const face = p as Extract<Of<"draft">, { plane: unknown }>;
    loadFaceSets(load, ("sets" in face ? face.sets : [face]) as Record<string, unknown>[], "angle", face.body);
    load.plane("plane", face.plane, face.direction ? undefined : "direction.reverse");
    load.axis("direction", face.direction);
  },
};

const negated = (value: Value): Value => (typeof value === "number" ? -value : `-(${value})`);

const offsetFace: CommandDef = {
  kind: "offsetFace",
  title: "Offset Face",
  icon: "offsetFace",
  type: "offsetFace",
  ready: "Specify the offset, then click OK or MB2",
  defaults: () => ({ ...BASE, sets: "1", set: "0", "distance.0": "1" }),
  blocks(state) {
    const k = activeSet(state);
    return withPreview([
      {
        title: "Faces to Offset",
        rows: [FACES(`faces.${k}`, "Select faces to offset"), number(`distance.${k}`, "Offset", "mm", "nonZero"), toggle("reverse"), ...setListRows(state, "faces", "faces", (j) => `Set ${j + 1}: Offset = ${state.values[`distance.${j}`] ?? ""}`)],
      },
    ]);
  },
  action: (state, id) => setListAction(state, id, "faces", ["distance"]),
  params: (get) => (filledSets(get, "faces").length === 0 ? { missing: "Select faces to offset" } : { type: "offsetFace", params: faceSetParams(get, "faces", "distance", (k) => ofSet(get.state, "Offset", k), "nonZero", get.on("reverse") ? negated : undefined) }),
  load(feature, load) {
    const p = feature.params as Of<"offsetFace">;
    const sets = ("sets" in p ? p.sets : [p]) as { distance: Value }[];
    // Reverse Direction applies to every set: it is pressed when every offset is negative, `-(formula)` being how a reversed formula is stored.
    const reversedValue = (value: Value) => (typeof value === "number" ? value < 0 : /^-\(.*\)$/.test(value));
    const reversed = sets.every((set) => reversedValue(set.distance));
    load.set("reverse", reversed);
    loadFaceSets(load, sets as unknown as Record<string, unknown>[], "distance", p.body, (value) => (!reversed ? value : typeof value === "number" ? -value : value.slice(2, -1)));
  },
};

const scaleBody: CommandDef = {
  kind: "scaleBody",
  title: "Scale Body",
  icon: "scaleBody",
  type: "scaleBody",
  ready: "Specify the scale factor, then click OK or MB2",
  defaults: () => ({ ...BASE, factor: "1.5" }),
  blocks: (_, context) => withPreview([{ title: "Type", rows: [fixed("Type", "Uniform")] }, { title: "Body", rows: [BODY_STEP(context)] }, { title: "Scale Point", rows: [point("point", { optional: true })] }, { title: "Scale Factor", rows: [number("factor", "Uniform", "")] }]),
  params(get) {
    const at = get.point("point");
    return { type: "scaleBody", params: { ...bodyParam(get), factor: get.num("factor"), ...(at ? { point: at } : {}) } };
  },
  load(feature, load) {
    const p = feature.params as Of<"scaleBody">;
    load.body("body", p.body);
    load.num("factor", p.factor);
    load.point("point", p.point);
  },
};

// A face that is no plane cuts as far as it reaches: a face of a solid stands for itself, extended over
// its surface when it falls short; a face of a sheet stands for the whole sheet.
function cut(kind: "trimBody" | "splitBody", title: string): CommandDef {
  const options: [string, string][] = [["face", "Face or Plane"], ["newPlane", "New Plane"], ...(kind === "splitBody" ? ([["extrude", "Extrude"], ["revolve", "Revolve"]] as [string, string][]) : [])];
  const reverse = kind === "trimBody" ? [toggle("reverse")] : [];
  return {
    kind,
    title,
    icon: kind,
    type: kind,
    ready: "Click OK or MB2",
    soleBody: true,
    defaults: () => ({ ...BASE, toolOption: "face" }),
    blocks(state, context) {
      const option = state.values.toolOption ?? "face";
      const tool: Record<string, Row[]> = {
        face: [plane("plane", "Select Face or Plane", "Select a face, a sheet body or a plane that cuts the body through"), ...reverse],
        newPlane: [plane("plane", "Specify Plane", "Specify the plane that cuts the body"), ...reverse],
        extrude: [SECTION, vector("direction", { optional: true, inferredLabel: "Normal of the Section" })],
        revolve: [SECTION, vector("axis"), toggle("axis.reverse"), point("axisPoint", { optional: true, label: "Specify Point" })],
      };
      return withPreview([
        { title: "Target", rows: [BODY_STEP(context, "Select Body", "Select target body")] },
        { title: "Tool", rows: [choice("toolOption", "Tool Option", options), ...(tool[option] ?? [])] },
      ]);
    },
    params(get) {
      const option = get.text("toolOption") || "face";
      if (kind === "splitBody" && option === "extrude") {
        const direction = get.axis("direction");
        return { type: kind, params: { ...bodyParam(get), tool: { type: "extrude" as const, ...sectionOf(get, false), ...(direction ? { direction } : {}) } } };
      }
      if (kind === "splitBody" && option === "revolve") {
        return { type: kind, params: { ...bodyParam(get), tool: { type: "revolve" as const, ...sectionOf(get, false), axis: placedAxis(get, "axis", "axisPoint") ?? get.refuse("Specify the axis") } } };
      }
      return { type: kind, params: { ...bodyParam(get), plane: get.plane("plane", kind === "trimBody" ? "reverse" : undefined) } };
    },
    load(feature, load) {
      const p = feature.params as Of<"splitBody">;
      load.body("body", p.body);
      if ("tool" in p) {
        load.set("toolOption", p.tool.type);
        loadSection(p.tool, load);
        if (p.tool.type === "extrude") load.axis("direction", p.tool.direction);
        else loadPlacedAxis(load, "axis", "axisPoint", p.tool.axis as AxisRef);
        return;
      }
      load.set("toolOption", "face");
      load.plane("plane", p.plane, "reverse");
    },
  };
}

// No Settings block: the options the reference names for it are not documented.
const deleteBody: CommandDef = {
  kind: "deleteBody",
  title: "Delete Body",
  icon: "deleteBody",
  type: "deleteBody",
  ready: "Click OK or MB2",
  defaults: () => ({ ...BASE }),
  blocks: () => withPreview([{ title: "Body", rows: [step("bodies", "Select Body", "Select the bodies to delete", ["body"], { multiple: true })] }]),
  params(get) {
    const bodies = [...new Set(get.bodies("bodies"))];
    if (bodies.length === 0) get.refuse("Select the bodies to delete");
    return { type: "deleteBody", params: { bodies } };
  },
  load(feature, load) {
    for (const body of (feature.params as Of<"deleteBody">).bodies) load.body("bodies", String(body));
  },
};

export const COMMANDS: Record<string, CommandDef> = Object.fromEntries(
  [
    extrude,
    revolve,
    hole,
    block,
    cylinder,
    cone,
    sphere,
    combine("unite", "Unite"),
    combine("subtract", "Subtract"),
    combine("intersect", "Intersect"),
    datumPlane,
    datumAxis,
    datumCsys,
    edgeBlend,
    chamfer,
    pattern,
    mirrorFeature,
    mirrorBody,
    shell,
    draft,
    offsetFace,
    scaleBody,
    cut("trimBody", "Trim Body"),
    cut("splitBody", "Split Body"),
    deleteBody,
    ...CURVES,
    ...SWEEPS,
    ...WCS_COMMANDS,
    ...DISPLAY_COMMANDS,
    ...SIMULATION_COMMANDS,
    ...CORE_COMMANDS,
    rib,
    ...SHEET_METAL_COMMANDS,
    waveLink,
    promoteBody,
    assemblyCut,
    rasterImage,
  ].map((def) => [def.kind, def]),
);

/** A point at the center of mass of bodies: Measure Body reopens it, not a feature dialog. */
export const isCentroidPoint = (feature: Feature): boolean => (feature.type as string) === "point" && (feature.params as unknown as PointParams).type === "centroid";

/** The command whose dialog edits a feature. */
export function commandFor(feature: Feature): CommandDef | undefined {
  if (isPromotion(feature)) return promoteBody;
  if (isCentroidPoint(feature)) return undefined;
  const type = feature.type as string;
  return Object.values(COMMANDS).find((def) => (Array.isArray(def.type) ? def.type.includes(type) : def.type === type));
}
