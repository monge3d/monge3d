// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import type { ContactField, AnyField, BodyRange, CoupledField, DocumentState, Mesh, MeshState, MeshSurface, ResultField, ShapeField, SimulationConstraint, SimulationLoad, SimulationModes, SimulationStudy, ThermalField, Vec3 } from "../engine/types";
import { bandColour } from "./curvatureModel";
import type { Units } from "./units";

// The engine keeps a study in SI (lengths in mm); a part in millimetres shows N, MPa and N·mm, a
// part in inches lbf, psi and lbf·in, as its lengths. The quantities of heat stay in SI in both, only
// temperatures following the part: °C in millimetres, °F in inches.

export type Quantity = "length" | "force" | "pressure" | "torque" | "acceleration" | "coefficient" | "heatFlux" | "generation" | "heat";

const HEAT: Record<"coefficient" | "heatFlux" | "generation" | "heat", [string, number]> = { coefficient: ["W/(m²·K)", 1], heatFlux: ["W/m²", 1], generation: ["W/m³", 1], heat: ["W", 1] };

const SCALES: Record<Units, Record<Quantity, [string, number]>> = {
  mm: { length: ["mm", 1], force: ["N", 1], pressure: ["MPa", 1e6], torque: ["N·mm", 1e-3], acceleration: ["mm/s²", 1e-3], ...HEAT },
  in: { length: ["in", 25.4], force: ["lbf", 4.4482216152605], pressure: ["psi", 6894.757293168361], torque: ["lbf·in", 0.1129848290276167], acceleration: ["in/s²", 0.0254], ...HEAT },
};

export const temperatureLabel = (units: Units | undefined): string => ((units ?? "mm") === "in" ? "°F" : "°C");
/** A temperature in kelvin as the part shows it. */
export const temperatureShown = (kelvin: number, units: Units | undefined): number => ((units ?? "mm") === "in" ? ((kelvin - 273.15) * 9) / 5 + 32 : kelvin - 273.15);
export const temperatureStored = (shown: number, units: Units | undefined): number => ((units ?? "mm") === "in" ? ((shown - 32) * 5) / 9 + 273.15 : shown + 273.15);

export const quantityLabel = (quantity: Quantity, units: Units | undefined): string => SCALES[units ?? "mm"][quantity][0];
/** A value shown in the part's units as the engine keeps it (SI, lengths in mm). */
export const toStored = (quantity: Quantity, shown: number, units: Units | undefined): number => shown * SCALES[units ?? "mm"][quantity][1];
export const toShown = (quantity: Quantity, stored: number, units: Units | undefined): number => stored / SCALES[units ?? "mm"][quantity][1];

// Units a value may be typed in, as the factor to SI: "1 kN" in a force field. Exact by definition (lbf, psi from the pound and the inch; g standard).
const LBF = 4.4482216152605;
const TYPED_SI: Partial<Record<Quantity, Record<string, number>>> = {
  force: { N: 1, mN: 1e-3, kN: 1e3, MN: 1e6, lbf: LBF, kip: 1e3 * LBF },
  pressure: { Pa: 1, kPa: 1e3, MPa: 1e6, GPa: 1e9, bar: 1e5, mbar: 100, "N/mm²": 1e6, "N/mm2": 1e6, "N/m²": 1, "N/m2": 1, psi: LBF / 0.0254 ** 2, ksi: (1e3 * LBF) / 0.0254 ** 2 },
  torque: { "N·m": 1, "N.m": 1, "N*m": 1, Nm: 1, "N·mm": 1e-3, "N.mm": 1e-3, "N*mm": 1e-3, Nmm: 1e-3, "kN·m": 1e3, "kN.m": 1e3, kNm: 1e3, "lbf·in": LBF * 0.0254, "lbf.in": LBF * 0.0254, "lbf·ft": LBF * 0.3048, "lbf.ft": LBF * 0.3048 },
  acceleration: { "m/s²": 1, "m/s2": 1, "mm/s²": 1e-3, "mm/s2": 1e-3, "in/s²": 0.0254, "in/s2": 0.0254, g: 9.80665 },
};

/** The units a field of `quantity` takes typed after its value, each as the factor to the unit the field shows. */
export function typedUnits(quantity: Quantity, units: Units | undefined): Record<string, number> {
  const shown = SCALES[units ?? "mm"][quantity][1];
  return Object.fromEntries(Object.entries(TYPED_SI[quantity] ?? {}).map(([unit, si]) => [unit, si / shown]));
}

// Standard gravity, and the exact inch and pound of NIST SP 811 appendix B that the inch factors derive from.
export const STANDARD_GRAVITY = 9.80665;

export const FIELDS: [ResultField, string][] = [
  ["displacement", "Displacement - Nodal, Magnitude"],
  ["displacementX", "Displacement - Nodal, X"],
  ["displacementY", "Displacement - Nodal, Y"],
  ["displacementZ", "Displacement - Nodal, Z"],
  ["vonMises", "Stress - Nodal, Von Mises"],
  ["principal1", "Stress - Nodal, Max Principal"],
  ["principal2", "Stress - Nodal, Mid Principal"],
  ["principal3", "Stress - Nodal, Min Principal"],
];

export const THERMAL_FIELDS: [ThermalField, string][] = [
  ["temperature", "Temperature - Nodal"],
  ["heatFlux", "Heat Flux - Nodal, Magnitude"],
  ["heatFluxX", "Heat Flux - Nodal, X"],
  ["heatFluxY", "Heat Flux - Nodal, Y"],
  ["heatFluxZ", "Heat Flux - Nodal, Z"],
];

/** The fields of a thermal-structural study: those of statics, its temperatures and its thermal strain. */
export const COUPLED_FIELDS: [ResultField | CoupledField, string][] = [...FIELDS, ["temperature", "Temperature - Nodal"], ["thermalStrain", "Thermal Strain - Nodal"]];

export const CONTACT_FIELDS: [ContactField, string][] = [
  ["contactPressure", "Contact Pressure - Nodal"],
  ["contactStatus", "Contact Status - Nodal"],
];

export const isThermalField = (field: AnyField): field is ThermalField => field === "temperature" || field.startsWith("heatFlux");
const isStress = (field: AnyField): boolean => field === "vonMises" || field.startsWith("principal") || field === "contactPressure";
/** A result value of the engine (mm, Pa, K, W/m²) in the part's units. */
export function fieldShown(field: AnyField, value: number, units: Units | undefined): number {
  if (field === "temperature") return temperatureShown(value, units);
  if (isThermalField(field) || field === "thermalStrain" || field === "contactStatus") return value;
  return isStress(field) ? toShown("pressure", value, units) : toShown("length", value, units);
}
export function fieldUnit(field: AnyField, units: Units | undefined): string {
  if (field === "temperature") return temperatureLabel(units);
  if (field === "thermalStrain") return "mm/mm";
  if (field === "contactStatus") return "";
  if (isThermalField(field)) return quantityLabel("heatFlux", units);
  return quantityLabel(isStress(field) ? "pressure" : "length", units);
}
export const fieldTitle = (field: AnyField): string => [...COUPLED_FIELDS, ...THERMAL_FIELDS, ...CONTACT_FIELDS].find(([key]) => key === field)?.[1] ?? field;

/** A value written to `digits` significant digits, small and large ones in exponent form. */
export function formatDigits(value: number, digits: number): string {
  if (!Number.isFinite(value)) return "-";
  if (value === 0) return "0";
  const size = Math.abs(value);
  if (size < 1e-3 || size >= 1e6) return value.toExponential(digits - 1).replace(/\.?0+e/, "e");
  return String(Number(value.toPrecision(digits)));
}

export const formatValue = (value: number): string => formatDigits(value, 4);

/** The fewest significant digits, four to six, that write the legend steps apart; null for a field equal to six digits, its spread being solver noise. */
export function legendDigits(values: readonly number[]): number | null {
  for (let digits = 4; digits <= 6; ++digits) {
    const written = values.map((value) => formatDigits(value, digits));
    if (written.every((text, k) => k === 0 || text !== written[k - 1])) return digits;
  }
  return null;
}

/** The engine's body names in `text` written as `label` gives them, a part body being named by its feature number: the number of a piece and a count are left. */
export function withBodyLabels(text: string, names: readonly string[], label: (name: string) => string): string {
  const known = [...new Set(names)].filter((name) => name !== "").sort((a, b) => b.length - a.length);
  if (known.length === 0) return text;
  const escaped = known.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(?<![\\w:/."-])(?:${escaped.join("|")})(?![\\w:/"-]|\\.\\w| more)`, "g");
  return text.replace(pattern, (match: string, offset: number) => (/piece (?:\d+ of )?$/.test(text.slice(0, offset)) ? match : label(match)));
}

// --- the navigator --------------------------------------------------------------------------------

export type NodeKey = "material" | "mesh" | "gluing" | "contact" | "constraints" | "loads" | "solution" | "results";

export interface StudyNode {
  key: NodeKey;
  label: string;
  done: boolean;
  /** What is there, or what is missing, in words. */
  detail: string;
}

export interface StudyFacts {
  study: SimulationStudy;
  bodies: (BodyRange & { material?: { name?: string } })[];
  mesh: MeshState | null;
  /** Whether the study has results, and whether they are those of the model as it is. */
  results: { current: boolean } | null;
  /** The glued face pairs of a study of two solids or more, found by the engine when `automatic`; null for one solid. */
  gluing?: { regions: number; assembly?: boolean } | null;
}

/** The solid bodies a study takes: those it names, or every solid body. */
export function studyBodies<T extends BodyRange>(study: SimulationStudy, bodies: readonly T[]): T[] {
  const solids = bodies.filter((body) => body.kind !== "sheet" && !body.facet);
  return study.bodies.length === 0 ? solids : solids.filter((body) => study.bodies.includes(body.name));
}

/** The library material a body without one takes in a study, as the engine solves it. */
export const DEFAULT_MATERIAL = "Steel S235JR";
export const DEFAULT_MATERIAL_LABEL = `${DEFAULT_MATERIAL} (Default)`;

const materialNode = (bodies: BodyRange[], materials: string[]): StudyNode => ({ key: "material", label: "Material", done: bodies.length > 0, detail: bodies.length === 0 ? "No solid body" : materials.join(", ") });

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The nodes of a study in the order the guided flow goes through them, each done or missing. */
export function studyNodes(facts: StudyFacts, bodyLabel: (name: string) => string = (name) => name): StudyNode[] {
  const { study, mesh, results } = facts;
  const bodies = studyBodies(study, facts.bodies);
  const materials = [...new Set(bodies.map((body) => body.material?.name || DEFAULT_MATERIAL_LABEL))];
  const meshed = mesh !== null && mesh.meshed && mesh.failed.length === 0;
  const elements = mesh?.bodies.reduce((sum, body) => sum + (body.elements ?? 0), 0) ?? 0;
  const meshDetail = mesh === null || (!mesh.meshed && mesh.bodies.length === 0) ? "Not meshed: 3D Tetrahedral Mesh" : !mesh.meshed ? `${mesh.bodies.length} of ${mesh.studyBodies.length} bodies meshed` : mesh.failed.length > 0 ? `${mesh.failed.map((each) => bodyLabel(each.body)).join(", ")} could not be meshed` : !mesh.current ? "Out of date: mesh again" : `${plural(elements, "element")}`;
  const solved = results !== null && results.current;
  const nodes = flowNodes(facts, bodies, materials, meshed, meshDetail, solved);
  if (!facts.gluing) return nodes;
  // The bodies are the components': their materials are checked by the engine with the study.
  const shown = facts.gluing.assembly ? nodes.map((node) => (node.key === "material" ? { ...node, done: true, detail: "Components" } : node)) : [...nodes];
  shown.splice(2, 0, { key: "gluing", label: "Contacts", done: true, detail: plural(facts.gluing.regions, "contact region") });
  return shown;
}

function flowNodes(facts: StudyFacts, bodies: BodyRange[], materials: string[], meshed: boolean, meshDetail: string, solved: boolean): StudyNode[] {
  const { mesh, results } = facts;
  // A suppressed item counts for nothing: the engine leaves it out of the check and the solve.
  const study = { ...facts.study, constraints: facts.study.constraints.filter((item) => !item.suppressed), loads: facts.study.loads.filter((item) => !item.suppressed) };
  if (study.type === "modal") {
    const count = study.modes?.count ?? 6;
    return [
      materialNode(bodies, materials),
      { key: "mesh", label: "Mesh", done: meshed && mesh !== null && mesh.current, detail: meshDetail },
      // A modal study needs no constraint: a free part is solved free, its rigid modes first.
      { key: "constraints", label: "Constraints", done: true, detail: study.constraints.length === 0 ? "None: free, rigid modes first" : plural(study.constraints.length, "constraint") },
      { key: "solution", label: "Solution", done: solved, detail: results === null ? `Not solved: Solve for ${plural(count, "mode")}` : results.current ? "Solved" : "Solve again: the model changed" },
      { key: "results", label: "Results", done: solved, detail: results === null ? "No modes yet" : results.current ? "Up to date" : "Out of date: solve again" },
    ];
  }
  if (study.type === "thermal") {
    return [
      materialNode(bodies, materials),
      { key: "mesh", label: "Mesh", done: meshed && mesh !== null && mesh.current, detail: meshDetail },
      { key: "constraints", label: "Constraints", done: study.constraints.length > 0, detail: study.constraints.length === 0 ? "None: Temperature or Convection" : plural(study.constraints.length, "constraint") },
      // Without a load the faces left free are insulated: two temperatures make a solution.
      { key: "loads", label: "Loads", done: true, detail: study.loads.length === 0 ? "None" : plural(study.loads.length, "load") },
      { key: "solution", label: "Solution", done: solved, detail: results === null ? "Not solved: Solve" : results.current ? "Solved" : "Solve again: the model changed" },
      { key: "results", label: "Results", done: solved, detail: results === null ? "No results yet" : results.current ? "Up to date" : "Out of date: solve again" },
    ];
  }
  // In a thermal-structural study a temperature or a convection on a face loads the part through the conduction.
  const holding = study.constraints.filter((item) => !THERMAL_ITEMS.has(item.type)).length;
  const loading = study.loads.length + (study.type === "thermalStructural" ? study.constraints.length - holding : 0);
  return [
    materialNode(bodies, materials),
    { key: "mesh", label: "Mesh", done: meshed && mesh !== null && mesh.current, detail: meshDetail },
    { key: "constraints", label: "Constraints", done: holding > 0, detail: study.constraints.length === 0 ? "None: hold the part with a constraint" : plural(study.constraints.length, "constraint") },
    { key: "loads", label: "Loads", done: loading > 0, detail: study.loads.length === 0 ? (loading > 0 ? "None" : "None: add a load") : plural(study.loads.length, "load") },
    { key: "solution", label: "Solution", done: solved, detail: results === null ? "Not solved: Solve" : results.current ? "Solved" : "Solve again: the model changed" },
    { key: "results", label: "Results", done: solved, detail: results === null ? "No results yet" : results.current ? "Up to date" : "Out of date: solve again" },
  ];
}

/** The first node of the flow left to do, null when the study is solved. */
export const nextNode = (nodes: readonly StudyNode[]): StudyNode | null => nodes.find((node) => !node.done) ?? null;

/** The material of the lowest yield among a study's, null when none has one. */
export function lowestYield(materials: readonly { material: string; yieldStrength?: number }[]): { material: string; yieldStrength: number } | null {
  let lowest: { material: string; yieldStrength: number } | null = null;
  for (const { material, yieldStrength } of materials) if (yieldStrength !== undefined && (!lowest || yieldStrength < lowest.yieldStrength)) lowest = { material, yieldStrength };
  return lowest;
}

/** The automatic element size as the mesh dialog says it: the study's, and the range its bodies take when a thin one takes less. */
export function automaticSizeText(size: number | null, sizes: readonly number[]): string {
  if (size === null) return "Default";
  const shown = (value: number) => String(Number(value.toPrecision(3)));
  const low = Math.min(size, ...sizes);
  return low < size * 0.995 ? `Default (${shown(size)} mm, ${shown(low)} mm on thin bodies)` : `Default (${shown(size)} mm)`;
}

/** The next free name of a study: Study 1, Study 2. */
export function nextStudyName(studies: readonly { name: string }[]): string {
  for (let n = 1; ; ++n) if (!studies.some((study) => study.name.toLowerCase() === `study ${n}`)) return `Study ${n}`;
}

export const ITEM_LABELS: Record<SimulationConstraint["type"] | SimulationLoad["type"], string> = {
  fixed: "Fixed",
  pinned: "Pinned",
  simplySupported: "Simply Supported",
  symmetric: "Symmetric",
  userDefined: "User Defined",
  enforcedDisplacement: "Enforced Displacement",
  force: "Force",
  pressure: "Pressure",
  torque: "Torque",
  bearing: "Bearing",
  gravity: "Gravity",
  temperature: "Temperature",
  convection: "Convection",
  heatFlux: "Heat Flux",
  heatGeneration: "Heat Generation",
  bodyTemperature: "Temperature Load",
};

/** The items a study of each type takes; the others are refused by the engine. */
export const THERMAL_ITEMS = new Set<keyof typeof ITEM_LABELS>(["temperature", "convection", "heatFlux", "heatGeneration"]);

/** The next free name of a constraint or a load of a study: Fixed(1), Force(2). */
export function nextItemName(study: SimulationStudy, type: keyof typeof ITEM_LABELS): string {
  const taken = new Set([...study.constraints, ...study.loads].map((item) => item.name.toLowerCase()));
  for (let n = 1; ; ++n) {
    const name = `${ITEM_LABELS[type]}(${n})`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** The study with a constraint or a load put in place of the one of its name, or added. */
export function withItem(study: SimulationStudy, item: SimulationConstraint | SimulationLoad, kind: "constraint" | "load"): SimulationStudy {
  // An edit from its dialog leaves the item suppressed or not, as it was.
  const replace = <T extends { name: string; suppressed?: boolean }>(list: T[], made: T): T[] =>
    list.some((each) => each.name === made.name) ? list.map((each) => (each.name === made.name ? (each.suppressed && made.suppressed === undefined ? { ...made, suppressed: true } : made) : each)) : [...list, made];
  return kind === "constraint" ? { ...study, constraints: replace(study.constraints, item as SimulationConstraint) } : { ...study, loads: replace(study.loads, item as SimulationLoad) };
}

export function withoutItem(study: SimulationStudy, name: string): SimulationStudy {
  return { ...study, constraints: study.constraints.filter((each) => each.name !== name), loads: study.loads.filter((each) => each.name !== name) };
}

export const newStudy = (name: string, bodies: string[], modes?: SimulationModes, type?: SimulationStudy["type"]): SimulationStudy => ({
  name,
  type: type ?? (modes ? "modal" : "linearStatics"),
  bodies,
  mesh: { size: null, spanAngle: "coarse", growthRate: 1.85, controls: [] },
  constraints: [],
  loads: [],
  ...(modes ? { modes } : {}),
  ...(type === "thermalStructural" ? { referenceTemperature: REFERENCE_TEMPERATURE } : {}),
});

export const ANALYSIS_LABELS: Record<SimulationStudy["type"], string> = { linearStatics: "Linear Statics", modal: "Vibration Modes", thermal: "Thermal", thermalStructural: "Thermal-Structural" };

/** 20 °C, where a thermal-structural study's thermal strain is 0 unless it says otherwise. */
export const REFERENCE_TEMPERATURE = 293.15;

/** The fields of a mode shape: displacements only, scaled to 1 for the largest. */
export const SHAPE_FIELDS: [ShapeField, string][] = FIELDS.filter((entry): entry is [ShapeField, string] => !isStress(entry[0]));

/** A mode as the lists name it: "Mode 2, 835.4 Hz", a rigid one "Mode 1, rigid". */
export const modeLabel = (mode: { mode: number; frequency: number; rigid: boolean }): string => mode.rigid ? t("Mode {mode}, rigid", { mode: mode.mode }) : t("Mode {mode}, {frequency} Hz", { mode: mode.mode, frequency: formatValue(mode.frequency) });

/** A share as a percent to one decimal: 0.6131 is "61.3". */
export const percent = (share: number): string => (100 * share).toFixed(1);

/**
 * The share of the deformation drawn at a frame of an animation of `frames` frames each way: a result
 * from none to its scale and back, a mode shape from its negative through none to its positive.
 */
export function animationPhase(frame: number, frames: number, modal: boolean): number {
  if (modal) return Math.sin((Math.PI * frame) / frames);
  return frame <= frames ? frame / frames : (2 * frames - frame) / frames;
}

/** What an item holds, in words in the part's units: the navigator's second column. */
export function itemSummary(item: SimulationConstraint | SimulationLoad, units: Units | undefined): string {
  const faces = "faces" in item ? plural(item.faces.length, "face") : "";
  const show = (quantity: Quantity, value: number) => `${formatValue(toShown(quantity, value, units))} ${quantityLabel(quantity, units)}`;
  switch (item.type) {
    case "fixed":
    case "pinned":
    case "simplySupported":
    case "symmetric":
    case "userDefined":
      return faces;
    case "enforcedDisplacement":
      return item.mode === "components" ? faces : `${show("length", item.magnitude)}, ${faces}`;
    case "force":
      return item.mode === "components" ? `${show("force", Math.hypot(...item.components))}, ${faces}` : `${show("force", item.magnitude)}, ${faces}`;
    case "pressure":
      return `${show("pressure", item.pressure)}, ${faces}`;
    case "torque":
      return `${show("torque", item.torque)}, ${faces}`;
    case "bearing":
      return `${show("force", item.force)}, ${faces}`;
    case "gravity":
      return show("acceleration", Math.hypot(...item.acceleration));
    case "temperature":
      return `${formatValue(temperatureShown(item.temperature, units))} ${temperatureLabel(units)}, ${faces}`;
    case "convection":
      return `${show("coefficient", item.coefficient)}, ${formatValue(temperatureShown(item.ambient, units))} ${temperatureLabel(units)}, ${faces}`;
    case "heatFlux":
      return `${show("heatFlux", item.flux)}, ${faces}`;
    case "heatGeneration":
      return `${show("generation", item.power)}, ${item.bodies.length === 0 ? "all bodies" : `${item.bodies.length} ${item.bodies.length === 1 ? "body" : "bodies"}`}`;
    case "bodyTemperature":
      return `${formatValue(temperatureShown(item.temperature, units))} ${temperatureLabel(units)}, ${item.bodies.length === 0 ? "all bodies" : `${item.bodies.length} ${item.bodies.length === 1 ? "body" : "bodies"}`}`;
  }
}

// --- contours ---------------------------------------------------------------------------------------

export const BANDS = 10;

export interface ContourRange {
  min: number;
  max: number;
}

/** Where each value stands from 0 at `min` to 1 at `max`; a field of one value, as the legend writes it, stands at the middle. */
/** `factor` scales the values first: a frame of an animation colours the result scaled in the same pass. */
export function normalized(values: ArrayLike<number>, range: ContourRange, factor = 1): Float32Array {
  const span = legendDigits(legendValues(range)) === null ? 0 : range.max - range.min;
  const out = new Float32Array(values.length);
  for (let k = 0; k < values.length; ++k) out[k] = span > 0 ? Math.min(1, Math.max(0, (factor * values[k]! - range.min) / span)) : 0.5;
  return out;
}

/** A magnitude never goes negative: over a mode shape it follows |phase|. A state or an input temperature is not scaled. */
export function contourFactor(field: AnyField, phase: number): number {
  if (field === "contactStatus" || field === "temperature") return 1;
  if (field === "displacement" || field === "vonMises" || field === "heatFlux" || field === "contactPressure") return Math.abs(phase);
  return phase;
}

/** The values of a result scaled by `factor`, lowest first. */
export const scaledRange = (range: ContourRange, factor: number): ContourRange => ({ min: Math.min(factor * range.min, factor * range.max) + 0, max: Math.max(factor * range.min, factor * range.max) + 0 });

/** The legend while animating: the range over every frame of the cycle, or the frame's own when updated at each frame. */
export function animationRange(range: ContourRange, field: AnyField, modal: boolean, phase: number, eachFrame: boolean): ContourRange {
  if (eachFrame) return scaledRange(range, contourFactor(field, phase));
  const factors = [...new Set((modal ? [-1, 0, 1] : [0, 1]).map((each) => contourFactor(field, each)))];
  const ranges = factors.map((factor) => scaledRange(range, factor));
  return { min: Math.min(...ranges.map((each) => each.min)), max: Math.max(...ranges.map((each) => each.max)) };
}

/** The colours of the legend from the lowest band up: `bands` of them, or a ramp of 64 for a smooth contour. */
export const contourColours = (bands: number): Vec3[] => Array.from({ length: bands }, (_, band) => bandColour(band, bands));

/** The values written beside the legend, from `min` to `max`, one per band boundary. */
export function legendValues(range: ContourRange, bands = BANDS): number[] {
  return Array.from({ length: bands + 1 }, (_, k) => range.min + ((range.max - range.min) * k) / bands);
}

// --- deformation ------------------------------------------------------------------------------------

export type DeformationScale = { type: "percent"; value: number } | { type: "absolute"; value: number };

/** The size of the model for a scale in percent: the diagonal of the box of the positions. */
export function diagonal(positions: ArrayLike<number>): number {
  if (positions.length < 3) return 0;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < positions.length; k += 3) {
    for (let axis = 0; axis < 3; ++axis) {
      low[axis] = Math.min(low[axis]!, positions[k + axis]!);
      high[axis] = Math.max(high[axis]!, positions[k + axis]!);
    }
  }
  return Math.hypot(high[0]! - low[0]!, high[1]! - low[1]!, high[2]! - low[2]!);
}

/**
 * The factor the displacements are multiplied by: in percent, the largest displacement drawn as
 * that share of the model's diagonal; absolute, the factor itself.
 */
export function deformationFactor(scale: DeformationScale, displacements: ArrayLike<number>, size: number): number {
  if (scale.type === "absolute") return scale.value;
  let largest = 0;
  for (let k = 0; k < displacements.length; k += 3) largest = Math.max(largest, Math.hypot(displacements[k]!, displacements[k + 1]!, displacements[k + 2]!));
  return largest > 0 ? (scale.value / 100) * (size / largest) : 0;
}

export function deformed(positions: ArrayLike<number>, displacements: ArrayLike<number> | null, factor: number): Float32Array {
  const out = Float32Array.from(positions as ArrayLike<number>);
  if (!displacements || factor === 0) return out;
  for (let k = 0; k < out.length && k < displacements.length; ++k) out[k] = out[k]! + displacements[k]! * factor;
  return out;
}

/** The edges between triangles of different faces of the part: the outline of the model drawn over a deformed shape. */
export function faceBoundaries(surface: MeshSurface): Uint32Array {
  const faceOf = new Int32Array(surface.triangles.length / 3).fill(-1);
  surface.faces.forEach((face, index) => faceOf.fill(index, face.firstTriangle, face.firstTriangle + face.triangleCount));
  const seen = new Map<string, number>();
  const out: number[] = [];
  for (let t = 0; t < surface.triangles.length / 3; ++t) {
    for (let side = 0; side < 3; ++side) {
      const a = surface.triangles[3 * t + side]!;
      const b = surface.triangles[3 * t + ((side + 1) % 3)]!;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const other = seen.get(key);
      if (other === undefined) seen.set(key, t);
      else if (faceOf[other] !== faceOf[t]) out.push(a, b);
    }
  }
  return Uint32Array.from(out);
}

/** Line segments as pairs of points from pairs of vertex indices. */
export function segments(positions: ArrayLike<number>, pairs: ArrayLike<number>): Float32Array {
  const out = new Float32Array(pairs.length * 3);
  for (let k = 0; k < pairs.length; ++k) for (let axis = 0; axis < 3; ++axis) out[3 * k + axis] = positions[3 * pairs[k]! + axis]!;
  return out;
}

// --- the probe --------------------------------------------------------------------------------------

export interface ProbeHit {
  /** Where on the drawn surface. */
  point: Vec3;
  /** The vertex nearest to it, whose value is the one read. */
  vertex: number;
  distance: number;
  /** The triangle hit, by its rank. */
  triangle: number;
}

/**
 * The nearest triangle of the drawn surface a sight line meets (Moller-Trumbore), and the vertex of
 * that triangle closest to the point met: the value of a node, as the engine gives values at nodes.
 */
export function probe(positions: ArrayLike<number>, triangles: ArrayLike<number>, origin: Vec3, direction: Vec3): ProbeHit | null {
  let best: ProbeHit | null = null;
  const p = (index: number): Vec3 => [positions[3 * index]!, positions[3 * index + 1]!, positions[3 * index + 2]!];
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const [i, j, k] = [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!];
    const [a, b, c] = [p(i), p(j), p(k)];
    const e1 = sub(b, a);
    const e2 = sub(c, a);
    const h = cross(direction, e2);
    const det = dot(e1, h);
    if (Math.abs(det) < 1e-12) continue;
    const s = sub(origin, a);
    const u = dot(s, h) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1);
    const v = dot(direction, q) / det;
    if (v < 0 || u + v > 1) continue;
    const distance = dot(e2, q) / det;
    if (distance <= 0 || (best && distance >= best.distance)) continue;
    const w = 1 - u - v;
    const vertex = w >= u && w >= v ? i : u >= v ? j : k;
    best = { point: [origin[0] + direction[0] * distance, origin[1] + direction[1] * distance, origin[2] + direction[2] * distance], vertex, distance, triangle: t / 3 };
  }
  return best;
}

// --- glyphs -----------------------------------------------------------------------------------------

export interface FacePatch {
  centre: Vec3;
  normal: Vec3;
}

/**
 * Up to `count` places spread over the faces named, each the centre of a triangle of the display
 * mesh with its outward normal, the largest triangles first so that a glyph stands where the face is.
 */
export function facePatches(mesh: Mesh, faceIds: readonly number[], count = 9): FacePatch[] {
  const patches: (FacePatch & { area: number })[] = [];
  for (let r = 0; r + 2 < mesh.faceRanges.length; r += 3) {
    if (!faceIds.includes(mesh.faceRanges[r]!)) continue;
    const first = mesh.faceRanges[r + 1]!;
    const total = mesh.faceRanges[r + 2]!;
    for (let k = first; k + 2 < first + total; k += 3) {
      const at = (n: number): Vec3 => [mesh.positions[3 * mesh.indices[n]!]!, mesh.positions[3 * mesh.indices[n]! + 1]!, mesh.positions[3 * mesh.indices[n]! + 2]!];
      const [a, b, c] = [at(k), at(k + 1), at(k + 2)];
      const n: Vec3 = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
      const size = Math.hypot(...n);
      if (size === 0) continue;
      patches.push({ centre: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], normal: [n[0] / size, n[1] / size, n[2] / size], area: size / 2 });
    }
  }
  patches.sort((p, q) => q.area - p.area);
  // Spread: each next patch is the one farthest from those already taken.
  const taken: FacePatch[] = [];
  const pool = patches.slice(0, 400);
  while (taken.length < count && pool.length > 0) {
    let farthest = 0;
    let reach = -1;
    pool.forEach((candidate, index) => {
      const near = taken.length === 0 ? Infinity : Math.min(...taken.map((each) => Math.hypot(each.centre[0] - candidate.centre[0], each.centre[1] - candidate.centre[1], each.centre[2] - candidate.centre[2])));
      if (near > reach) [reach, farthest] = [near, index];
    });
    if (taken.length > 0 && reach < 1e-9) break;
    const [chosen] = pool.splice(farthest, 1);
    taken.push({ centre: chosen!.centre, normal: chosen!.normal });
  }
  return taken;
}

const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

function across(direction: Vec3): [Vec3, Vec3] {
  const helper: Vec3 = Math.abs(direction[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u: Vec3 = [direction[1] * helper[2] - direction[2] * helper[1], direction[2] * helper[0] - direction[0] * helper[2], direction[0] * helper[1] - direction[1] * helper[0]];
  const size = Math.hypot(...u);
  const uu: Vec3 = [u[0] / size, u[1] / size, u[2] / size];
  const v: Vec3 = [direction[1] * uu[2] - direction[2] * uu[1], direction[2] * uu[0] - direction[0] * uu[2], direction[0] * uu[1] - direction[1] * uu[0]];
  return [uu, v];
}

/** An arrow of `length` whose tip is at `tip`, pointing along `direction`, as line segments. */
export function arrow(tip: Vec3, direction: Vec3, length: number): number[] {
  const size = Math.hypot(...direction) || 1;
  const d: Vec3 = [direction[0] / size, direction[1] / size, direction[2] / size];
  const tail = add(tip, d, -length);
  const [u, v] = across(d);
  const head = length * 0.28;
  const base = add(tip, d, -head);
  const out = [...tail, ...tip];
  for (const side of [u, v]) for (const sign of [1, -1]) out.push(...tip, ...add(base, side, sign * head * 0.45));
  return out;
}

/** A small triangle standing on a face with hatches under it: a held face, as line segments. */
export function anchor(at: Vec3, normal: Vec3, size: number): number[] {
  const [u] = across(normal);
  const apex = at;
  const left = add(add(at, normal, size), u, -size * 0.6);
  const right = add(add(at, normal, size), u, size * 0.6);
  const out = [...apex, ...left, ...left, ...right, ...right, ...apex];
  for (let k = 0; k < 4; ++k) {
    const start = add(left, u, (k * 1.2 * size) / 3);
    out.push(...start, ...add(add(start, normal, size * 0.35), u, -size * 0.3));
  }
  return out;
}

/** Where a load points at a face patch: inward along the normal unless it has a direction of its own. */
export function loadDirection(item: SimulationLoad, normal: Vec3): Vec3 | null {
  switch (item.type) {
    case "force":
      if (item.mode === "direction") return item.direction;
      if (item.mode === "components") return Math.hypot(...item.components) > 0 ? item.components : null;
      return [-normal[0], -normal[1], -normal[2]];
    case "pressure":
      return [-normal[0], -normal[1], -normal[2]];
    case "bearing":
      return item.direction;
    case "heatFlux":
      return item.flux === 0 ? null : item.flux > 0 ? [-normal[0], -normal[1], -normal[2]] : normal;
    default:
      return null;
  }
}

/**
 * Vertices spread over the surface, at most one per cube of side `cell`: where heat flux arrows are
 * drawn, so that a fine mesh does not bury the part under them.
 */
export function spreadVertices(positions: ArrayLike<number>, cell: number): number[] {
  if (!(cell > 0)) return [];
  const taken = new Set<string>();
  const out: number[] = [];
  for (let k = 0; k < positions.length / 3; ++k) {
    const key = [0, 1, 2].map((axis) => Math.floor(positions[3 * k + axis]! / cell)).join(",");
    if (taken.has(key)) continue;
    taken.add(key);
    out.push(k);
  }
  return out;
}

/** The surface of `next`'s bodies added after those of `shown`, its indices moved past them. */
export function joinSurfaces(shown: MeshSurface | null, next: MeshSurface): MeshSurface {
  if (!shown) return next;
  const vertices = shown.positions.length / 3;
  const triangles = shown.triangles.length / 3;
  return {
    positions: shown.positions.concat(next.positions),
    triangles: shown.triangles.concat(next.triangles.map((vertex) => vertex + vertices)),
    edges: shown.edges.concat(next.edges.map((vertex) => vertex + vertices)),
    bodies: shown.bodies.concat(next.bodies.map((body) => ({ ...body, firstVertex: body.firstVertex + vertices, firstTriangle: body.firstTriangle + triangles }))),
    faces: shown.faces.concat(next.faces.map((face) => ({ ...face, firstTriangle: face.firstTriangle + triangles }))),
  };
}

export type BodyMeshState = "waiting" | "meshing" | "done" | "failed";

/** A meshing under way as the window shows it: each body's state, and the surface of those done in the order they came. */
export interface MeshProgressView {
  states: Record<string, BodyMeshState>;
  surface: MeshSurface | null;
}

export function meshProgressStart(bodies: readonly string[]): MeshProgressView {
  return { states: Object.fromEntries(bodies.map((body) => [body, "waiting" as const])), surface: null };
}

/**
 * The view after a report: the bodies done take their state and their surface, then the bodies named
 * under way that are still waiting are meshing. A body the study does not hold is left out.
 */
export function meshProgressStep(view: MeshProgressView, events: readonly { body: string; error: string | null; surface: MeshSurface | null }[], meshing?: readonly string[]): MeshProgressView {
  const states = { ...view.states };
  let surface = view.surface;
  for (const event of events) {
    if (!(event.body in states) || states[event.body] === "done" || states[event.body] === "failed") continue;
    states[event.body] = event.error ? "failed" : "done";
    if (event.surface) surface = joinSurfaces(surface, event.surface);
  }
  for (const body of meshing ?? []) if (states[body] === "waiting") states[body] = "meshing";
  return { states, surface };
}

/** Patches of a component's part placed in the assembly by its occurrence's column-major matrix. */
export function placedPatches(patches: readonly FacePatch[], matrix: readonly number[]): FacePatch[] {
  const turn = (v: Vec3, w: number): Vec3 => [0, 1, 2].map((r) => matrix[r]! * v[0] + matrix[4 + r]! * v[1] + matrix[8 + r]! * v[2] + w * matrix[12 + r]!) as Vec3;
  return patches.map((patch) => {
    const normal = turn(patch.normal, 0);
    const length = Math.hypot(...normal) || 1;
    return { centre: turn(patch.centre, 1), normal: [normal[0] / length, normal[1] / length, normal[2] / length] };
  });
}

const NOT_MESHED = " could not be meshed: ";

/** The Status line after a mesh with failures: a reason every failed body shares is said once, not once per body. */
export function meshFailureStatus(failed: readonly { body: string; message: string }[], name: (message: string) => string): string {
  const reasons = failed.map(({ body, message }) => (message.startsWith(body + NOT_MESHED) ? message.slice(body.length + NOT_MESHED.length) : null));
  const shared = reasons[0];
  if (failed.length > 1 && shared && reasons.every((reason) => reason === shared)) return `${failed.length} bodies not meshed: ${name(shared)}`;
  return failed.map((each) => name(each.message)).join("; ");
}

type DrawnState = Pick<DocumentState, "features" | "bodies" | "hasSolid" | "current">;

/** Whether `after` draws the same bodies as `before`: the same features, rolled to the same one, making the same bodies. */
export function bodiesKept(before: DrawnState, after: DrawnState): boolean {
  const bodies = (state: DrawnState): string => JSON.stringify(state.bodies.map((body) => [body.name, body.kind, body.facet, body.firstFace, body.faceCount, body.edgeCount, body.vertexCount]));
  return before.hasSolid === after.hasSolid && before.current === after.current && bodies(before) === bodies(after) && JSON.stringify(before.features) === JSON.stringify(after.features);
}

/** What the contact regions the engine finds for `study` are read from, besides the bodies' shapes: not its constraints, loads or mesh. */
export function connectionsKey(study: SimulationStudy): string {
  return JSON.stringify([study.name, study.type, study.bodies, study.connections, study.gluing, study.unglued, study.contacts]);
}
