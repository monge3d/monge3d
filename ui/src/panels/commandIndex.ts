// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AppState, Consultation } from "../app/store";
import { refusedInConsultation } from "../app/consultation";
import { activeWorkPart } from "../app/assemblyModel";
import { LAYOUTS, type LayoutName } from "../app/layouts";
import { PRESETS } from "../app/windows";
import { CONSTRAINT_LABELS, type ConstraintKind } from "../sketch/constraints";
import { CONSTRAINT_KEYS, constraintShortcut, toolShortcut } from "../sketch/keys";
import { SNAP_LABELS, SNAP_TYPES } from "../sketch/snap";
import { POINT_SNAP_LABELS, POINT_SNAP_TYPES, type PointSnapType } from "../app/snapPoints";
import type { IconName } from "./icons";
import { t } from "../i18n/i18n";
import frLabels from "../i18n/fr.json";

export const POINT_SNAP_ICONS: Record<PointSnapType, IconName> = { end: "snapEnd", mid: "snapMid", control: "snapControl", centre: "snapCentre", quadrant: "snapQuadrant", intersection: "snapIntersection", existing: "snapExisting", tangent: "snapTangent", onCurve: "snapOnCurve", onFace: "snapOnFace" };

/** What a command needs before it can run; the ribbon and the Command Finder read the same table. */
export type Need = "solid" | "looks" | "bodies2" | "body" | "measureBody" | "profile" | "geometry" | "feature" | "sheet" | "sheets2" | "components" | "assemblyWork" | "workPart" | "assemblies" | "parts2" | "measurable" | "sketchPick" | "anyFeature" | "drawing";

/** Where a command sits: a tab of the ribbon, the sketch ribbon, the Top Border Bar, or the scene bar of a step waiting for a point. */
export type Place = AppState["tab"] | "sketch" | "border" | "context" | "scene";

/** The objects whose MB3 menu holds a command: the Part Navigator and graphics window share them. */
export type ContextSurface = "feature" | "body" | "component" | "root" | "background";

export interface ContextInfo {
  surfaces: ContextSurface[];
  /** The texts the command takes in the menus: a toggle has two (Suppress, Unsuppress). */
  items: string[];
  /** Where to right-click, as the result writes it. */
  where: string;
  /** What to select first, for the status line. */
  select: string;
  /** The entry opens a cascade at the pointer, which a search cannot reach: it only explains. */
  cascade?: boolean;
}

export interface CommandEntry {
  /** The name on its button or menu entry, which is also its accessible name. */
  label: string;
  place: Place;
  group: string;
  /** The button of the menu that holds the command, when it is not on the ribbon itself. */
  menu?: string;
  /** The text of the menu entry, when it differs from the name searched. */
  item?: string;
  icon: IconName;
  /** Other words a user may type: names of the same command in other modelers, and what it does. */
  keywords?: string[];
  needs?: Need;
  /** The key that runs the command, as menus write it. */
  shortcut?: string;
  /** A geometric constraint, run as its key is: from the Geometric Constraints command. */
  constraint?: readonly ConstraintKind[];
  /** Set for a command found in an MB3 menu rather than on the ribbon. */
  context?: ContextInfo;
  /** Offered only while a SpaceMouse is connected. */
  spaceMouse?: boolean;
  /** Offered only in the desktop shell, which holds the conversation endpoint. */
  desktopLlm?: boolean;
}

export interface CommandContext {
  sketch: boolean;
  hasSolid: boolean;
  bodies: number;
  sheets: number;
  /** The displayed part holds a drawing. */
  drawing?: boolean;
  hasCurve: boolean;
  hasSketch: boolean;
  hasFeature: boolean;
  anyFeature: boolean;
  measurable: boolean;
  assemblies: boolean;
  /** The PMI application is on. */
  pmi?: boolean;
  /** The Sheet Metal application is on. */
  sheetMetal?: boolean;
  /** The Simulation application is on. */
  simulation?: boolean;
  components: boolean;
  /** A component of the displayed assembly is the work part. */
  workPart?: boolean;
  parts: number;
  sketchPicked: boolean;
  /** A step of the dialog in progress waits for a point. */
  pointStep?: boolean;
  /** False while no part is open. */
  part?: boolean;
  /** A sketch held open in another window: only the commands that change no model run. */
  consultation?: Consultation | null;
}

/** What File offers while no part is open. */
const WITHOUT_PART = new Set(["New", "Open", "Import STEP", "Import IGES", "Import STL", "Assembly Load Options", "Preferences"]);

const LACKS: Record<Need, [(context: CommandContext) => boolean, string]> = {
  solid: [(c) => !c.hasSolid, "Needs a solid body"],
  looks: [(c) => !c.hasSolid && !c.components, "Needs a solid body"],
  bodies2: [(c) => c.bodies < 2, "Needs two bodies"],
  body: [(c) => c.bodies === 0, "Needs a body"],
  measureBody: [(c) => c.bodies === 0 && !c.components, "Needs a body"],
  profile: [(c) => !c.hasSketch && !c.hasCurve, "Needs a sketch or a curve"],
  geometry: [(c) => !c.hasSketch && !c.hasCurve && !c.hasSolid, "Needs a curve, a sketch or a body"],
  feature: [(c) => !c.hasFeature, "Needs a feature to copy"],
  anyFeature: [(c) => !c.anyFeature, "The part has no feature yet"],
  sheet: [(c) => c.sheets === 0, "Needs a sheet body"],
  sheets2: [(c) => c.sheets < 2, "Needs two sheet bodies"],
  components: [(c) => !c.components, "Needs an assembly with components"],
  assemblyWork: [(c) => !c.components || c.workPart === true, "Needs an assembly with components that is its own work part"],
  workPart: [(c) => !c.workPart, "Needs a component of the assembly as the work part"],
  assemblies: [(c) => !c.assemblies, "Only with the Assemblies application: Application > Assemblies, or File > New, Assembly"],
  parts2: [(c) => c.parts < 2, "Needs two open parts"],
  measurable: [(c) => !c.measurable, "Needs geometry to measure"],
  sketchPick: [(c) => !c.sketchPicked, "Select sketch curves first"],
  drawing: [(c) => !c.drawing, "Only in a drawing: File > New, Drawing tab"],
};

/** Why a need is not met, or null when it is. */
export function lacking(need: Need | undefined, context: CommandContext): string | null {
  if (!need) return null;
  const [lacks, reason] = LACKS[need];
  return lacks(context) ? reason : null;
}

/** The tabs of Modeling that a drawing sheet does not show; Home is replaced by the Drafting Home tab, whose commands are not indexed here. */
export const MODELING_TABS: ReadonlySet<Place> = new Set<Place>(["home", "assemblies", "curve", "surface", "render", "pmi", "sheetMetal"]);

/** The 3D-only commands of the Tools and Analysis tabs, which a drawing sheet does not show. */
export const NOT_IN_DRAFTING: ReadonlySet<string> = new Set(["Measure Body", "Simple Interference", "Assembly Clearance", "Assign Materials", "Manage Materials", "WCS Dynamics", "WCS Orient", "WCS Origin", "Rotate WCS", "Set WCS to Absolute", "Display WCS", "Part Families", "Raster Image", "Record", "Stop Recording", "Edit"]);

/** Why a command cannot run now, or null when it can. */
export function unavailable(entry: CommandEntry, context: CommandContext): string | null {
  if (context.part === false && !(entry.place === "file" && WITHOUT_PART.has(entry.label))) return "Needs a part: create one with New or open one";
  const refused = refusedInConsultation(entry.label, context.consultation ?? null);
  if (refused) return refused;
  if (entry.place === "sketch") {
    if (!context.sketch) return "Only while a sketch is edited";
  } else if (entry.place === "scene") {
    if (!context.pointStep) return "Only while a dialog waits for a point";
  } else if (context.sketch && entry.place !== "border" && entry.group !== "View") {
    return "Finish the sketch first";
  }
  if (context.drawing && (MODELING_TABS.has(entry.place) || entry.place === "simulation" || entry.place === "simResults" || ((entry.place === "tools" || entry.place === "analysis") && NOT_IN_DRAFTING.has(entry.label)))) return "Not in Drafting: a drawing sheet has no features, curves or components";
  if ((entry.place === "pmi" || entry.label === "PMI Preferences") && !context.pmi) return "Only with the PMI application: Application > PMI";
  if ((entry.place === "simulation" || entry.place === "simResults") && !context.simulation) return "Only in the Simulation application: Application > Simulation";
  if ((entry.place === "sheetMetal" || entry.label === "Sheet Metal Preferences") && !context.sheetMetal) return "Only with the Sheet Metal application: Application > Sheet Metal";
  if (entry.place === "assemblies" && entry.needs !== "assemblies") {
    const reason = lacking("assemblies", context);
    if (reason) return reason;
  }
  return lacking(entry.needs, context);
}

const TAB_NAMES: Record<Place, string> = { file: "File", home: "Home", assemblies: "Assemblies", curve: "Curve", surface: "Surface", analysis: "Analysis", view: "View", render: "Render", tools: "Tools", application: "Application", pmi: "PMI", sheetMetal: "Sheet Metal", simulation: "Simulation Home", simResults: "Simulation Results", sketch: "Sketch", border: "Top Border Bar", context: "Context Menu", scene: "Selection Scene Bar" };

/** The path to a command, as Command Finder writes it. */
export function where(entry: CommandEntry): string {
  if (entry.context) return `${t(entry.context.where)} > ${t(entry.label)}`;
  const tab = entry.place === "border" || entry.place === "scene" ? t(TAB_NAMES[entry.place]) : entry.place === "sketch" ? t("Sketch ribbon") : t("{name} Tab", { name: t(TAB_NAMES[entry.place]) });
  return [tab, t("{name} Group", { name: t(entry.group) }), ...(entry.menu ? [entry.constraint ? t(entry.menu) : t("{name} Menu", { name: t(entry.menu) })] : []), t(entry.item ?? entry.label)].join(" > ");
}

export function tabName(place: Place): string {
  return TAB_NAMES[place];
}

type Options = Omit<CommandEntry, "label" | "place" | "group" | "icon">;
const at = (place: Place, group: string) => (label: string, icon: IconName, options: Options = {}): CommandEntry => ({ label, place, group, icon, ...options });

const file = at("file", "File");
const sketchGroup = at("home", "Direct Sketch");
const feature = at("home", "Feature");
const more = (label: string, icon: IconName, options: Options = {}) => feature(label, icon, { menu: "More", ...options });
const directModeling = at("home", "Direct Modeling");
const synchronous = (label: string, icon: IconName, options: Options = {}) => directModeling(label, icon, { ...options, keywords: [...(options.keywords ?? []), "synchronous modeling"] });
const assemblyAt = (group: string) => at("assemblies", group);
const curve = at("curve", "Curve");
const derived = at("curve", "Derived Curve");
const surface = at("surface", "Surface");
const base = at("surface", "Base");
const combine = at("surface", "Combine");
const surfaceOps = at("surface", "Surface Operations");
const editSurface = at("surface", "Edit Surface");
const analysis = (group: string) => at("analysis", group);
const view = (group: string) => at("view", group);
const tools = (group: string) => at("tools", group);
const sk = (group: string) => at("sketch", group);
const application = at("application", "Design");
const pmiDimension = at("pmi", "Dimension");
const sheetBase = at("sheetMetal", "Base");
const sheetModeling = at("sheetMetal", "Modeling");
const sheetBendGroup = at("sheetMetal", "Bend");
const sheetFlat = at("sheetMetal", "Flat Pattern");
const sheetCorner = at("sheetMetal", "Corner");
const pmiAnnotation = at("pmi", "Annotation");
const pmiDisplay = at("pmi", "Display");
const border = at("border", "Quick Access");
const scene = at("scene", "Snap Point");

const FEATURE_WHERE = "Part Navigator, or the graphics window > right-click a feature";
const BODY_WHERE = "Graphics window > right-click a body";
const COMPONENT_WHERE = "Assembly Navigator, or the graphics window > right-click a component";
const FEATURE_SELECT = "a feature in the Part Navigator";
const BODY_SELECT = "a body in the graphics window";
const COMPONENT_SELECT = "a component in the Assembly Navigator";

export const COMMANDS: CommandEntry[] = [
  file("New", "new", { keywords: ["new part", "create file", "new assembly", "new drawing", "template", "model", "sheet size"] }),
  application("Modeling", "block", { keywords: ["application", "model", "part", "3d"] }),
  application("Drafting", "drawing", { keywords: ["application", "drawing", "2d", "sheet"] }),
  application("Assemblies", "assembly", { keywords: ["application", "assembly", "product", "components"] }),
  application("Sheet Metal", "sheetMetal", { keywords: ["application", "sheet metal", "bent part", "brake press", "flat pattern"] }),
  sheetBase("Tab", "sheetTab", { keywords: ["sheet metal", "base tab", "secondary tab", "base flange", "plate", "web"], needs: "profile" }),
  sheetBase("Flange", "flange", { keywords: ["sheet metal", "edge flange", "bend", "bend relief", "neutral factor", "k-factor"], needs: "solid" }),
  sheetBase("Contour Flange", "contourFlange", { keywords: ["sheet metal", "profile flange", "open profile", "channel", "bracket", "bend", "bend relief", "neutral factor"], needs: "profile" }),
  sheetBendGroup("Jog", "jog", { keywords: ["sheet metal", "offset", "joggle", "step", "z bend", "bend line", "sketch line"], needs: "solid" }),
  sheetBendGroup("Bend", "bend", { keywords: ["sheet metal", "bend line", "sketch bend", "fold", "brake", "sketch line"], needs: "solid" }),
  sheetBendGroup("Unbend", "unbend", { keywords: ["sheet metal", "unfold", "flatten bend", "cutout across a bend", "hole across a bend", "working state"], needs: "solid" }),
  sheetBendGroup("Rebend", "rebend", { keywords: ["sheet metal", "refold", "bend again", "unbend", "cutout across a bend"], needs: "solid" }),
  sheetBendGroup("Hem Flange", "hemFlange", { keywords: ["sheet metal", "hem", "open hem", "fold back", "edge fold", "bend"], needs: "solid" }),
  sheetCorner("Closed Corner", "closedCorner", { keywords: ["sheet metal", "corner", "close corner", "corner relief", "circular cutout", "u cutout", "v cutout", "overlap"], needs: "solid" }),
  sheetCorner("Break Corner", "breakCorner", { keywords: ["sheet metal", "corner", "round corner", "chamfer corner", "corner blend"], needs: "solid" }),
  sheetFlat("Flat Solid", "flatSolid", { keywords: ["sheet metal", "unfold", "unbend", "flat body", "blank", "development"], needs: "solid" }),
  sheetFlat("Flat Pattern", "flatPattern", { keywords: ["sheet metal", "unfold", "blank", "development", "bend lines", "bend centerline", "bend label"], needs: "solid" }),
  sheetFlat("Export Flat Pattern", "export", { keywords: ["sheet metal", "dxf", "laser", "cutting", "blank", "flat pattern export"], needs: "solid" }),
  file("PMI Preferences", "preferences", { keywords: ["pmi", "annotation plane", "decimal places", "tolerance", "datum letter", "edge-on"] }),
  file("Sheet Metal Preferences", "preferences", { keywords: ["sheet metal", "material thickness", "bend radius", "relief depth", "relief width", "neutral factor", "k-factor", "part properties"] }),
  application("PMI", "dimension", { keywords: ["application", "pmi", "mbd", "model based definition", "3d annotation", "gd&t"] }),
  at("application", "Simulation")("Simulation", "simulation", { keywords: ["application", "fea", "fem", "finite element", "stress", "linear statics", "analysis", "cae"], needs: "solid" }),
  at("simulation", "Study")("New Study", "simulation", { keywords: ["simulation", "new fem", "new simulation", "solution", "linear statics", "thermal", "heat transfer", "thermal-structural", "thermal stress"] }),
  at("simulation", "Properties")("Assign Materials", "body", { keywords: ["simulation", "material", "young's modulus", "poisson"] }),
  at("simulation", "Loads and Conditions")("Contacts", "simGluing", { keywords: ["simulation", "assembly", "glue", "bonded", "connections", "tolerance"], needs: "components" }),
  at("simulation", "Loads and Conditions")("Contact Region", "simContact", { keywords: ["simulation", "assembly", "contact", "bonded", "frictionless", "separation"], needs: "components" }),
  at("simulation", "Mesh")("3D Tetrahedral Mesh", "simMesh", { keywords: ["simulation", "mesh", "tetra", "element size", "mesh control", "size on face", "size on edge"] }),
  ...(["Fixed", "Pinned", "Simply Supported", "Symmetric", "User Defined", "Enforced Displacement"] as const).map((label) => at("simulation", "Loads and Conditions")(label, label === "Fixed" ? "simFixed" : label === "Pinned" ? "simPinned" : label === "Simply Supported" ? "simSimplySupported" : label === "Symmetric" ? "simSymmetric" : label === "User Defined" ? "simUserDefined" : "simEnforced", { keywords: ["simulation", "constraint", "boundary condition", "support", "clamp", "symmetry"] })),
  ...(["Force", "Pressure", "Torque", "Bearing", "Gravity"] as const).map((label) => at("simulation", "Loads and Conditions")(label, label === "Force" ? "simForce" : label === "Pressure" ? "simPressure" : label === "Torque" ? "simTorque" : label === "Bearing" ? "simBearing" : "simGravity", { keywords: ["simulation", "load", "boundary condition", ...(label === "Bearing" ? ["pin", "bolt", "hole", "bore"] : [])] })),
  at("simulation", "Loads and Conditions")("Temperature", "simTemperature", { keywords: ["simulation", "thermal", "heat", "fixed temperature", "boundary condition"] }),
  at("simulation", "Loads and Conditions")("Convection", "simConvection", { keywords: ["simulation", "thermal", "heat", "film coefficient", "ambient", "boundary condition"] }),
  at("simulation", "Loads and Conditions")("Heat Flux", "simHeatFlux", { keywords: ["simulation", "thermal", "heat", "load"] }),
  at("simulation", "Loads and Conditions")("Heat Generation", "simHeatGeneration", { keywords: ["simulation", "thermal", "heat", "internal heat", "load"] }),
  at("simulation", "Loads and Conditions")("Temperature Load", "simTemperature", { keywords: ["simulation", "thermal stress", "thermal expansion", "thermal-structural", "load"] }),
  at("simulation", "Checks and Information")("Model Setup Check", "warning", { keywords: ["simulation", "check", "rigid body", "free motion", "missing material"] }),
  at("simulation", "Solution")("Solve", "simSolve", { keywords: ["simulation", "run", "analysis", "solver"] }),
  at("simulation", "Solution")("Create Report", "export", { keywords: ["simulation", "report", "html", "pdf", "print", "summary"] }),
  at("simResults", "Post View")("Results", "simContour", { keywords: ["simulation", "post", "contour", "von mises", "stress", "displacement", "legend", "banded", "smooth"] }),
  at("simResults", "Deformation")("Deformation", "simDeformed", { keywords: ["simulation", "deformed shape", "scale"] }),
  at("simResults", "Display")("Undeformed", "shadedEdges", { keywords: ["simulation", "undeformed model", "outline"] }),
  at("simResults", "Display")("Show Mesh", "simMesh", { keywords: ["simulation", "element edges"] }),
  at("simResults", "Display")("Max/Min", "point", { keywords: ["simulation", "maximum", "minimum", "annotation", "marker"] }),
  at("simResults", "Display")("Iso Lines", "simContour", { keywords: ["simulation", "isoline", "contour lines", "levels"] }),
  at("simResults", "Vectors")("Flux Vectors", "simHeatFlux", { keywords: ["simulation", "thermal", "heat flux", "arrows", "vectors", "density", "cones"] }),
  at("simResults", "Section")("Section", "section", { keywords: ["simulation", "cutting plane", "clip", "cut"] }),
  at("simResults", "Animation")("Animate", "play", { keywords: ["simulation", "animation", "deformation"] }),
  at("simResults", "Animation")("Update Contour Range", "contourRange", { keywords: ["simulation", "animation", "legend", "each frame", "stress build up"] }),
  at("simResults", "Export")("Export Animation", "exportAnimation", { keywords: ["simulation", "movie", "video", "webm", "mode shape"] }),
  at("simResults", "Tools")("Identify", "simProbe", { keywords: ["simulation", "identify results", "probe", "value at a point"] }),
  at("simResults", "Context")("Return to Model", "block", { keywords: ["simulation", "model", "leave results"] }),
  pmiDimension("Rapid", "dimension", { keywords: ["pmi", "dimension", "inferred", "3d dimension"], needs: "solid" }),
  pmiDimension("Linear", "linearDimension", { keywords: ["pmi", "dimension", "distance", "length", "horizontal", "vertical", "point to point"], needs: "solid" }),
  pmiDimension("Radial", "radialDimension", { keywords: ["pmi", "dimension", "radius", "diameter"], needs: "solid" }),
  pmiDimension("Angular", "angularDimension", { keywords: ["pmi", "dimension", "angle", "degrees"], needs: "solid" }),
  pmiDimension("Thickness", "thicknessDimension", { keywords: ["pmi", "dimension", "wall", "thickness"], needs: "solid" }),
  pmiDimension("Arc Length", "arcLengthDimension", { keywords: ["pmi", "dimension", "arc", "length along arc"], needs: "solid" }),
  pmiDimension("Ordinate", "ordinateDimension", { keywords: ["pmi", "dimension", "ordinate", "origin", "datum dimension"], needs: "solid" }),
  pmiDimension("Hole and Thread Callout", "holeCallout", { keywords: ["pmi", "hole", "thread", "callout", "tapped", "counterbore", "countersink"], needs: "solid" }),
  pmiAnnotation("Feature Control Frame", "featureControlFrame", { keywords: ["pmi", "gd&t", "fcf", "geometric tolerance", "position", "flatness", "datum reference"], needs: "solid" }),
  pmiAnnotation("Datum Target", "datumTarget", { keywords: ["pmi", "gd&t", "datum target", "target point", "target area"], needs: "solid" }),
  pmiAnnotation("Datum Feature Symbol", "datumFeature", { keywords: ["pmi", "gd&t", "datum", "datum letter", "feature of size"], needs: "solid" }),
  pmiAnnotation("Note", "note", { keywords: ["pmi", "text", "label", "leader", "general note", "parallel to screen"], needs: "solid" }),
  pmiAnnotation("Surface Finish Symbol", "surfaceFinish", { keywords: ["pmi", "roughness", "ra", "surface texture", "iso 1302", "lay", "machining"], needs: "solid" }),
  pmiDisplay("Edit Annotation Plane", "datumPlane", { keywords: ["pmi", "annotation plane", "orientation", "reading direction", "specify plane"], needs: "solid" }),
  file("Open", "open", { keywords: ["load", "file"] }),
  file("Save", "save", { keywords: ["write", "store"] }),
  file("Save As", "save", { keywords: ["copy", "rename file"] }),
  file("Save Work Part Only", "save", { menu: "More Save Commands", keywords: ["save component", "save part only", "write work part"] }),
  file("Save All", "save", { menu: "More Save Commands", keywords: ["save every part", "save session", "write all"] }),
  file("Save Parts", "save", { menu: "More Save Commands", item: "Save Parts…", keywords: ["save selected", "choose files to save", "modified parts", "save list"] }),
  file("Import STEP", "import", { keywords: ["step", "stp", "load"] }),
  file("Import IGES", "import", { keywords: ["iges", "igs", "load"] }),
  file("Import STL", "import", { keywords: ["stl", "mesh", "facet body", "triangles", "load"] }),
  file("Close", "cancel", { keywords: ["close part", "close file", "unload"] }),
  file("Close All", "cancel", { keywords: ["close all parts", "close every part", "unload"] }),
  file("Save and Close", "save", { menu: "More Close Commands", keywords: ["save then close", "write and close"] }),
  file("Save All and Close", "save", { menu: "More Close Commands", keywords: ["save every part and close", "write all and close"] }),
  file("Export STEP", "export", { menu: "Export", item: "STEP…", keywords: ["step", "stp"] }),
  file("Export STL", "export", { menu: "Export", item: "STL…", keywords: ["stl", "mesh", "3d print", "printing"] }),
  file("Export IGES", "export", { menu: "Export", item: "IGES…", keywords: ["iges", "igs"] }),
  file("Export 3MF", "export", { menu: "Export", item: "3MF…", keywords: ["3mf", "3d print", "printing", "slicer", "additive"] }),
  file("Export Assembly", "export", { menu: "Export", item: "Export Assembly…", keywords: ["pack", "self-contained folder", "copy assembly", "save as with dependents", "clone"], needs: "components" }),
  file("Export Image", "export", { menu: "Export", item: "Image…", keywords: ["png", "jpeg", "jpg", "picture", "screenshot", "capture", "graphics window", "snapshot"] }),
  file("Export PDF", "export", { menu: "Export", item: "PDF", keywords: ["pdf", "drawing", "sheet", "print", "plot"], needs: "drawing" }),
  file("Export DXF", "export", { menu: "Export", item: "AutoCAD DXF", keywords: ["dxf", "dwg", "autocad", "2d exchange", "drawing", "sheet"], needs: "drawing" }),
  file("Export SVG", "export", { menu: "Export", item: "SVG", keywords: ["svg", "vector", "drawing", "sheet"], needs: "drawing" }),
  file("Assembly Load Options", "preferences", { keywords: ["load options", "structure only", "lightweight", "fully load", "minimally load", "part versions", "search folders", "cancel load on failure"] }),
  file("Preferences", "preferences", { keywords: ["settings", "options", "theme", "dark", "spacemouse", "wheel", "show model view names", "view names"] }),

  sketchGroup("Sketch", "sketch", { keywords: ["2d", "profile", "draw", "create sketch"] }),
  feature("Extrude", "extrude", { keywords: ["pad", "boss extrude", "pocket", "cut", "extrusion", "protrusion"] }),
  feature("Hole", "hole", { keywords: ["drill", "counterbore", "countersink", "tapped", "hole wizard"] }),
  feature("Edge Blend", "edgeBlend", { keywords: ["fillet", "round", "radius"], needs: "solid" }),
  more("Face Blend", "faceBlend", { keywords: ["fillet between faces", "rolling ball", "round", "radius"], needs: "body" }),
  feature("Chamfer", "chamfer", { keywords: ["bevel"], needs: "solid" }),
  // After the feature, which a search for its name finds first.
  pmiDimension("Chamfer", "chamferDimension", { keywords: ["pmi", "dimension", "45 degrees"], needs: "solid" }),
  feature("Revolve", "revolve", { keywords: ["revolution", "lathe", "turn", "groove"], needs: "profile" }),
  feature("Datum Plane", "datumPlane", { keywords: ["plane", "reference plane", "work plane"] }),
  feature("Datum Axis", "datumAxis", { keywords: ["axis", "reference axis"] }),
  feature("DCS", "datumCsys", { keywords: ["datum coordinate system", "datum csys", "coordinate system", "csys", "frame"] }),
  feature("Point", "point", { keywords: ["datum point", "reference point"] }),
  feature("Pattern Feature", "patternFeature", { keywords: ["pattern", "array", "linear pattern", "circular pattern", "copy"], needs: "feature" }),
  feature("Mirror Feature", "mirrorFeature", { keywords: ["mirror", "symmetry", "copy"], needs: "feature" }),
  feature("Unite", "unite", { keywords: ["union", "add", "boolean", "combine", "join", "merge"], needs: "bodies2" }),
  feature("Subtract", "subtract", { keywords: ["cut", "difference", "boolean", "remove"], needs: "bodies2" }),
  feature("Intersect", "intersect", { keywords: ["common", "boolean", "intersection"], needs: "bodies2" }),
  feature("Shell", "shell", { keywords: ["hollow", "thickness", "wall"], needs: "solid" }),
  feature("Draft", "draft", { keywords: ["taper", "angle", "mold"], needs: "solid" }),
  feature("Trim Body", "trimBody", { keywords: ["cut", "split", "trim"], needs: "solid" }),
  feature("Split Body", "splitBody", { keywords: ["cut", "divide", "split"], needs: "solid" }),
  more("Delete Body", "deleteBody", { keywords: ["remove", "discard", "erase", "helper body"], needs: "body" }),
  feature("Block", "block", { keywords: ["box", "cube", "primitive", "rectangle"] }),
  feature("Cylinder", "cylinder", { keywords: ["primitive", "rod", "shaft"] }),
  feature("Cone", "cone", { keywords: ["primitive", "taper"] }),
  feature("Sphere", "sphere", { keywords: ["primitive", "ball"] }),
  more("Sweep along Guide", "sweep", { keywords: ["sweep", "path", "rail"], needs: "profile" }),
  more("Tube", "tube", { keywords: ["pipe", "wire", "cable", "sweep"], needs: "geometry" }),
  more("Boss", "boss", { keywords: ["cylinder", "pad", "protrusion"], needs: "solid" }),
  more("Pocket", "pocket", { keywords: ["cut", "cavity", "recess"], needs: "solid" }),
  more("Pad", "pad", { keywords: ["protrusion", "raise"], needs: "solid" }),
  more("Slot", "slot", { keywords: ["keyway", "groove", "cut"], needs: "solid" }),
  more("Groove", "groove", { keywords: ["ring", "neck", "undercut"], needs: "solid" }),
  more("Rib", "rib", { keywords: ["stiffener", "gusset", "web", "wall", "reinforcement"], needs: "solid" }),
  more("Thread", "thread", { keywords: ["screw", "tap", "cosmetic thread", "symbolic"], needs: "solid" }),
  more("Sew", "sew", { keywords: ["knit", "stitch", "join sheets"], needs: "sheets2" }),
  more("Mirror Geometry", "mirrorGeometry", { keywords: ["mirror body", "symmetry", "copy"], needs: "solid" }),
  more("Pattern Geometry", "patternGeometry", { keywords: ["pattern body", "array", "copy"], needs: "body" }),
  more("Thicken", "thicken", { keywords: ["thicken sheet", "offset", "solidify"], needs: "sheet" }),
  more("Offset Face", "offsetFace", { keywords: ["offset", "push", "grow"], needs: "solid" }),
  more("Scale Body", "scaleBody", { keywords: ["scale", "resize", "shrink"], needs: "solid" }),
  more("Move Object", "moveObject", { keywords: ["transform", "move body", "rotate", "copy", "reposition"], needs: "body" }),
  synchronous("Move Face", "moveFace", { keywords: ["push pull", "direct edit", "move"], needs: "solid" }),
  synchronous("Delete Face", "deleteFace", { keywords: ["remove face", "defeature", "heal"], needs: "solid" }),
  synchronous("Offset Region", "offsetRegion", { keywords: ["offset", "push pull"], needs: "solid" }),
  synchronous("Replace Face", "replaceFace", { keywords: ["replace", "match face"], needs: "solid" }),
  synchronous("Resize Blend", "resizeBlend", { keywords: ["fillet radius", "change fillet", "round"], needs: "solid" }),
  synchronous("Resize Hole", "resizeHole", { keywords: ["hole recognition", "counterbore", "countersink", "hole diameter", "hole depth"], needs: "solid" }),
  synchronous("Linear Dimension", "linearDimension", { keywords: ["drive distance", "dimension", "distance between faces"], needs: "solid" }),
  synchronous("Pattern Face", "patternFace", { keywords: ["array", "pattern"], needs: "solid" }),
  synchronous("Mirror Face", "mirrorFace", { keywords: ["mirror", "symmetry", "reflect"], needs: "solid" }),

  assemblyAt("Context Control")("Find Components", "search", { keywords: ["find component", "search", "select by name", "select by attribute", "advanced selection"], needs: "components" }),
  assemblyAt("Context Control")("Display Parent", "assembly", { keywords: ["parent", "up", "assembly"] }),
  assemblyAt("Component")("Add Component", "addComponent", { keywords: ["insert", "place", "part", "component"] }),
  assemblyAt("Component")("Insert Fastener", "addComponent", { keywords: ["bolt", "screw", "nut", "washer", "standard part", "reuse library", "fastener assembly"], needs: "components" }),
  assemblyAt("Component")("New Component", "part", { keywords: ["create new", "top-down", "new part", "component"] }),
  assemblyAt("Component")("New Parent", "assembly", { keywords: ["parent", "new assembly", "wrap"] }),
  assemblyAt("Component")("Pattern Component", "patternComponent", { keywords: ["array", "component array", "linear pattern", "circular pattern", "copies", "bolt pattern"], needs: "components" }),
  assemblyAt("Component")("Mirror Assembly", "mirrorAssembly", { keywords: ["mirror", "opposite hand", "symmetric", "reflect", "left right"], needs: "components" }),
  assemblyAt("Component")("Replace Component", "replaceComponent", { menu: "More", keywords: ["substitute", "swap", "replace part", "exchange component"], needs: "components" }),
  assemblyAt("Component")("Make Unique", "makeUnique", { menu: "More", keywords: ["unique", "copy part", "own copy", "diverge", "independent"], needs: "components" }),
  assemblyAt("Component")("Part Family Update", "replaceComponent", { menu: "More", keywords: ["family", "member", "update members", "criteria", "stale"], needs: "components" }),
  assemblyAt("Component")("Family Report", "information", { menu: "More", keywords: ["family", "member", "criteria", "report", "stale"], needs: "components" }),
  assemblyAt("Component")("Suppress Component", "suppress", { menu: "More", keywords: ["suppress", "exclude"], needs: "components" }),
  assemblyAt("Component")("Unsuppress Component", "show", { menu: "More", keywords: ["unsuppress", "include"], needs: "components" }),
  assemblyAt("Component")("Show Exact", "loadExact", { menu: "More", keywords: ["load state", "exact", "build", "fully load"], needs: "components" }),
  assemblyAt("Component")("Show Lightweight", "loadLightweight", { menu: "More", keywords: ["load state", "lightweight", "facets", "minimally load"], needs: "components" }),
  assemblyAt("Component Position")("Move Component", "moveComponent", { keywords: ["drag", "translate", "rotate", "position"], needs: "components" }),
  assemblyAt("Component Position")("SpaceMouse Move", "spaceMove", { keywords: ["3d mouse", "spacemouse", "space mouse", "3dconnexion", "drag", "translate", "rotate"], needs: "components", spaceMouse: true }),
  assemblyAt("Component Position")("Assembly Constraints", "constraints", { keywords: ["mate", "constraint", "touch align", "concentric", "fix", "joint"], needs: "components" }),
  assemblyAt("Component Position")("Show and Hide Constraints", "constraints", { keywords: ["hide constraints", "show constraints", "what holds", "constraint visibility"], needs: "components" }),
  assemblyAt("General")("Interpart Link Browser", "waveLink", { keywords: ["links", "wave", "interpart", "broken link", "out of date", "update links", "associativity"] }),
  assemblyAt("General")("Geometry Linker", "waveLink", { keywords: ["link", "linked body", "interpart copy", "geometry linker", "copy from component", "top-down"], needs: "components" }),
  assemblyAt("General")("Promote Body", "waveLink", { menu: "More", keywords: ["promotion", "promote", "assembly feature", "copy body to assembly", "assembly level"], needs: "assemblyWork" }),
  assemblyAt("General")("Assembly Cut", "subtract", { menu: "More", keywords: ["cut", "subtract", "assembly feature", "machined in assembly", "drill at assembly", "match drill"], needs: "assemblyWork" }),
  assemblyAt("Arrangements")("Display Sets", "body", { keywords: ["reference set", "reference sets", "display set", "simplified"] }),
  assemblyAt("Arrangements")("Arrangements", "assembly", { keywords: ["configuration", "position set"], needs: "components" }),
  assemblyAt("Exploded Views")("New Explosion", "assembly", { menu: "Exploded Views", keywords: ["explode", "exploded view", "explosion"], needs: "components" }),
  assemblyAt("Exploded Views")("Edit Explosion", "moveComponent", { menu: "Exploded Views", keywords: ["explode", "exploded view", "move in explosion"], needs: "components" }),
  assemblyAt("Exploded Views")("Auto-explode Components", "moveComponent", { menu: "Exploded Views", keywords: ["explode", "automatic explosion", "spread"], needs: "components" }),
  assemblyAt("Exploded Views")("Unexplode Component", "reset", { menu: "Exploded Views", keywords: ["collapse", "unexplode", "explosion"], needs: "components" }),
  assemblyAt("Exploded Views")("Delete Explosion", "delete", { menu: "Exploded Views", keywords: ["remove explosion", "exploded view"], needs: "components" }),

  curve("Point", "point", { keywords: ["point", "vertex"] }),
  curve("Line", "line", { keywords: ["segment", "straight"] }),
  curve("Arc/Circle", "arc", { keywords: ["arc", "circle"] }),
  curve("Helix", "helix", { keywords: ["spring", "spiral", "coil"] }),
  curve("Spline", "spline", { keywords: ["studio spline", "spline", "bspline", "freeform", "nurbs"] }),
  curve("Rectangle", "rectangle", { keywords: ["box", "rectangle curve"] }),
  curve("Polygon", "polygon", { keywords: ["hexagon", "regular polygon"] }),
  derived("Offset Curve", "offsetCurve", { keywords: ["offset", "parallel curve"], needs: "profile" }),
  derived("Project Curve", "projectCurve", { keywords: ["project", "wrap"], needs: "geometry" }),
  derived("Intersection Curve", "intersectionCurve", { keywords: ["intersect", "section"], needs: "solid" }),
  derived("Composite Curve", "compositeCurve", { keywords: ["copy curve", "extract", "join"], needs: "geometry" }),
  derived("Bridge Curve", "bridgeCurve", { keywords: ["bridge", "blend curve", "connect curves", "transition curve"], needs: "geometry" }),

  base("Offset Surface", "offsetSurface", { keywords: ["offset sheet", "parallel surface", "copy face"], needs: "body" }),
  base("Variable Offset", "variableOffset", { keywords: ["variable offset surface", "four point offset", "tapered offset"], needs: "body" }),
  base("Variable Offset Face", "variableOffsetFace", { keywords: ["panel", "offset regions", "bridge regions", "emboss face"], needs: "body" }),
  base("Thicken", "thicken", { keywords: ["thicken sheet", "solidify"], needs: "sheet" }),
  surface("Through Curves", "throughCurves", { keywords: ["loft", "skin", "blend surface"], needs: "geometry" }),
  surface("Through Curve Mesh", "throughCurveMesh", { keywords: ["curve network", "mesh surface", "boundary curves", "primary and cross curves"], needs: "geometry" }),
  surface("Ruled", "ruled", { keywords: ["ruled surface", "straight loft", "between two curves"], needs: "geometry" }),
  surface("Swept", "swept", { keywords: ["sweep sections", "guide surface", "loft along guide"], needs: "geometry" }),
  surface("Extrude", "extrude", { keywords: ["sheet", "surface extrude"] }),
  sheetModeling("Extrude", "extrude", { keywords: ["sheet metal", "cut", "pocket"], needs: "profile" }),
  sheetModeling("Hole", "hole", { keywords: ["sheet metal", "drill"], needs: "solid" }),
  surface("Bounded Plane", "boundedPlane", { keywords: ["fill", "planar surface", "cap"], needs: "geometry" }),
  surface("Revolve", "revolve", { keywords: ["revolved surface"], needs: "profile" }),
  surface("Fill Surface", "fillSurface", { keywords: ["n-sided surface", "fill hole", "cover loop", "boundary surface"], needs: "geometry" }),
  surface("N-Sided Surface", "nSidedSurface", { keywords: ["triangular surface", "fill hole", "n-sided patch", "centre point"], needs: "geometry" }),
  surface("Bridge", "bridgeSurface", { keywords: ["bridge surface", "blend between edges", "connect sheets"], needs: "geometry" }),
  surface("Law Extension", "lawExtension", { keywords: ["flange surface", "parting surface", "extend from curve", "draft surface", "length law", "angle law"], needs: "geometry" }),
  surface("Patch Openings", "patchOpenings", { keywords: ["fill holes", "close sheet", "cap openings"], needs: "sheet" }),
  surfaceOps("Extend Sheet", "extendSheet", { keywords: ["extend surface", "enlarge", "lengthen sheet"], needs: "sheet" }),
  editSurface("Global Shaping", "globalShaping", { keywords: ["by curve", "bend body", "deform", "warp", "bellows", "flex", "along curve", "compress", "stretch", "twist body"], needs: "body" }),
  combine("Sew", "sew", { keywords: ["knit", "stitch"], needs: "sheets2" }),
  combine("Patch", "patch", { keywords: ["replace region", "patch surface", "boss from sheet"], needs: "sheet" }),
  combine("Trim Sheet", "trimSheet", { keywords: ["trim surface", "cut sheet", "split surface"], needs: "sheet" }),
  combine("Trim and Extend", "trimAndExtend", { keywords: ["extend to face", "corner", "trim to", "until selected"], needs: "sheet" }),
  combine("Unsew", "unsew", { keywords: ["unknit", "separate faces", "split sheet"], needs: "body" }),
  combine("Untrim", "untrim", { keywords: ["untrim face", "full surface", "remove boundary"], needs: "body" }),

  analysis("Measure")("Measure", "measure", { keywords: ["distance", "angle", "radius", "length", "area", "dimension"], needs: "measurable" }),
  analysis("Measure")("Measure Body", "body", { keywords: ["volume", "mass", "weight", "centroid", "inertia", "mass properties", "center of mass", "body measurement", "measure bodies"], needs: "measureBody" }),
  analysis("Interference")("Simple Interference", "interference", { keywords: ["clash", "collision", "overlap"], needs: "components" }),
  analysis("Interference")("Assembly Clearance", "clearance", { keywords: ["clash", "gap", "collision"], needs: "components" }),
  analysis("Shape Analysis")("Curve Curvature", "curveCurvature", { keywords: ["curvature comb", "comb", "curve analysis", "radius of curvature", "fairness"], needs: "geometry" }),
  analysis("Shape Analysis")("Reflection", "reflection", { keywords: ["zebra", "zebra stripes", "reflection lines", "face analysis", "highlight lines", "continuity"], needs: "body" }),
  analysis("Shape Analysis")("Draft Analysis", "draftAnalysis", { keywords: ["draft", "die lock", "undercut", "mould", "parting line"], needs: "body" }),
  analysis("Shape Analysis")("Section Analysis", "sectionAnalysis", { keywords: ["section curvature", "comb", "section comb", "cross section"], needs: "body" }),
  analysis("Shape Analysis")("Face Curvature", "faceCurvature", { keywords: ["curvature shading", "gaussian", "mean curvature", "face analysis", "radius"], needs: "body" }),
  analysis("Relation")("Surface Continuity", "surfaceContinuity", { keywords: ["edge continuity", "continuity check", "g0", "g1", "g2", "tangency", "gap", "examine geometry"], needs: "body" }),
  analysis("Relation")("Deviation Gauge", "deviationGauge", { keywords: ["deviation", "distance map", "compare faces", "offset check", "tolerance"], needs: "body" }),
  analysis("Information")("Information", "information", { keywords: ["info", "properties", "what is"] }),

  view("Operation")("Fit", "fit", { keywords: ["zoom all", "zoom to fit", "frame"] }),
  view("Operation")("Restore", "restoreView", { keywords: ["previous view", "undo view"] }),
  view("Operation")("Set to WCS", "wcs", { keywords: ["view wcs"] }),
  view("Operation")("Perspective", "perspective", { keywords: ["parallel", "orthographic", "projection"] }),
  view("Operation")("Zoom", "zoomRectangle", { keywords: ["zoom window", "zoom box", "zoom area", "f6"] }),
  view("Operation")("Pan", "pan", { keywords: ["move view", "translate view"] }),
  view("Operation")("Zoom In", "zoomIn", { menu: "Zoom In/Out", keywords: ["magnify", "closer"] }),
  view("Operation")("Zoom Out", "zoomOut", { menu: "Zoom In/Out", keywords: ["shrink", "further"] }),
  view("View")("Named Views", "namedView", { keywords: ["saved views", "orient view", "custom view", "standard views"] }),
  view("View")("Save View As", "namedView", { menu: "Named Views", item: "Save View As…", keywords: ["named view", "custom view", "store view"] }),
  view("View")("Replace Saved View", "namedView", { menu: "Named Views", keywords: ["named view", "replace view", "update view", "overwrite view"] }),
  view("View")("Delete Saved View", "delete", { menu: "Named Views", keywords: ["named view", "remove view"] }),
  view("View")("Trimetric", "trimetric", { keywords: ["view", "iso"] }),
  view("View")("Isometric", "isometric", { keywords: ["view", "iso"] }),
  view("View")("Top", "top", { keywords: ["view", "plan"] }),
  view("View")("Front", "front", { keywords: ["view"] }),
  view("View")("Right", "right", { keywords: ["view", "side"] }),
  view("View")("Back", "back", { keywords: ["view"] }),
  view("View")("Bottom", "bottom", { keywords: ["view"] }),
  view("View")("Left", "left", { keywords: ["view", "side"] }),
  view("View")("Snap View", "orient", { keywords: ["normal to", "orthographic"] }),
  view("View")("Rotate", "rotate", { keywords: ["orbit", "spin"] }),
  view("View")("Orient View", "trimetric", { keywords: ["standard views", "named views", "view orientation"] }),
  view("Style")("Shaded with Edges", "shadedEdges", { keywords: ["render", "display mode"] }),
  view("Style")("Shaded", "shaded", { keywords: ["render", "display mode"] }),
  view("Style")("Wireframe with Dim Edges", "dimWireframe", { keywords: ["wireframe", "render"] }),
  view("Style")("Wireframe with Hidden Edges", "hiddenWireframe", { keywords: ["hidden lines", "wireframe"] }),
  view("Style")("Static Wireframe", "staticWireframe", { keywords: ["wireframe", "render"] }),
  view("Style")("Studio", "studio", { keywords: ["realistic", "render", "photo"] }),
  view("Style")("Background", "background", { keywords: ["colour", "color", "gradient"] }),
  view("Style")("DCS", "datum", { keywords: ["datum coordinate system", "show datums", "origin"] }),
  view("Style")("Face Analysis", "faceAnalysis", { keywords: ["draft analysis", "undercut", "mould", "mold"], needs: "solid" }),
  view("Visibility")("Hide", "suppress", { keywords: ["blank", "hide body"] }),
  view("Visibility")("Show All", "show", { keywords: ["unhide", "unblank"] }),
  view("Visibility")("Show and Hide", "show", { keywords: ["visibility by type"] }),
  view("Visibility")("Invert Shown and Hidden", "mirror", { keywords: ["swap visibility", "reverse blank"] }),
  view("Layer")("Layer Settings", "datumPlane", { keywords: ["layers", "work layer"] }),
  view("Layer")("Move to Layer", "moveFace", { keywords: ["layers"] }),
  view("Visualization")("Edit Object Display", "objectDisplay", { keywords: ["colour", "color", "translucency", "transparency", "appearance", "line font", "line style", "line width", "inherit"], needs: "solid" }),
  view("Visualization")("CSYS Display", "datumCsys", { keywords: ["datum size", "triad"] }),
  view("Visualization")("Emphasize Work Part", "show", { keywords: ["de-emphasis", "dim", "grey out", "gray out", "non-work parts", "work part shading"], needs: "components" }),
  view("Visualization")("Edit Section", "section", { keywords: ["section view", "cut view", "clipping plane", "ctrl h"], needs: "solid" }),
  view("Visualization")("Clip Section", "section", { keywords: ["section view", "cut view", "clipping"], needs: "solid" }),
  view("Window")("New Window", "newWindow", { keywords: ["second window", "same part", "duplicate window", "windows"] }),
  view("Window")("Window Layout", "tileVertical", { keywords: ["tabbed groups", "side by side", "tile", "split windows", "windows"] }),
  ...PRESETS.map(({ label }) => view("Window")(label, "tileVertical", { menu: "Window Layout", keywords: ["window layout", "tabbed groups", "tile", "side by side"] })),
  view("Window")("Reset Layout", "windowTabs", { keywords: ["one tabbed group", "tabs", "single window", "untile"] }),
  view("Window")("Assistant", "assistant", { desktopLlm: true, keywords: ["chat", "language model", "llm", "ai", "copilot", "conversation"] }),
  view("Window")("Switch Window", "switchWindow", { keywords: ["next part", "ctrl tab", "document windows", "tool windows"] }),
  ...(Object.keys(LAYOUTS) as LayoutName[]).map((name) => view("Window")(`New Layout ${name}`, "tileVertical", { menu: "Layout", item: LAYOUTS[name].label, keywords: ["layout", "split view", "views", LAYOUTS[name].label.split(": ")[1] ?? ""] })),
  view("Window")("Open Layout", "tileVertical", { menu: "Layout", keywords: ["layout", "saved layout", "load layout"] }),
  view("Window")("Save Layout", "save", { menu: "Layout", keywords: ["layout", "store layout"] }),
  view("Window")("Save Layout As", "save", { menu: "Layout", item: "Save Layout As…", keywords: ["layout", "name layout", "store layout"] }),
  view("Window")("Delete Layout", "delete", { menu: "Layout", keywords: ["layout", "remove layout"] }),
  view("Window")("Fit All Views", "fit", { menu: "Fit All Views", keywords: ["layout", "fit views"] }),
  view("Window")("Replace View", "namedView", { menu: "Fit All Views", item: "Replace View…", keywords: ["layout", "work view", "orient view", "change view", "saved view", "named view"] }),

  tools("Utilities")("Expressions", "expressions", { keywords: ["parameters", "variables", "equations", "formula", "design table", "interpart expression"] }),
  tools("Utilities")("Raster Image", "rasterImage", { keywords: ["image", "picture", "photo", "trace", "underlay", "sketch picture", "scanned drawing"] }),
  tools("Utilities")("Part Families", "expressions", { keywords: ["family table", "template", "members", "standard parts", "design table", "configurations"] }),
  tools("Materials")("Assign Materials", "body", { keywords: ["material", "density", "steel", "aluminium", "aluminum", "plastic", "mass", "edit material"], needs: "solid" }),
  at("render", "Display")("Ray Traced Studio", "rayTraced", { keywords: ["ray tracing", "path tracing", "photorealistic", "realistic", "render", "global illumination", "refraction"] }),
  at("render", "Display")("Ray Traced Studio Preferences", "preferences", { keywords: ["ray tracing", "render settings", "samples", "time limit", "bounces", "denoiser", "exposure", "render scale", "graphics card", "gpu"] }),
  at("render", "Display")("Denoiser", "rayTraced", { keywords: ["denoise", "noise", "ray tracing", "filter", "grain"] }),
  at("render", "Scene")("Scene Preferences", "background", { keywords: ["scenes", "scene palette", "environment", "intensity", "rotation", "background", "ground", "floor", "ground plane", "ground material", "mirror floor", "studio scene"] }),
  at("render", "Scene")("Lights", "studio", { keywords: ["light", "lighting", "spot light", "point light", "distant light", "area light", "advanced lights", "studio scene"] }),
  at("render", "Scene")("Ground Shadow", "shaded", { keywords: ["shadow", "floor", "ground plane", "studio scene", "realistic"] }),
  at("render", "Scene")("Environment Background", "background", { keywords: ["environment", "dome", "hdri", "image based lighting", "studio scene"] }),
  at("render", "Visual Material")("Visual Material", "studio", { keywords: ["appearance", "look", "finish", "colour", "color", "metal", "plastic", "glass", "rubber", "studio material", "render material", "texture"], needs: "looks" }),
  at("render", "Movie")("Turntable", "turntable", { keywords: ["video", "movie", "webm", "orbit", "spin", "rotate view", "animation", "render"] }),
  at("render", "Movie")("Record", "record", { keywords: ["video", "movie", "webm", "screen recording", "capture", "record movie"] }),
  at("render", "Movie")("Pause Recording", "pauseRecording", { keywords: ["video", "movie", "resume recording"] }),
  at("render", "Movie")("Stop Recording", "stopRecording", { keywords: ["video", "movie", "save movie"] }),
  at("render", "Movie")("Animation Movie", "animation", { keywords: ["video", "movie", "webm", "animation", "export animation", "mechanism", "render"] }),
  at("render", "Image")("High Resolution Image", "export", { keywords: ["image", "picture", "png", "render", "high resolution", "hi res", "print"] }),
  tools("Materials")("Manage Materials", "information", { keywords: ["material library", "new material", "custom material", "local material", "edit material"] }),
  tools("WCS")("WCS Dynamics", "wcs", { keywords: ["work coordinate system", "move wcs"] }),
  tools("WCS")("WCS Orient", "wcs", { keywords: ["work coordinate system"] }),
  tools("WCS")("WCS Origin", "point", { keywords: ["work coordinate system"] }),
  tools("WCS")("Rotate WCS", "rotate", { keywords: ["work coordinate system"] }),
  tools("WCS")("Set WCS to Absolute", "reset", { keywords: ["work coordinate system", "reset wcs"] }),
  tools("WCS")("Display WCS", "show", { keywords: ["work coordinate system", "show wcs"] }),
  tools("Animation")("Animation", "animation", { keywords: ["animate", "animate dimension", "motion", "mechanism", "movie", "video", "timeline", "expression", "play"] }),
  tools("Journal")("Record", "record", { keywords: ["macro", "journal", "script", "record macro", "automation"] }),
  tools("Journal")("Stop Recording", "stopRecording", { keywords: ["macro", "journal", "stop macro"] }),
  tools("Journal")("Edit", "rename", { keywords: ["macro", "journal", "script", "javascript", "play", "run macro", "editor", "api"] }),
  tools("Help")("Help", "help", { keywords: ["manual", "documentation", "f1"] }),
  tools("Help")("Shortcut Keys", "help", { keywords: ["shortcut", "shortcuts", "keyboard", "keys", "hotkey"] }),

  border("Undo", "undo", { keywords: ["back", "ctrl z"] }),
  border("Redo", "redo", { keywords: ["ctrl y"] }),
  border("Fit", "fit", { keywords: ["zoom all", "frame"] }),
  border("Repeat Command", "repeat", { keywords: ["recent", "again", "f4"] }),
  border("Advanced Selection", "select", { keywords: ["class selection", "find", "select by name", "select by colour", "select by color", "select by layer", "filter", "select all"] }),

  sk("Sketch")("Finish Sketch", "finish", { keywords: ["exit", "done", "close sketch"], shortcut: "Ctrl+Q" }),
  sk("Sketch")("Orient to Sketch", "orient", { keywords: ["normal to", "view sketch"], shortcut: "Shift+F8" }),
  sk("Sketch")("Exit Sketch", "cancel", { keywords: ["cancel", "discard"] }),
  sk("Curve")("Profile", "profile", { keywords: ["polyline", "chain"], shortcut: toolShortcut("profile") }),
  sk("Curve")("Rectangle", "rectangle", { keywords: ["box"], shortcut: toolShortcut("rectangle") }),
  sk("Curve")("Line", "line", { keywords: ["segment"], shortcut: toolShortcut("line") }),
  sk("Curve")("Arc", "arc", { keywords: ["curve"], shortcut: toolShortcut("arc") }),
  sk("Curve")("Circle", "circle", { keywords: ["round"], shortcut: toolShortcut("circle") }),
  sk("Curve")("Point", "point", { keywords: ["vertex"] }),
  sk("Curve")("Polygon", "polygon", { keywords: ["hexagon"], shortcut: toolShortcut("polygon") }),
  sk("Curve")("Ellipse", "ellipse", { keywords: ["oval", "elliptical arc", "conic"] }),
  sk("Curve")("Gear", "gear", { keywords: ["spur gear", "involute", "rack", "internal gear", "pinion"] }),
  sk("Curve")("Studio Spline", "spline", { keywords: ["spline", "b-spline", "free curve", "through points", "poles"], shortcut: toolShortcut("spline") }),
  sk("Edit Curve")("Fillet", "fillet", { keywords: ["round", "corner radius", "sketch fillet"], shortcut: toolShortcut("fillet") }),
  sk("Edit Curve")("Chamfer", "sketchChamfer", { keywords: ["bevel"] }),
  sk("Edit Curve")("Quick Trim", "trim", { keywords: ["trim", "cut", "power trim"], shortcut: toolShortcut("trim") }),
  sk("Edit Curve")("Quick Extend", "extend", { keywords: ["extend"], shortcut: toolShortcut("extend") }),
  sk("Edit Curve")("Make Corner", "corner", { keywords: ["corner trim"] }),
  sk("Edit Curve")("Offset Curve", "offset", { keywords: ["offset", "parallel"] }),
  sk("Edit Curve")("Mirror Curve", "mirror", { keywords: ["mirror", "symmetry"] }),
  sk("Edit Curve")("Pattern Curve", "pattern", { keywords: ["array", "pattern"] }),
  sk("Edit Curve")("Derived Lines", "offset", { keywords: ["offset line", "mid line", "midline", "bisector", "parallel line"] }),
  sk("Include")("Intersection Point", "point", { keywords: ["pierce point", "intersect", "edge through plane"] }),
  sk("Include")("Intersection Curve", "intersectionCurve", { keywords: ["section", "intersect", "cut face"] }),
  sk("Constraints")("Quick Dimension", "dimension", { keywords: ["rapid dimension", "dimension", "smart dimension", "size"], shortcut: toolShortcut("dimension") }),
  sk("Constraints")("Geometric Constraints", "constraints", { keywords: ["relation", "constraint", "horizontal", "vertical", "parallel", "tangent", "coincident"], shortcut: toolShortcut("constraint") }),
  ...Object.values(CONSTRAINT_KEYS).map((kinds) =>
    sk("Constraints")(CONSTRAINT_LABELS[kinds[0]!], kinds[0]!, { menu: "Geometric Constraints", constraint: kinds, shortcut: constraintShortcut(kinds[0]!), keywords: ["constraint", "relation", ...kinds.slice(1).map((kind) => CONSTRAINT_LABELS[kind].toLowerCase())] }),
  ),
  sk("Constraints")("Auto Constrain", "inferred", { keywords: ["automatic constraints", "find relations", "tolerance"] }),
  sk("Constraints")("Alternate Solution", "reverse", { keywords: ["flip", "other side", "alternate angle", "supplementary angle"] }),
  sk("Constraints")("Linear Dimension", "linearDimension", { keywords: ["distance", "length"] }),
  sk("Constraints")("Radial Dimension", "radialDimension", { keywords: ["radius", "diameter"] }),
  sk("Constraints")("Angular Dimension", "angularDimension", { keywords: ["angle"] }),
  sk("Solve")("Display Persistent Relations", "showConstraints", { keywords: ["display sketch constraints", "show constraints", "hide constraints", "symbols"] }),
  sk("Solve")("Relax Relations", "relaxRelations", { keywords: ["shake and break", "break relations", "drag apart"] }),
  sk("Solve")("Relax Dimensions", "relaxDimensions", { keywords: ["drag dimensions", "approximate"] }),
  sk("Solve")("Ignore Relation", "ignoreRelation", { keywords: ["found relations", "ignored"] }),
  sk("Solve")("Mechanism Mode", "mechanism", { keywords: ["persistent relations", "linkage", "kinematics"] }),
  sk("Constraints")("Animate Dimension", "animateDimension", { keywords: ["animation", "mechanism", "linkage", "steps"] }),
  sk("Solve")("Relation Finder Settings", "preferences", { keywords: ["inferred constraints and dimensions", "found relations", "collinear", "equal length", "equal radius", "symmetric"] }),
  sk("Solve")("Create Persistent Relations", "inferred", { keywords: ["create inferred constraints", "auto constraints", "automatic constraints", "store relations"] }),
  sk("Constraints")("Delete", "delete", { keywords: ["remove", "erase", "ctrl d"], needs: "sketchPick" }),
  sk("Snap Point")("Enable Snap Point", "snap", { keywords: ["snap", "snapping", "grid"] }),
  ...SNAP_TYPES.map((type) => sk("Snap Point")(SNAP_LABELS[type], "snap", { keywords: ["snap", "snap point"] })),
  scene("Enable Snap Point", "snap", { keywords: ["snap", "snapping", "point filter"] }),
  scene("Clear Snap Point", "snapClear", { keywords: ["snap", "clear snap", "reset snap"] }),
  ...POINT_SNAP_TYPES.map((type) => scene(POINT_SNAP_LABELS[type], POINT_SNAP_ICONS[type], { keywords: ["snap", "snap point", "point filter"] })),
  sk("Constraints")("Show/Remove Constraints", "relations",{ keywords: ["relations", "delete constraint"] }),
  sk("Constraints")("Convert To/From Reference", "reference", { keywords: ["construction", "reference"], needs: "sketchPick" }),

  ...contextCommands(),
];

/**
 * The commands that only the MB3 menus hold. The texts are those of the menus built in the
 * controller; the unit test reads their source and fails when one has no entry here.
 */
function contextCommands(): CommandEntry[] {
  const entry = (label: string, icon: IconName, group: string, context: ContextInfo, options: Options = {}): CommandEntry => ({ label, place: "context", group, icon, context, ...options });
  const feature = (label: string, icon: IconName, items: string[], options: Options = {}, cascade = false) =>
    entry(label, icon, "Feature", { surfaces: ["feature"], items, where: FEATURE_WHERE, select: FEATURE_SELECT, cascade }, { needs: "anyFeature", ...options });
  const body = (label: string, icon: IconName, items: string[], options: Options = {}) => entry(label, icon, "Body", { surfaces: ["body"], items, where: BODY_WHERE, select: BODY_SELECT }, { needs: "body", ...options });
  const component = (label: string, icon: IconName, items: string[], options: Options = {}) =>
    entry(label, icon, "Component", { surfaces: ["component"], items, where: COMPONENT_WHERE, select: COMPONENT_SELECT }, { needs: "components", ...options });
  return [
    feature("Edit Sketch", "sketch", ["Edit Sketch"], { keywords: ["modify sketch", "change sketch"] }),
    feature("Make Sketch Internal", "sketch", ["Make Sketch Internal", "Make Sketch External"], { keywords: ["internal sketch", "external sketch", "owned sketch", "hide sketch under feature"] }),
    feature("Edit Parameters", "editParameters", ["Edit Parameters"], { keywords: ["modify", "change", "redefine", "dimensions"] }),
    feature("Edit with Rollback", "editRollback", ["Edit with Rollback"], { keywords: ["roll back", "modify"] }),
    feature("Suppress", "suppressFeature", ["Suppress", "Unsuppress"], { keywords: ["unsuppress", "disable feature", "turn off"] }),
    feature("Break Link", "waveLink", ["Break Link"], { keywords: ["unlink", "dumb copy", "stop following", "linked body"] }),
    feature("Reorder Before", "reorder", ["Reorder Before…"], { keywords: ["move feature", "order", "timestamp"] }, true),
    feature("Reorder After", "reorder", ["Reorder After…"], { keywords: ["move feature", "order", "timestamp"] }, true),
    feature("Make Current Feature", "restoreView", ["Make Current Feature"], { keywords: ["rollback", "roll back", "current feature", "insert position"] }),
    feature("Select Whole Branch", "select", ["Select Whole Branch"], { keywords: ["children", "dependents", "branch"] }),
    feature("Hide", "suppress", ["Hide", "Show"], { keywords: ["show", "blank", "unblank"] }),
    feature("Move to Layer", "moveToLayer", ["Move to Layer"], { keywords: ["layers"] }),
    feature("Rename", "rename", ["Rename"], { keywords: ["name", "f2"] }),
    feature("Feature Group", "body", ["Feature Group"], { keywords: ["group features", "collect features"] }),
    feature("Delete", "delete", ["Delete"], { keywords: ["remove feature", "erase", "ctrl d"] }),
    feature("Information", "information", ["Information"], { keywords: ["info", "properties", "what is", "ctrl i"] }),
    body("Hide", "suppress", ["Hide"], { keywords: ["blank", "hide body", "ctrl b"] }),
    body("Edit Display", "objectDisplay", ["Edit Display"], { keywords: ["colour", "color", "translucency", "appearance", "ctrl j"] }),
    body("Copy", "makeUnique", ["Copy"], { keywords: ["copy body", "paste body", "clipboard", "ctrl c", "ctrl v", "dumb body", "another part"] }),
    body("Measure Body", "measure", ["Measure Body"], { keywords: ["volume", "mass", "mass properties"] }),
    body("Assign Materials", "body", ["Assign Materials"], { keywords: ["material", "density"] }),
    body("Visual Material", "studio", ["Visual Material"], { keywords: ["appearance", "look", "finish"] }),
    component("Make Work Part", "assembly", ["Make Work Part"], { keywords: ["work part", "active part", "edit in context"] }),
    component("Make Displayed Part", "assembly", ["Make Displayed Part"], { keywords: ["open component", "display part"] }),
    component("Replace Component", "replaceComponent", ["Replace Component…"], { keywords: ["substitute", "swap", "replace part"] }),
    component("Edit Criteria", "replaceComponent", ["Edit Criteria…"], { keywords: ["family", "member", "criteria", "largest", "smallest"] }),
    component("Edit Reusable Component", "replaceComponent", ["Edit Reusable Component…"], { keywords: ["fastener", "screw size", "change size", "change length", "standard part", "reuse library"] }),
    component("Deform Component", "expressions", ["Deform Component…"], { keywords: ["deform", "deformable", "flexible", "values of the component", "expressions of the component"] }),
    component("Make Unique", "makeUnique", ["Make Unique…"], { keywords: ["unique", "copy part", "own copy", "independent"] }),
    component("Pattern Component", "patternComponent", ["Pattern Component…"], { keywords: ["array", "copies", "pattern"] }),
    component("Edit Component Pattern", "patternComponent", ["Edit Component Pattern…"], { keywords: ["edit pattern", "pattern count", "array"] }),
    component("Move", "moveComponent", ["Move…"], { keywords: ["move component", "reposition"] }),
    component("Edit Explosion", "moveComponent", ["Edit Explosion…"], { keywords: ["explode", "exploded view"] }),
    component("Unexplode", "reset", ["Unexplode"], { keywords: ["collapse", "explosion"] }),
    component("Assembly Constraints", "constraints", ["Assembly Constraints…"], { keywords: ["mate", "fix", "touch align"] }),
    component("Show Degrees of Freedom", "constraints", ["Show Degrees of Freedom", "Hide Degrees of Freedom"], { keywords: ["dof", "freedom", "hide degrees of freedom", "constraint status"] }),
    component("Hide", "suppress", ["Hide", "Show"], { keywords: ["blank", "show", "ctrl b"] }),
    component("Replace Display Set", "assembly", ["Replace Display Set"], { keywords: ["reference set", "replace reference set", "model", "entire part"] }),
    component("Individually Positioned", "assembly", ["Individually Positioned"], { keywords: ["arrangement", "position per arrangement"] }),
    component("Used Arrangement", "assembly", ["Used Arrangement"], { keywords: ["arrangement", "subassembly arrangement"] }),
    component("Show Only", "suppress", ["Show Only"], { keywords: ["isolate", "hide others", "only this"] }),
    component("Show Exact", "loadExact", ["Show Exact"], { keywords: ["load state", "exact", "build"] }),
    component("Show Lightweight", "loadLightweight", ["Show Lightweight"], { keywords: ["load state", "lightweight", "facets"] }),
    component("Select Assembly", "assembly", ["Select Assembly"], { keywords: ["parent", "subassembly", "select parent"] }),
    component("Suppress", "suppress", ["Suppress", "Unsuppress"], { keywords: ["unsuppress", "disable component"] }),
    component("Rename", "rename", ["Rename"], { keywords: ["name"] }),
    component("Pack", "assembly", ["Pack", "Unpack"], { keywords: ["unpack", "group identical", "same part", "x 4"] }),
    component("Cut", "cut", ["Cut"], { keywords: ["cut component", "move to another assembly", "ctrl x"] }),
    component("Copy", "makeUnique", ["Copy"], { keywords: ["copy component", "duplicate", "clipboard", "ctrl c"] }),
    component("Paste", "addComponent", ["Paste"], { keywords: ["paste component", "duplicate", "clipboard", "ctrl v"] }),
    component("Delete", "delete", ["Delete"], { keywords: ["remove component"] }),
    component("Component Properties", "information", ["Properties"], { keywords: ["properties", "component name", "reference only", "colour", "color", "translucency", "weight", "mass", "suppression state"] }),
    entry("Set Rotation Reference", "rotate", "View", { surfaces: ["background"], items: ["Set Rotation Reference"], where: "Graphics window > right-click the background", select: "nothing" }, { keywords: ["rotate point", "rotation centre", "rotation center", "pivot", "orbit point", "ctrl f2"] }),
    entry("Clear Rotation Reference", "rotate", "View", { surfaces: ["background"], items: ["Clear Rotation Reference"], where: "Graphics window > right-click the background", select: "nothing" }, { keywords: ["rotate point", "rotation centre", "rotation center", "pivot", "orbit point"] }),
    entry("Make Work Part", "assembly", "Assembly", { surfaces: ["root"], items: ["Make Work Part"], where: "Assembly Navigator > right-click the assembly at the top", select: "the assembly at the top of the Assembly Navigator" }, { needs: "components", keywords: ["work part", "active part", "return to assembly"] }),
  ];
}

let iconsByLabel: Map<string, IconName> | null = null;

/** The icon of the command a menu entry names, so that an entry built without one shows it before its text. */
export function iconOfLabel(label: string): IconName | undefined {
  if (!iconsByLabel) {
    iconsByLabel = new Map();
    for (const entry of COMMANDS) for (const name of [entry.item, entry.label, ...(entry.context?.items ?? [])]) if (name && !iconsByLabel.has(name)) iconsByLabel.set(name, entry.icon);
  }
  return iconsByLabel.get(label) ?? iconsByLabel.get(label.replace(/…$/, ""));
}

// Accents dropped, so that "percage" finds "Perçage" and the reverse.
const normal = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const FRENCH: Readonly<Record<string, string>> = frLabels;

/** How well a command matches every word of a query; 0 when one word matches nothing. */
export function score(entry: CommandEntry, query: string): number {
  const words = normal(query).split(" ").filter(Boolean);
  if (words.length === 0) return 0;
  const label = normal(entry.label);
  const labelWords = label.split(" ");
  // The French name is searched whatever the language shown: a user may type in either.
  const french = FRENCH[entry.label];
  const keywords = [...(entry.keywords ?? []), ...(french ? [french] : [])].map(normal);
  const whole = normal(query);
  let total = 0;
  if (label === whole) total += 200;
  else if (label.startsWith(whole)) total += 120;
  if (keywords.includes(whole)) total += 90;
  for (const word of words) {
    let best = 0;
    if (labelWords.some((part) => part === word)) best = 60;
    else if (labelWords.some((part) => part.startsWith(word))) best = 45;
    else if (label.includes(word)) best = 25;
    if (keywords.some((keyword) => keyword.split(" ").includes(word))) best = Math.max(best, 40);
    else if (keywords.some((keyword) => keyword.startsWith(word) || keyword.split(" ").some((part) => part.startsWith(word)))) best = Math.max(best, 20);
    if (best === 0 && normal(entry.group).split(" ").some((part) => part.startsWith(word))) best = 5;
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

/** The commands that match a query, best first; those of the other environment (sketch or modeling) after the others. */
export function search(query: string, context?: Pick<CommandContext, "sketch">, entries: CommandEntry[] = COMMANDS, limit = 12): CommandEntry[] {
  const inSketch = context?.sketch ?? false;
  return entries
    .map((entry) => ({ entry, score: score(entry, query) * (entry.place === "border" || (entry.place === "sketch") === inSketch ? 1 : 0.3) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.entry.label.localeCompare(b.entry.label))
    .slice(0, limit)
    .map(({ entry }) => entry);
}

/** The context of availability, read from the state of the application. */
export function commandContext(state: Pick<AppState, "document" | "wire" | "assembly" | "assemblies" | "sketch" | "openParts"> & { doc?: number | null; pmiApplication?: boolean; sheetMetalApplication?: boolean; simulationApplication?: boolean; consultation?: Consultation | null }): CommandContext {
  const { document, wire, assembly, sketch } = state;
  const bodies = document?.bodies.length ?? 0;
  const hasSolid = Boolean(document?.hasSolid);
  const hasCurve = (wire?.curves.length ?? 0) > 0;
  return {
    sketch: sketch !== null,
    hasSolid,
    bodies,
    sheets: document?.bodies.filter((body) => (body as { kind?: string }).kind === "sheet").length ?? 0,
    hasCurve,
    hasSketch: Boolean(document?.features.some((feature) => feature.type === "sketch" && !feature.suppressed)),
    anyFeature: (document?.features.length ?? 0) > 0,
    hasFeature: Boolean(document?.features.some((feature) => ["extrude", "revolve", "hole", "block", "cylinder", "cone", "sphere", "pattern", "mirrorFeature"].includes(feature.type))),
    measurable: hasSolid || hasCurve || (wire?.points.length ?? 0) > 0 || assembly !== null,
    assemblies: state.assemblies,
    pmi: state.pmiApplication ?? false,
    sheetMetal: state.sheetMetalApplication ?? false,
    simulation: state.simulationApplication ?? false,
    components: assembly !== null,
    workPart: activeWorkPart(assembly as Parameters<typeof activeWorkPart>[0]) !== null,
    parts: state.openParts.length,
    sketchPicked: (sketch?.selection.length ?? 0) > 0,
    drawing: Boolean((document as { drawing?: unknown } | null)?.drawing),
    part: state.doc !== null,
    consultation: state.consultation ?? null,
  };
}
