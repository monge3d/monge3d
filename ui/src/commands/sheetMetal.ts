// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ExtendedFeatureParams, Feature, FlatParams, SheetBendLine, SheetMetalPreferences, Value } from "../engine/types";
import { store } from "../app/store";
import { loadSection, SECTION, sectionOf } from "./curves";
import { BASE, check, choice, entityRef, fixed, number, step, toggle, withPreview, type Block, type CommandDef, type CommandState, type Getter, type Loader, type Row } from "./model";

// Sheet metal Tab, Flange, Contour Flange, Hem Flange, Break Corner, Bend, Jog, Unbend and Rebend, after the reference modeler. A value a feature leaves out
// follows the part's Sheet Metal Preferences; Use Local Value gives the feature its own.

type TabParams = ExtendedFeatureParams["sheetTab"];
type FlangeParams = ExtendedFeatureParams["sheetFlange"];
type ContourParams = ExtendedFeatureParams["sheetContourFlange"];

const DEFAULTS: SheetMetalPreferences = { thickness: 1, radius: 1, reliefDepth: 3, reliefWidth: 3, neutralFactor: 0.33 };

const preferences = (): SheetMetalPreferences => store.get().document?.sheetMetal ?? DEFAULTS;

/** A feature that can start the sheet metal body. */
const isSheetMetal = (feature: Feature): boolean => !feature.suppressed && ((feature.type as string) === "sheetTab" || (feature.type as string) === "sheetContourFlange");

/**
 * A field linked to the preference `key` until Use Local Value is checked: the linked value is shown
 * and not sent, the local one is a number of the feature.
 */
function linked(state: CommandState, id: keyof SheetMetalPreferences, label: string, unit: "mm" | "", rule: "positive" | "nonNegative" = "positive"): Row[] {
  const local = `${id}.local`;
  const value = preferences()[id];
  return state.values[local] === "true"
    ? [number(id, label, unit, rule), check(local, "Use Local Value")]
    : [fixed(label, `${value}${unit ? ` ${unit}` : ""} (Sheet Metal Preferences)`), check(local, "Use Local Value")];
}

const linkedValue = <K extends keyof SheetMetalPreferences>(get: Getter, id: K): Partial<Record<K, Value>> => (get.on(`${id}.local`) ? ({ [id]: get.num(id) } as Partial<Record<K, Value>>) : {});

function loadLinked(load: Loader, id: keyof SheetMetalPreferences, value: Value | undefined): void {
  load.set(`${id}.local`, value !== undefined);
  load.num(id, value ?? preferences()[id]);
}

const linkedDefaults = (): Record<string, string> => {
  const given = preferences();
  return Object.fromEntries((Object.keys(given) as (keyof SheetMetalPreferences)[]).flatMap((key): [string, string][] => [
      [key, String(given[key])],
      [`${key}.local`, "false"],
    ]),
  );
};

const TAB_TYPES: [string, string][] = [
  ["base", "Base"],
  ["secondary", "Secondary"],
];

const sheetTab: CommandDef = {
  kind: "sheetTab",
  title: "Tab",
  icon: "sheetTab",
  type: "sheetTab",
  ready: "Select a closed sketch, then click OK or MB2",
  defaults: (context) => ({ ...BASE, ...linkedDefaults(), tabType: context.features.some(isSheetMetal) ? "secondary" : "base", reverse: "false" }),
  blocks(state) {
    const base = state.values.tabType !== "secondary";
    return withPreview([
      { title: "Type", rows: [choice("tabType", "Type", TAB_TYPES)] },
      { title: "Section", rows: [SECTION] },
      ...(base ? [{ title: "Thickness", rows: [...linked(state, "thickness", "Thickness", "mm"), toggle("reverse")] }] : []),
    ]);
  },
  params(get) {
    const section = sectionOf(get);
    if (!("section" in section) && section.sketch === undefined) return { missing: "Select the section" };
    const base = get.text("tabType") !== "secondary";
    const params: TabParams = {
      ...section,
      type: base ? "base" : "secondary",
      ...(base ? linkedValue(get, "thickness") : {}),
      ...(base && get.on("reverse") ? { reverse: true } : {}),
    };
    return { type: "sheetTab", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as TabParams;
    loadSection(p as Parameters<typeof loadSection>[0], load);
    load.set("tabType", p.type ?? "base");
    loadLinked(load, "thickness", p.thickness);
    load.set("reverse", p.reverse ?? false);
  },
};

const WIDTHS: [string, string][] = [
  ["full", "Full"],
  ["atCenter", "At Center"],
  ["atEnd", "At End"],
  ["fromEnd", "From End"],
  ["fromBothEnds", "From Both Ends"],
];

const LENGTH_REFERENCES: [string, string][] = [
  ["inside", "Inside"],
  ["outside", "Outside"],
  ["web", "Web"],
];

const INSETS: [string, string][] = [
  ["materialInside", "Material Inside"],
  ["materialOutside", "Material Outside"],
  ["bendOutside", "Bend Outside"],
];

const RELIEFS: [string, string][] = [
  ["square", "Square"],
  ["round", "Round"],
  ["none", "None"],
];

/** Bend Parameters and Bend Relief, shared by the features that bend. */
const bendBlock = (state: CommandState): Block => ({ title: "Bend Parameters", rows: [...linked(state, "radius", "Bend Radius", "mm"), ...linked(state, "neutralFactor", "Neutral Factor", "", "nonNegative")] });

const reliefBlock = (state: CommandState): Block => ({
  title: "Bend Relief",
  rows: [
    choice("relief", "Relief", RELIEFS),
    ...(state.values.relief !== "none" ? [...linked(state, "reliefDepth", "Depth", "mm", "nonNegative"), ...linked(state, "reliefWidth", "Width", "mm"), check("extendRelief", "Extend Relief")] : []),
  ],
});

type BendValues = Pick<FlangeParams, "radius" | "neutralFactor" | "relief" | "reliefDepth" | "reliefWidth" | "extendRelief">;

const bendValues = (get: Getter): BendValues => ({ ...linkedValue(get, "radius"), ...linkedValue(get, "neutralFactor") });

function reliefValues(get: Getter): BendValues {
  const relief = get.text("relief") as NonNullable<FlangeParams["relief"]>;
  return {
    ...(relief !== "square" ? { relief } : {}),
    ...(relief !== "none" ? { ...linkedValue(get, "reliefDepth"), ...linkedValue(get, "reliefWidth"), ...(get.on("extendRelief") ? { extendRelief: true } : {}) } : {}),
  };
}

function loadBend(load: Loader, p: BendValues): void {
  loadLinked(load, "radius", p.radius);
  loadLinked(load, "neutralFactor", p.neutralFactor);
  load.set("relief", p.relief ?? "square");
  loadLinked(load, "reliefDepth", p.reliefDepth);
  loadLinked(load, "reliefWidth", p.reliefWidth);
  load.set("extendRelief", p.extendRelief ?? false);
}

function widthRows(option: string): Row[] {
  if (option === "atCenter" || option === "atEnd") return [number("width", "Width", "mm")];
  if (option === "fromEnd") return [number("distance", "Distance", "mm", "nonNegative"), number("width", "Width", "mm")];
  if (option === "fromBothEnds") return [number("distance", "Distance 1", "mm", "nonNegative"), number("distance2", "Distance 2", "mm", "nonNegative")];
  return [];
}

const sheetFlange: CommandDef = {
  kind: "sheetFlange",
  title: "Flange",
  icon: "flange",
  type: "sheetFlange",
  ready: "Specify the length and the angle, then click OK or MB2",
  defaults: () => ({
    ...BASE,
    ...linkedDefaults(),
    widthOption: "full",
    width: "20",
    distance: "10",
    distance2: "10",
    otherEnd: "false",
    length: "25",
    lengthReverse: "false",
    angle: "90",
    lengthReference: "inside",
    inset: "materialInside",
    flangeOffset: "0",
    reverseOffset: "false",
    relief: "square",
    extendRelief: "false",
  }),
  blocks(state) {
    const option = state.values.widthOption ?? "full";
    return withPreview([
      {
        title: "Edge",
        rows: [step("edge", "Select Edge", "Select a straight edge of the sheet metal body, on the side the flange bends toward", ["edge"])],
      },
      {
        title: "Width",
        rows: [choice("widthOption", "Width Option", WIDTHS), ...widthRows(option), ...(option === "atEnd" || option === "fromEnd" ? [toggle("otherEnd", "Other End")] : [])],
      },
      {
        title: "Flange Properties",
        rows: [
          number("length", "Length", "mm"),
          number("angle", "Angle", "deg"),
          choice("lengthReference", "Length Reference", LENGTH_REFERENCES),
          choice("inset", "Inset", INSETS),
          number("flangeOffset", "Offset", "mm", "any"),
          toggle("reverseOffset", "Reverse Offset"),
        ],
      },
      bendBlock(state),
      reliefBlock(state),
    ]);
  },
  params(get) {
    const picked = get.one("edge");
    if (picked?.kind !== "edge") return { missing: "Select the edge" };
    const option = get.text("widthOption") as NonNullable<FlangeParams["widthOption"]>;
    const angle = get.value("angle");
    if (angle >= 180) get.refuse("Angle: lies between 0 and 180 degrees");
    const params: FlangeParams = {
      edge: entityRef(get.context, picked) as FlangeParams["edge"],
      ...(option !== "full" ? { widthOption: option } : {}),
      ...(option === "atCenter" || option === "atEnd" || option === "fromEnd" ? { width: get.num("width") } : {}),
      ...(option === "fromEnd" || option === "fromBothEnds" ? { distance: get.num("distance") } : {}),
      ...(option === "fromBothEnds" ? { distance2: get.num("distance2") } : {}),
      ...((option === "atEnd" || option === "fromEnd") && get.on("otherEnd") ? { otherEnd: true } : {}),
      length: get.num("length"),
      angle: get.num("angle"),
      lengthReference: get.text("lengthReference") as NonNullable<FlangeParams["lengthReference"]>,
      inset: get.text("inset") as NonNullable<FlangeParams["inset"]>,
      ...(get.value("flangeOffset") !== 0 ? { flangeOffset: get.num("flangeOffset") } : {}),
      ...(get.on("reverseOffset") ? { reverseOffset: true } : {}),
      ...bendValues(get),
      ...reliefValues(get),
    };
    return { type: "sheetFlange", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as FlangeParams;
    load.add("edge", load.entity("edge", p.edge.name, p.edge.body));
    load.set("widthOption", p.widthOption ?? "full");
    load.num("width", p.width);
    load.num("distance", p.distance);
    load.num("distance2", p.distance2);
    load.set("otherEnd", p.otherEnd ?? false);
    load.num("length", p.length);
    load.num("angle", p.angle ?? 90);
    load.set("lengthReference", p.lengthReference ?? "inside");
    load.set("inset", p.inset ?? "materialInside");
    load.num("flangeOffset", p.flangeOffset ?? 0);
    load.set("reverseOffset", p.reverseOffset ?? false);
    loadBend(load, p);
  },
};

type HemParams = ExtendedFeatureParams["sheetHem"];
type BreakCornerParams = ExtendedFeatureParams["sheetBreakCorner"];

/** Hem Flange, type Open: the edge folded back over its web by a half turn. */
const sheetHem: CommandDef = {
  kind: "sheetHem",
  title: "Hem Flange",
  icon: "hemFlange",
  type: "sheetHem",
  ready: "Specify the flange length, then click OK or MB2",
  defaults: () => ({ ...BASE, ...linkedDefaults(), type: "open", length: "10", inset: "materialInside" }),
  blocks(state) {
    return withPreview([
      { title: "Type", rows: [choice("type", "Type", [["open", "Open"]])] },
      { title: "Edge to Hem", rows: [step("edge", "Select Edge", "Select a straight edge of the sheet metal body, on the side the hem folds toward", ["edge"])] },
      { title: "Inset", rows: [choice("inset", "Inset", INSETS)] },
      { title: "Bend Parameters", rows: [...linked(state, "radius", "Bend Radius", "mm"), number("length", "Flange Length", "mm"), ...linked(state, "neutralFactor", "Neutral Factor", "", "nonNegative")] },
    ]);
  },
  params(get) {
    const picked = get.one("edge");
    if (picked?.kind !== "edge") return { missing: "Select the edge" };
    const params: HemParams = {
      edge: entityRef(get.context, picked) as HemParams["edge"],
      length: get.num("length"),
      inset: get.text("inset") as NonNullable<HemParams["inset"]>,
      ...bendValues(get),
    };
    return { type: "sheetHem", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as HemParams;
    load.add("edge", load.entity("edge", p.edge.name, p.edge.body));
    load.set("type", "open");
    load.num("length", p.length);
    load.set("inset", p.inset ?? "materialInside");
    loadLinked(load, "radius", p.radius);
    loadLinked(load, "neutralFactor", p.neutralFactor);
  },
};

const BREAK_METHODS: [string, string][] = [
  ["blend", "Blend"],
  ["chamfer", "Chamfer"],
];

/** Break Corner: corners of the outline, edges across the thickness, blended or chamfered. */
const sheetBreakCorner: CommandDef = {
  kind: "sheetBreakCorner",
  title: "Break Corner",
  icon: "breakCorner",
  type: "sheetBreakCorner",
  ready: "Select more corners, Shift+click to deselect, or click OK or MB2",
  defaults: () => ({ ...BASE, method: "blend", radius: "5", distance: "5" }),
  blocks(state) {
    const blend = (state.values.method ?? "blend") === "blend";
    return withPreview([
      { title: "Corner", rows: [step("edges", "Select Edge", "Select corner edges across the thickness of the sheet metal body", ["edge"], { multiple: true, intent: "edge", rule: "single" })] },
      { title: "Break Corner Properties", rows: [choice("method", "Method", BREAK_METHODS), blend ? number("radius", "Radius", "mm") : number("distance", "Distance", "mm")] },
    ]);
  },
  params(get) {
    const edges = get.picks("edges").flatMap((entry) => (entry.kind === "edge" ? [entityRef(get.context, entry) as BreakCornerParams["edges"][number]] : []));
    if (edges.length === 0) return { missing: "Select corner edges across the thickness of the sheet metal body" };
    const blend = get.text("method") === "blend";
    const params: BreakCornerParams = {
      edges,
      ...(blend ? { radius: get.num("radius") } : { method: "chamfer" as const, distance: get.num("distance") }),
    };
    return { type: "sheetBreakCorner", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as BreakCornerParams;
    for (const edge of p.edges) load.add("edges", load.entity("edge", edge.name, edge.body));
    load.set("method", p.method ?? "blend");
    load.num("radius", p.radius ?? 5);
    load.num("distance", p.distance ?? 5);
  },
};

type ClosedCornerParams = ExtendedFeatureParams["sheetClosedCorner"];

const CORNER_TYPES: [string, string][] = [
  ["closeAndRelief", "Close and Relief"],
  ["relief", "Relief"],
];
const CORNER_RELIEFS: [string, string][] = [
  ["circular", "Circular Cutout"],
  ["u", "U Cutout"],
  ["v", "V Cutout"],
];
const CORNER_OVERLAPS: [string, string][] = [
  ["none", "None"],
  ["side1", "Side 1"],
  ["side2", "Side 2"],
];

/** The treatment a corner gets: a relief alone cannot be open. */
function cornerTreatment(type: string, treatment: string): string {
  return type === "relief" && treatment === "open" ? "circular" : treatment;
}

/** Closed Corner: two adjacent bends closed at their corner with a relief where they meet, or the relief alone. */
const sheetClosedCorner: CommandDef = {
  kind: "sheetClosedCorner",
  title: "Closed Corner",
  icon: "closedCorner",
  type: "sheetClosedCorner",
  ready: "Click OK or MB2",
  defaults: () => ({ ...BASE, type: "closeAndRelief", treatment: "circular", overlap: "none", overlapRatio: "1", gap: "0.1", diameter: "4", length: "2", angle1: "45", angle2: "45", offset: "0" }),
  blocks(state) {
    const type = state.values.type ?? "closeAndRelief";
    const closing = type === "closeAndRelief";
    const treatment = cornerTreatment(type, state.values.treatment ?? "circular");
    const overlap = state.values.overlap ?? "none";
    const relief: Row[] =
      treatment === "circular"
        ? [number("diameter", "Diameter", "mm")]
        : treatment === "u"
          ? [number("diameter", "Diameter", "mm"), number("length", "Length", "mm")]
          : treatment === "v"
            ? [number("angle1", "Angle 1", "deg"), number("angle2", "Angle 2", "deg"), number("offset", "Offset", "mm", "nonNegative"), number("length", "Length", "mm")]
            : [];
    return withPreview([
      { title: "Type", rows: [choice("type", "Type", CORNER_TYPES)] },
      { title: "Bends to Close", rows: [step("bends", "Select Adjacent Bends", "Select a curved face of each of two adjacent bends", ["face"], { multiple: true, exactly: 2 })] },
      {
        title: "Corner Properties",
        rows: [
          choice("treatment", "Treatment", closing ? [["open", "Open"], ...CORNER_RELIEFS] : CORNER_RELIEFS),
          ...(closing ? [choice("overlap", "Overlap", CORNER_OVERLAPS), ...(overlap === "none" ? [] : [number("overlapRatio", "Overlap Ratio", "", "nonNegative")]), number("gap", "Gap", "mm")] : []),
        ],
      },
      ...(relief.length > 0 ? [{ title: "Relief Properties", rows: relief }] : []),
    ]);
  },
  params(get) {
    const bends = get.picks("bends").flatMap((entry) => (entry.kind === "face" ? [entityRef(get.context, entry) as ClosedCornerParams["bends"][number]] : []));
    if (bends.length !== 2) return { missing: "Select a curved face of each of two adjacent bends" };
    const type = get.text("type") as NonNullable<ClosedCornerParams["type"]>;
    const treatment = cornerTreatment(type, get.text("treatment")) as NonNullable<ClosedCornerParams["treatment"]>;
    const overlap = get.text("overlap") as NonNullable<ClosedCornerParams["overlap"]>;
    const params: ClosedCornerParams = {
      bends,
      type,
      treatment,
      ...(type === "closeAndRelief" ? { overlap, ...(overlap === "none" ? {} : { overlapRatio: get.num("overlapRatio") }), gap: get.num("gap") } : {}),
      ...(treatment === "circular" || treatment === "u" ? { diameter: get.num("diameter") } : {}),
      ...(treatment === "u" || treatment === "v" ? { length: get.num("length") } : {}),
      ...(treatment === "v" ? { angle1: get.num("angle1"), angle2: get.num("angle2"), offset: get.num("offset") } : {}),
    };
    return { type: "sheetClosedCorner", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as ClosedCornerParams;
    for (const bend of p.bends ?? []) load.add("bends", load.entity("face", bend.name, bend.body));
    load.set("type", p.type ?? "closeAndRelief");
    load.set("treatment", p.treatment ?? "circular");
    load.set("overlap", p.overlap ?? "none");
    load.num("overlapRatio", p.overlapRatio ?? 1);
    load.num("gap", p.gap ?? 0.1);
    load.num("diameter", p.diameter ?? 4);
    load.num("length", p.length ?? 2);
    load.num("angle1", p.angle1 ?? 45);
    load.num("angle2", p.angle2 ?? 45);
    load.num("offset", p.offset ?? 0);
  },
};

const CONTOUR_WIDTHS: [string, string][] = [
  ["finite", "Finite"],
  ["symmetric", "Symmetric"],
];

/**
 * Contour Flange: an open sketch of lines and arcs drawing one face of the sheet, each sharp corner bent at the
 * bend radius. Base sweeps it by its width; secondary starts it on a straight edge of the body and runs it along
 * that edge to its end, the edge found from the profile when none is selected.
 */
const sheetContourFlange: CommandDef = {
  kind: "sheetContourFlange",
  title: "Contour Flange",
  icon: "contourFlange",
  type: "sheetContourFlange",
  ready: "Select an open sketch, then click OK or MB2",
  defaults: (context) => ({
    ...BASE,
    ...linkedDefaults(),
    flangeType: context.features.some(isSheetMetal) ? "secondary" : "base",
    reverse: "false",
    widthOption: "finite",
    width: "50",
    reverseWidth: "false",
    relief: "square",
    extendRelief: "false",
  }),
  blocks(state) {
    const base = state.values.flangeType !== "secondary";
    const width: Row[] = base
      ? [choice("widthOption", "Width Option", CONTOUR_WIDTHS), number("width", "Width", "mm"), ...(state.values.widthOption !== "symmetric" ? [toggle("reverseWidth", "Reverse Width")] : [])]
      : [fixed("Width Option", "To End")];
    return withPreview([
      { title: "Type", rows: [choice("flangeType", "Type", TAB_TYPES)] },
      { title: "Section", rows: [SECTION] },
      ...(base ? [] : [{ title: "Edge", rows: [step("edge", "Select Edge", "Select the straight edge the profile starts on, or none to find it from the profile", ["edge"], { optional: true })] }]),
      ...(base ? [{ title: "Thickness", rows: [...linked(state, "thickness", "Thickness", "mm"), toggle("reverse")] }] : []),
      { title: "Width", rows: width },
      bendBlock(state),
      ...(base ? [] : [reliefBlock(state)]),
    ]);
  },
  params(get) {
    const section = sectionOf(get, false);
    const sketch = "sketch" in section ? section.sketch : undefined;
    if (sketch === undefined) {
      if ("section" in section && section.section.length > 0) return get.refuse("Select the curves of one sketch for the profile");
      return { missing: "Select the section" };
    }
    const curves = "curves" in section && section.curves && section.curves.length > 0 ? { curves: section.curves } : {};
    const base = get.text("flangeType") !== "secondary";
    const edge = get.one("edge");
    const option = get.text("widthOption") as "finite" | "symmetric";
    const params: ContourParams = base
      ? {
          sketch,
          ...curves,
          type: "base",
          ...linkedValue(get, "thickness"),
          ...(get.on("reverse") ? { reverse: true } : {}),
          ...(option !== "finite" ? { widthOption: option } : {}),
          width: get.num("width"),
          ...(option === "finite" && get.on("reverseWidth") ? { reverseWidth: true } : {}),
          ...bendValues(get),
        }
      : {
          sketch,
          ...curves,
          type: "secondary",
          ...(edge?.kind === "edge" ? { edge: entityRef(get.context, edge) as ContourParams["edge"] } : {}),
          ...bendValues(get),
          ...reliefValues(get),
        };
    return { type: "sheetContourFlange", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as ContourParams;
    loadSection(p, load);
    load.set("flangeType", p.type ?? "base");
    if (p.edge) load.add("edge", load.entity("edge", p.edge.name, p.edge.body));
    loadLinked(load, "thickness", p.thickness);
    load.set("reverse", p.reverse ?? false);
    load.set("widthOption", p.widthOption === "symmetric" ? "symmetric" : "finite");
    load.num("width", p.width ?? 50);
    load.set("reverseWidth", p.reverseWidth ?? false);
    loadBend(load, p);
  },
};

type BendParams = ExtendedFeatureParams["sheetBend"];
type JogParams = ExtendedFeatureParams["sheetJog"];

const BEND_INSETS: [string, string][] = [
  ["outerMoldLine", "Outer Mold Line Profile"],
  ["bendCenterLine", "Bend Center Line Profile"],
  ["innerMoldLine", "Inner Mold Line Profile"],
  ["materialInside", "Material Inside"],
  ["materialOutside", "Material Outside"],
];

const HEIGHT_REFERENCES: [string, string][] = [
  ["outside", "Outside"],
  ["inside", "Inside"],
];

const LINE_DEFAULTS = { reverse: "false", reverseSide: "false", extend: "false", angle: "90", relief: "square", extendRelief: "false" };

/** The line and its target face, the first two groups of Bend and Jog. */
const lineBlocks = (title: string): Block[] => [
  { title, rows: [SECTION] },
  { title: "Target", rows: [step("face", "Select Face", "Select the flat face to bend, or none for the face the line lies on", ["face"], { optional: true })] },
];

/** The line, its face, the directions, Extend Section and the bend values: what Bend and Jog send alike. */
function lineValues(get: Getter): { missing: string } | SheetBendLine {
  const section = sectionOf(get, false);
  const sketch = "sketch" in section ? section.sketch : undefined;
  if (sketch === undefined) {
    if ("section" in section && section.section.length > 0) return get.refuse("Select a line of a sketch");
    return { missing: "Select the line" };
  }
  const angle = get.value("angle");
  if (angle >= 180) get.refuse("Angle: lies between 0 and 180 degrees");
  const face = get.one("face");
  return {
    sketch,
    ...("curves" in section && section.curves && section.curves.length > 0 ? { curves: section.curves } : {}),
    ...(face?.kind === "face" ? { face: entityRef(get.context, face) as SheetBendLine["face"] } : {}),
    angle: get.num("angle"),
    ...(get.on("reverse") ? { reverse: true } : {}),
    ...(get.on("reverseSide") ? { reverseSide: true } : {}),
    ...(get.on("extend") ? { extend: true } : {}),
    ...bendValues(get),
    ...reliefValues(get),
  };
}

function loadLine(p: SheetBendLine, load: Loader): void {
  loadSection(p, load);
  if (p.face) load.add("face", load.entity("face", p.face.name, p.face.body));
  load.num("angle", p.angle ?? 90);
  load.set("reverse", p.reverse ?? false);
  load.set("reverseSide", p.reverseSide ?? false);
  load.set("extend", p.extend ?? false);
  loadBend(load, p);
}

/** Bend: a flat face bent along one sketch line; the side of less material moves unless Reverse Side. */
const sheetBend: CommandDef = {
  kind: "sheetBend",
  title: "Bend",
  icon: "bend",
  type: "sheetBend",
  ready: "Select a sketch line on a flat face of the sheet, then click OK or MB2",
  defaults: () => ({ ...BASE, ...linkedDefaults(), ...LINE_DEFAULTS, inset: "outerMoldLine" }),
  blocks(state) {
    return withPreview([
      ...lineBlocks("Bend Line"),
      {
        title: "Bend Properties",
        rows: [number("angle", "Angle", "deg"), toggle("reverse"), toggle("reverseSide", "Reverse Side"), choice("inset", "Inset", BEND_INSETS), check("extend", "Extend Section")],
      },
      bendBlock(state),
      reliefBlock(state),
    ]);
  },
  params(get) {
    const line = lineValues(get);
    if ("missing" in line) return line;
    const inset = get.text("inset") as NonNullable<BendParams["inset"]>;
    const params: BendParams = { ...line, ...(inset !== "outerMoldLine" ? { inset } : {}) };
    return { type: "sheetBend", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as BendParams;
    loadLine(p, load);
    load.set("inset", p.inset ?? "outerMoldLine");
  },
};

/** Jog: two opposite bends along one sketch line, the side beyond lifted by the height and kept parallel. */
const sheetJog: CommandDef = {
  kind: "sheetJog",
  title: "Jog",
  icon: "jog",
  type: "sheetJog",
  ready: "Select a sketch line on a flat face of the sheet, then click OK or MB2",
  defaults: () => ({ ...BASE, ...linkedDefaults(), ...LINE_DEFAULTS, height: "10", heightReference: "outside", inset: "materialInside" }),
  blocks(state) {
    return withPreview([
      ...lineBlocks("Jog Line"),
      {
        title: "Jog Properties",
        rows: [
          number("height", "Height", "mm"),
          toggle("reverse"),
          toggle("reverseSide", "Reverse Side"),
          number("angle", "Angle", "deg"),
          choice("heightReference", "Height Reference", HEIGHT_REFERENCES),
          choice("inset", "Inset", INSETS),
          check("extend", "Extend Section"),
        ],
      },
      bendBlock(state),
      reliefBlock(state),
    ]);
  },
  params(get) {
    const line = lineValues(get);
    if ("missing" in line) return line;
    const reference = get.text("heightReference") as NonNullable<JogParams["heightReference"]>;
    const inset = get.text("inset") as NonNullable<JogParams["inset"]>;
    const params: JogParams = {
      ...line,
      height: get.num("height"),
      ...(reference !== "outside" ? { heightReference: reference } : {}),
      ...(inset !== "materialInside" ? { inset } : {}),
    };
    return { type: "sheetJog", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as JogParams;
    loadLine(p, load);
    load.num("height", p.height);
    load.set("heightReference", p.heightReference ?? "outside");
    load.set("inset", p.inset ?? "materialInside");
  },
};

const ORIENTATIONS: [string, string][] = [
  ["default", "Default"],
  ["edge", "Edge"],
];

/**
 * Flat Solid and Flat Pattern share their dialog: the face that stays where it is (the face of the base tab away
 * from its sketch when none is selected), the orientation, and Fix at Current Timestamp.
 */
function flatCommand(kind: "sheetFlatSolid" | "sheetFlatPattern", title: string, icon: "flatSolid" | "flatPattern", faceTitle: string): CommandDef {
  return {
    kind,
    title,
    icon,
    type: kind,
    ready: "Click OK or MB2, or select the face that keeps its place",
    defaults: () => ({ ...BASE, orientation: "default", fixed: "false" }),
    blocks(state) {
      const edge = state.values.orientation === "edge";
      return withPreview([
        { title: faceTitle, rows: [step("face", "Select Face", "Select a flat face of the sheet metal body, or none for the top of the base tab", ["face"], { optional: true })] },
        {
          title: "Orientation",
          rows: [choice("orientation", "Orientation Method", ORIENTATIONS), ...(edge ? [step("edge", "Select Edge", "Select a straight edge of that face, laid along X", ["edge"])] : [])],
        },
        { title: "Settings", rows: [check("fixed", "Fix at Current Timestamp")] },
      ]);
    },
    params(get) {
      const face = get.one("face");
      const edge = get.one("edge");
      const byEdge = get.text("orientation") === "edge";
      if (byEdge && edge?.kind !== "edge") return { missing: "Select the edge" };
      const params: FlatParams = {
        ...(face?.kind === "face" ? { face: entityRef(get.context, face) as FlatParams["face"] } : {}),
        ...(byEdge && edge?.kind === "edge" ? { orientation: "edge" as const, edge: entityRef(get.context, edge) as FlatParams["edge"] } : {}),
        ...(get.on("fixed") ? { fixed: true } : {}),
      };
      return { type: kind, params };
    },
    load(feature: Feature, load) {
      const p = feature.params as unknown as FlatParams;
      if (p.face) load.add("face", load.entity("face", p.face.name, p.face.body));
      load.set("orientation", p.orientation ?? "default");
      if (p.edge) load.add("edge", load.entity("edge", p.edge.name, p.edge.body));
      load.set("fixed", p.fixed ?? false);
    },
  };
}

const sheetFlatSolid = flatCommand("sheetFlatSolid", "Flat Solid", "flatSolid", "Stationary Face");
const sheetFlatPattern = flatCommand("sheetFlatPattern", "Flat Pattern", "flatPattern", "Upward Face");

type UnbendParams = ExtendedFeatureParams["sheetUnbend"];
type RebendParams = ExtendedFeatureParams["sheetRebend"];

/** Unbend: bends laid flat as a feature of the history, so that a cutout can cross them before a Rebend. */
const sheetUnbend: CommandDef = {
  kind: "sheetUnbend",
  title: "Unbend",
  icon: "unbend",
  type: "sheetUnbend",
  ready: "Select the bends to unbend, then click OK or MB2",
  defaults: () => ({ ...BASE }),
  blocks() {
    return withPreview([
      {
        title: "Stationary Face",
        rows: [step("face", "Select Face", "Select a flat face that keeps its place, or none to keep the side each bend was made from", ["face"], { optional: true })],
      },
      { title: "Bend", rows: [step("bends", "Select Face", "Select a curved face of each bend to unbend", ["face"], { multiple: true })] },
    ]);
  },
  params(get) {
    const bends = get.picks("bends").flatMap((pick) => (pick.kind === "face" ? [entityRef(get.context, pick) as UnbendParams["bends"][number]] : []));
    if (bends.length === 0) return { missing: "Select a curved face of each bend to unbend" };
    const face = get.one("face");
    const params: UnbendParams = {
      bends,
      ...(face?.kind === "face" ? { face: entityRef(get.context, face) as UnbendParams["face"] } : {}),
    };
    return { type: "sheetUnbend", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as UnbendParams;
    for (const bend of p.bends ?? []) load.add("bends", load.entity("face", bend.name, bend.body));
    if (p.face) load.add("face", load.entity("face", p.face.name, p.face.body));
  },
};

const LAST_UNBEND = "last";

/** Rebend: the bends of an Unbend bent again, with what was made across them while flat. */
const sheetRebend: CommandDef = {
  kind: "sheetRebend",
  title: "Rebend",
  icon: "rebend",
  type: "sheetRebend",
  ready: "Choose the Unbend to bend again, then click OK or MB2",
  defaults: () => ({ ...BASE, unbend: LAST_UNBEND }),
  blocks(_state, context) {
    const unbends = context.features.filter((feature) => (feature.type as string) === "sheetUnbend" && !feature.suppressed);
    const options: [string, string][] = [[LAST_UNBEND, "Last Unbend"], ...unbends.map((feature): [string, string] => [String(feature.id), `SB Unbend (${feature.id})`])];
    return withPreview([{ title: "Bend", rows: [choice("unbend", "Unbend", options)] }]);
  },
  params(get) {
    const chosen = get.text("unbend");
    const id = Number(chosen);
    const params: RebendParams = chosen !== LAST_UNBEND && Number.isInteger(id) && id > 0 ? { unbend: id } : {};
    return { type: "sheetRebend", params };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as RebendParams;
    load.set("unbend", p.unbend !== undefined ? String(p.unbend) : LAST_UNBEND);
  },
};

export const SHEET_METAL_COMMANDS: CommandDef[] = [sheetTab, sheetFlange, sheetContourFlange, sheetHem, sheetClosedCorner, sheetBreakCorner, sheetBend, sheetJog, sheetUnbend, sheetRebend, sheetFlatSolid, sheetFlatPattern];
