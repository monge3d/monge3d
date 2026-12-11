// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { t } from "../i18n/i18n";
import type { AxisRef, ContactType, HeldComponents, SimulationConstraint, SimulationLoad, SimulationMeshSettings, SimulationModes, SimulationStudy, StudyComponentBody, Vec3 } from "../engine/types";
import { ANALYSIS_LABELS, automaticSizeText, quantityLabel, REFERENCE_TEMPERATURE, STANDARD_GRAVITY, temperatureLabel, temperatureShown, temperatureStored, toShown, toStored, typedUnits, type Quantity } from "../app/simulationModel";
import { check, choice, fixed, number, step, toggle, vector, type Block, type CommandDef, type CommandState, type Getter, type Loader, type Row } from "./model";

// The dialogs of the Simulation application: they change the active study instead of making a
// feature. Values typed in the part's units are kept in SI as the engine keeps them; lengths go
// through the dialog's own length fields, the other quantities through `toStored`.

export type SimulationEdit =
  /** `name`: the study edited, its type kept; without it a new study. */
  | { kind: "study"; name?: string; bodies: string[]; modes?: SimulationModes; analysis?: SimulationStudy["type"]; referenceTemperature?: number }
  | { kind: "mesh"; mesh: SimulationMeshSettings }
  | { kind: "gluing"; searchDistance: number }
  | { kind: "contact"; region: { id: string | null; type: ContactType; contact: string[]; target: string[] } }
  | { kind: "constraint"; item: SimulationConstraint }
  | { kind: "load"; item: SimulationLoad };

export const SIMULATION_KINDS = {
  study: "simStudy",
  mesh: "simMesh",
  gluing: "simGluing",
  contact: "simContact",
  fixed: "simFixed",
  pinned: "simPinned",
  simplySupported: "simSimplySupported",
  symmetric: "simSymmetric",
  userDefined: "simUserDefined",
  enforcedDisplacement: "simEnforcedDisplacement",
  force: "simForce",
  pressure: "simPressure",
  torque: "simTorque",
  bearing: "simBearing",
  gravity: "simGravity",
  temperature: "simTemperature",
  convection: "simConvection",
  heatFlux: "simHeatFlux",
  heatGeneration: "simHeatGeneration",
  bodyTemperature: "simBodyTemperature",
} as const;

const AXES: [string, string][] = [["xc", "XC"], ["yc", "YC"], ["zc", "ZC"], ["-xc", "-XC"], ["-yc", "-YC"], ["-zc", "-ZC"]];
const AXIS_VECTORS: Record<string, Vec3> = { xc: [1, 0, 0], yc: [0, 1, 0], zc: [0, 0, 1], "-xc": [-1, 0, 0], "-yc": [0, -1, 0], "-zc": [0, 0, -1] };

/** The axis nearest to a direction, as the Direction choice names it. */
export function axisOf(direction: Vec3): string {
  let best = "zc";
  let score = -Infinity;
  for (const [key, axis] of Object.entries(AXIS_VECTORS)) {
    const along = axis[0] * direction[0] + axis[1] * direction[1] + axis[2] * direction[2];
    if (along > score) [best, score] = [key, along];
  }
  return best;
}

const directionOf = (get: Getter, id: string): Vec3 => {
  const axis = AXIS_VECTORS[get.text(id)] ?? [0, 0, 1];
  return (get.on(`${id}.reverse`) ? axis.map((value) => -value || 0) : axis) as Vec3;
};

const directionRows = (): Row[] => [vector("direction"), toggle("direction.reverse")];

/** The direction of a Specify Vector row: the engine sets `direction` from `directionRef` as the study is saved. */
function vectorOf(get: Getter): { direction: Vec3; directionRef: AxisRef } {
  const ref = get.axis("direction") ?? get.refuse("Specify the vector");
  const datum = ref as { type?: string; name?: string; reverse?: boolean };
  const axis = datum.type === "datum" ? AXIS_VECTORS[`${(datum.name ?? "").toLowerCase()}c`] : undefined;
  const direction = Array.isArray(ref) ? (ref as unknown as Vec3) : axis && datum.reverse ? (axis.map((value) => -value || 0) as Vec3) : (axis ?? [0, 0, 1]);
  return { direction, directionRef: ref };
}

const faces = (cue: string): Block => ({ title: "Model Objects", rows: [step("faces", "Select Face", cue, ["face"], { multiple: true })] });
const facesOrBodies = (cue: string): Block => ({ title: "Model Objects", rows: [step("faces", "Select Object", cue, ["face", "body"], { multiple: true })] });

let components: readonly StudyComponentBody[] = [];

/** The bodies of the components the active study takes, for the faces picked on them. */
export function setComponentSources(list: readonly StudyComponentBody[]): void {
  components = list;
}

export const componentSources = (): readonly StudyComponentBody[] => components;

let defaultMeshSize: number | null = null;
let bodyMeshSizes: readonly number[] = [];

/** mm, the automatic element size of the active study, null when unknown, and each body's, below it for a thin one. */
export function setDefaultMeshSize(size: number | null, sizes: readonly number[] = []): void {
  defaultMeshSize = size;
  bodyMeshSizes = sizes;
}

/** An open mesh dialog on Automatic Element Size given the size the study was read with, or null when it needs no change: it may open before the read ends. */
export function meshDialogSized<C extends { kind: string }>(open: C | null, size: number | null): (C & CommandState) | null {
  if (size === null || !open || open.kind !== SIMULATION_KINDS.mesh || !("values" in open)) return null;
  const dialog = open as C & CommandState;
  const text = String(Number(size.toPrecision(3)));
  if (dialog.values.automatic !== "true" || dialog.values.size === text) return null;
  return { ...dialog, values: { ...dialog.values, size: text } };
}

const SPAN_ANGLES: [SimulationMeshSettings["spanAngle"], string][] = [
  ["coarse", "Coarse"],
  ["medium", "Medium"],
  ["fine", "Fine"],
];

/** A face picked on a component, `{ occurrence, ref }`, as the study names it, or undefined when no body of the study has it. */
export function componentFaceName(picked: unknown, sources: readonly StudyComponentBody[]): string | undefined {
  const at = picked as { occurrence?: unknown; ref?: { type?: unknown; name?: unknown; body?: unknown } } | null;
  if (!at || !Array.isArray(at.occurrence) || at.ref?.type !== "face" || typeof at.ref.name !== "string") return undefined;
  const path = at.occurrence as unknown[];
  const same = sources.filter((source) => source.occurrence.length === path.length && source.occurrence.every((id, k) => id === path[k]));
  // A part with one solid names no body, but its facet bodies still make the picked face carry one.
  const source = same.length === 1 ? same[0] : same.find((each) => each.body === at.ref?.body);
  return source && `${source.name}/${at.ref.name}`;
}

/** The component body and the face in its part that a face name of an assembly study, `<body>/<face>`, stands for. */
export function componentOfFaceName(name: string, sources: readonly StudyComponentBody[] = components): { source: StudyComponentBody; face: string } | undefined {
  // Body names hold slashes (`Plate/1`) and face names may too: the longest body name that heads the name wins.
  let best: StudyComponentBody | undefined;
  for (const source of sources) if (name.startsWith(`${source.name}/`) && source.name.length > (best?.name.length ?? -1)) best = source;
  return best && { source: best, face: name.slice(best.name.length + 1) };
}

const ITEM_KINDS: ReadonlySet<string> = new Set(Object.values(SIMULATION_KINDS).filter((kind) => kind !== SIMULATION_KINDS.study && kind !== SIMULATION_KINDS.gluing));

/** Whether the dialog `kind` reads geometry of components: a constraint, a load or a mesh control of a study of an assembly, whose bodies are all theirs. */
export function readsComponents(kind: string | undefined, sources: readonly StudyComponentBody[] = components): boolean {
  return kind !== undefined && sources.length > 0 && ITEM_KINDS.has(kind);
}

/** Whether a step that takes `accepts` in the dialog `kind` takes faces and edges of components, which a click on a component then gives. */
export function picksComponentGeometry(kind: string | undefined, accepts: readonly string[] | undefined, sources: readonly StudyComponentBody[] = components): boolean {
  // The engine names component edges after their faces, which the interface does not rebuild: the mesh takes component faces only.
  const taken = kind === SIMULATION_KINDS.mesh ? ["face"] : ["face", "edge"];
  return readsComponents(kind, sources) && (accepts ?? []).some((accept) => taken.includes(accept));
}

function faceNames(get: Getter, { id = "faces", bodiesToo = false } = {}): string[] {
  const picked = get.entities(id, true).names as unknown[];
  const names = picked.map((name) => (typeof name === "string" ? name : componentFaceName(name, components)));
  if (names.some((name) => name === undefined)) get.refuse("Select faces of the study's bodies");
  if (names.length === 0 && !(bodiesToo && get.bodies(id).length > 0)) get.refuse("Select the faces");
  return names as string[];
}

/** Faces and whole bodies of a step that takes both, the bodies left out when there are none. */
function heldObjects(get: Getter): { faces: string[]; bodies?: string[] } {
  const faces = faceNames(get, { bodiesToo: true });
  const bodies = get.bodies("faces");
  return bodies.length > 0 ? { faces, bodies } : { faces };
}

function loadHeld(load: Loader, params: Record<string, unknown>): void {
  load.entities("faces", "face", params.faces as string[]);
  for (const name of (params.bodies as string[] | undefined) ?? []) load.add("faces", { kind: "body", name });
}

/** A field of a quantity other than a length, its unit in its label: the engine's units are not the part's. */
function amount(id: string, label: string, quantity: Quantity, units: Parameters<typeof quantityLabel>[1], rule: "positive" | "any" = "any"): Row {
  return number(id, `${t(label)} (${quantityLabel(quantity, units)})`, "", rule, { name: label, typed: typedUnits(quantity, units) });
}

function readAmount(get: Getter, id: string, quantity: Quantity): number {
  const value = get.value(id);
  if (!Number.isFinite(value)) get.num(id);
  return toStored(quantity, value, get.context.units);
}

const shownText = (quantity: Quantity, stored: number, units: Parameters<typeof quantityLabel>[1]): string => String(Number(toShown(quantity, stored, units).toPrecision(12)));

const COMPONENT_CHOICES: [string, string][] = [["fixed", "Fixed"], ["free", "Free"], ["value", "Displacement"]];
const FREE_OR_VALUE: [string, string][] = [["free", "Free"], ["value", "Displacement"]];
const DOFS = ["X", "Y", "Z"] as const;

function componentRows(prefix: string, offered: [string, string][]): Row[] {
  return DOFS.flatMap((axis) => [choice(`${prefix}${axis}`, t("DOF{n} ({axis})", { n: DOFS.indexOf(axis) + 1, axis }), offered), number(`${prefix}${axis}Value`, t("{axis} Displacement", { axis }), "mm", "any")]);
}

function shownComponentRows(prefix: string, offered: [string, string][], values: Record<string, string>): Row[] {
  return componentRows(prefix, offered).filter((row) => !(row.row === "number" && values[row.id.replace(/Value$/, "")] !== "value"));
}

function readComponents(get: Getter, prefix: string): HeldComponents {
  return DOFS.map((axis) => {
    const how = get.text(`${prefix}${axis}`);
    return how === "fixed" ? 0 : how === "value" ? Number(get.num(`${prefix}${axis}Value`)) : null;
  }) as HeldComponents;
}

function loadComponents(load: Loader, prefix: string, held: HeldComponents): void {
  DOFS.forEach((axis, k) => {
    const value = held[k];
    load.set(`${prefix}${axis}`, value === null ? "free" : value === 0 ? "fixed" : "value");
    if (value !== null && value !== 0) load.num(`${prefix}${axis}Value`, value);
  });
}

const itemName = (get: Getter): string => get.text("item");

interface ItemDef {
  kind: string;
  title: string;
  icon: CommandDef["icon"];
  cue: string;
  defaults(units: Parameters<typeof quantityLabel>[1]): Record<string, string>;
  rows(values: Record<string, string>, units: Parameters<typeof quantityLabel>[1]): Block[];
  read(get: Getter): SimulationEdit;
  fill(params: Record<string, unknown>, load: Loader): void;
}

function itemCommand(def: ItemDef): CommandDef {
  return {
    kind: def.kind,
    title: def.title,
    icon: def.icon,
    type: [],
    transient: ["item"],
    ready: "Click OK or MB2 to put it in the study",
    defaults: (context) => ({ item: "", ...def.defaults(context.units) }),
    blocks: (state, context) => def.rows(state.values, context.units),
    params: (get) => ({ simulation: def.read(get) }),
    load(feature, load) {
      const params = feature.params as unknown as Record<string, unknown>;
      load.set("item", typeof params.name === "string" ? params.name : "");
      def.fill(params, load);
    },
  };
}

const simpleConstraint = (kind: string, type: "fixed" | "pinned" | "symmetric" | "simplySupported", title: string, icon: CommandDef["icon"], cue: string): CommandDef =>
  itemCommand({
    kind,
    title,
    icon,
    cue,
    defaults: () => ({}),
    rows: () => [type === "fixed" ? facesOrBodies(cue) : faces(cue)],
    read: (get) => ({ kind: "constraint", item: type === "fixed" ? { name: itemName(get), type, ...heldObjects(get) } : { name: itemName(get), type, faces: faceNames(get) } }),
    fill: (params, load) => loadHeld(load, params),
  });

const fixedConstraint = simpleConstraint(SIMULATION_KINDS.fixed, "fixed", "Fixed Constraint", "simFixed", "Select the faces held: their three displacements are zero");
const pinnedConstraint = simpleConstraint(SIMULATION_KINDS.pinned, "pinned", "Pinned Constraint", "simPinned", "Select cylindrical faces: held radially and along their axis, free to turn");
const simplySupported = simpleConstraint(SIMULATION_KINDS.simplySupported, "simplySupported", "Simply Supported Constraint", "simSimplySupported", "Select the faces resting on a support: held along their normal, free to slide");
const symmetricConstraint = simpleConstraint(SIMULATION_KINDS.symmetric, "symmetric", "Symmetric Constraint", "simSymmetric", "Select planar faces on a plane of symmetry");

const userDefined = itemCommand({
  kind: SIMULATION_KINDS.userDefined,
  title: "User Defined Constraint",
  icon: "simUserDefined",
  cue: "Select the faces, then hold each displacement or leave it free",
  defaults: () => ({ dofX: "fixed", dofY: "fixed", dofZ: "fixed", dofXValue: "0", dofYValue: "0", dofZValue: "0" }),
  rows: (values) => [facesOrBodies("Select the faces, then hold each displacement or leave it free"), { title: "Degrees of Freedom", rows: shownComponentRows("dof", COMPONENT_CHOICES, values) }],
  read(get) {
    const dofs = readComponents(get, "dof");
    if (dofs.every((value) => value === null)) get.refuse("Hold at least one displacement");
    return { kind: "constraint", item: { name: itemName(get), type: "userDefined", ...heldObjects(get), dofs } };
  },
  fill(params, load) {
    loadHeld(load, params);
    loadComponents(load, "dof", params.dofs as HeldComponents);
  },
});

const MODES: [string, string][] = [["direction", "Magnitude and Direction"], ["normal", "Normal"], ["components", "Components"]];

const enforcedDisplacement = itemCommand({
  kind: SIMULATION_KINDS.enforcedDisplacement,
  title: "Enforced Displacement Constraint",
  icon: "simEnforced",
  cue: "Select the faces moved by a known displacement",
  defaults: () => ({ mode: "direction", magnitude: "1", "direction.type": "zc", dofX: "free", dofY: "free", dofZ: "value", dofXValue: "0", dofYValue: "0", dofZValue: "1" }),
  rows: (values) => [
    facesOrBodies("Select the faces moved by a known displacement"),
    {
      title: "Displacement",
      rows: [
        choice("mode", "Type", MODES),
        ...(values.mode === "components" ? shownComponentRows("dof", FREE_OR_VALUE, values) : [number("magnitude", "Magnitude", "mm", "any"), ...(values.mode === "direction" ? directionRows() : [])]),
      ],
    },
  ],
  read(get) {
    const base = { name: itemName(get), type: "enforcedDisplacement" as const, ...heldObjects(get) };
    const mode = get.text("mode");
    if (mode === "components") {
      const components = readComponents(get, "dof");
      if (components.every((value) => value === null)) get.refuse("Give at least one displacement");
      return { kind: "constraint", item: { ...base, mode: "components", components } };
    }
    const magnitude = Number(get.num("magnitude"));
    return { kind: "constraint", item: mode === "normal" ? { ...base, mode: "normal", magnitude } : { ...base, mode: "direction", ...vectorOf(get), magnitude } };
  },
  fill(params, load) {
    loadHeld(load, params);
    load.set("mode", String(params.mode ?? "direction"));
    if (params.mode === "components") loadComponents(load, "dof", params.components as HeldComponents);
    else load.num("magnitude", params.magnitude as number);
    if (params.mode === "direction") load.axis("direction", (params.directionRef ?? params.direction) as AxisRef);
  },
});

const force = itemCommand({
  kind: SIMULATION_KINDS.force,
  title: "Force",
  icon: "simForce",
  cue: "Select the faces the force is spread over",
  defaults: () => ({ mode: "direction", magnitude: "1000", "direction.type": "-zc", fx: "0", fy: "0", fz: "-1000" }),
  rows: (values, units) => [
    faces("Select the faces the force is spread over"),
    {
      title: "Force",
      rows: [
        choice("mode", "Type", MODES),
        ...(values.mode === "components"
          ? [amount("fx", "X Component", "force", units), amount("fy", "Y Component", "force", units), amount("fz", "Z Component", "force", units)]
          : [amount("magnitude", "Force", "force", units), ...(values.mode === "direction" ? directionRows() : [])]),
      ],
    },
  ],
  read(get) {
    const base = { name: itemName(get), type: "force" as const, faces: faceNames(get) };
    const mode = get.text("mode");
    if (mode === "components") {
      const components = (["fx", "fy", "fz"] as const).map((id) => readAmount(get, id, "force")) as Vec3;
      if (components.every((value) => value === 0)) get.refuse("The force is zero: give a component");
      return { kind: "load", item: { ...base, mode: "components", components } };
    }
    const magnitude = readAmount(get, "magnitude", "force");
    if (magnitude === 0) get.refuse("The force is zero");
    return { kind: "load", item: mode === "normal" ? { ...base, mode: "normal", magnitude } : { ...base, mode: "direction", ...vectorOf(get), magnitude } };
  },
  fill(params, load) {
    const units = load.context.units;
    load.entities("faces", "face", params.faces as string[]);
    load.set("mode", String(params.mode ?? "direction"));
    if (params.mode === "components") (params.components as Vec3).forEach((value, k) => load.set(["fx", "fy", "fz"][k]!, shownText("force", value, units)));
    else load.set("magnitude", shownText("force", params.magnitude as number, units));
    if (params.mode === "direction") load.axis("direction", (params.directionRef ?? params.direction) as AxisRef);
  },
});

const pressure = itemCommand({
  kind: SIMULATION_KINDS.pressure,
  title: "Pressure",
  icon: "simPressure",
  cue: "Select the faces the pressure pushes on",
  defaults: () => ({ pressure: "1" }),
  rows: (_values, units) => [faces("Select the faces the pressure pushes on"), { title: "Magnitude", rows: [amount("pressure", "Pressure", "pressure", units)] }],
  read(get) {
    const value = readAmount(get, "pressure", "pressure");
    if (value === 0) get.refuse("The pressure is zero");
    return { kind: "load", item: { name: itemName(get), type: "pressure", faces: faceNames(get), pressure: value } };
  },
  fill(params, load) {
    load.entities("faces", "face", params.faces as string[]);
    load.set("pressure", shownText("pressure", params.pressure as number, load.context.units));
  },
});

const torque = itemCommand({
  kind: SIMULATION_KINDS.torque,
  title: "Torque",
  icon: "simTorque",
  cue: "Select coaxial cylindrical faces: the torque turns them about their axis, right hand",
  defaults: () => ({ torque: "10000" }),
  rows: (_values, units) => [faces("Select coaxial cylindrical faces: the torque turns them about their axis, right hand"), { title: "Magnitude", rows: [amount("torque", "Torque", "torque", units)] }],
  read(get) {
    const value = readAmount(get, "torque", "torque");
    if (value === 0) get.refuse("The torque is zero");
    return { kind: "load", item: { name: itemName(get), type: "torque", faces: faceNames(get), torque: value } };
  },
  fill(params, load) {
    load.entities("faces", "face", params.faces as string[]);
    load.set("torque", shownText("torque", params.torque as number, load.context.units));
  },
});

const bearing = itemCommand({
  kind: SIMULATION_KINDS.bearing,
  title: "Bearing",
  icon: "simBearing",
  cue: "Select coaxial cylindrical faces: the force presses the half it faces, as P cos(theta)",
  defaults: () => ({ force: "1000", "direction.type": "-zc" }),
  rows: (_values, units) => [
    faces("Select coaxial cylindrical faces: the force presses the half it faces, as P cos(theta)"),
    { title: "Force", rows: [amount("force", "Force", "force", units), ...directionRows(), fixed("Distribution", "Sinusoidal, over 180°")] },
  ],
  read(get) {
    const force = readAmount(get, "force", "force");
    if (!(force > 0)) get.refuse("The force is above zero: reverse the direction to push the other way");
    return { kind: "load", item: { name: itemName(get), type: "bearing", faces: faceNames(get), ...vectorOf(get), force } };
  },
  fill(params, load) {
    load.entities("faces", "face", params.faces as string[]);
    load.set("force", shownText("force", params.force as number, load.context.units));
    load.axis("direction", (params.directionRef ?? params.direction) as AxisRef);
  },
});

const GRAVITY_MODES: [string, string][] = [["direction", "Magnitude and Direction"], ["components", "Components"]];

const gravity = itemCommand({
  kind: SIMULATION_KINDS.gravity,
  title: "Gravity",
  icon: "simGravity",
  cue: "Every body of the study is pulled by its own weight",
  defaults: (units) => ({ mode: "direction", magnitude: shownText("acceleration", STANDARD_GRAVITY, units), direction: "-zc", ax: "0", ay: "0", az: shownText("acceleration", -STANDARD_GRAVITY, units) }),
  rows: (values, units) => [
    {
      title: "Acceleration",
      rows: [
        choice("mode", "Type", GRAVITY_MODES),
        ...(values.mode === "components"
          ? [amount("ax", "X Component", "acceleration", units), amount("ay", "Y Component", "acceleration", units), amount("az", "Z Component", "acceleration", units)]
          : [amount("magnitude", "Acceleration", "acceleration", units), choice("direction", "Direction", AXES), toggle("direction.reverse")]),
      ],
    },
  ],
  read(get) {
    let acceleration: Vec3;
    if (get.text("mode") === "components") acceleration = (["ax", "ay", "az"] as const).map((id) => readAmount(get, id, "acceleration")) as Vec3;
    else {
      const magnitude = readAmount(get, "magnitude", "acceleration");
      acceleration = directionOf(get, "direction").map((value) => value * magnitude || 0) as Vec3;
    }
    if (acceleration.every((value) => value === 0)) get.refuse("The acceleration is zero");
    return { kind: "load", item: { name: itemName(get), type: "gravity", acceleration } };
  },
  fill(params, load) {
    const units = load.context.units;
    const acceleration = params.acceleration as Vec3;
    load.set("mode", "direction");
    load.set("magnitude", shownText("acceleration", Math.hypot(...acceleration), units));
    load.set("direction", axisOf(acceleration));
  },
});

type UnitsOf = Parameters<typeof quantityLabel>[1];

const temperatureField = (id: string, label: string, units: UnitsOf): Row => number(id, `${t(label)} (${temperatureLabel(units)})`, "", "any", { name: label });

function readTemperature(get: Getter, id: string, label: string): number {
  const kelvin = temperatureStored(Number(get.num(id)), get.context.units);
  if (!(kelvin > 0)) get.refuse(`${label}: above absolute zero`);
  return kelvin;
}

const temperatureText = (kelvin: number, units: UnitsOf): string => String(Number(temperatureShown(kelvin, units).toPrecision(12)));

const temperature = itemCommand({
  kind: SIMULATION_KINDS.temperature,
  title: "Temperature",
  icon: "simTemperature",
  cue: "Select the faces held at a temperature",
  defaults: (units) => ({ temperature: temperatureText(373.15, units) }),
  rows: (_values, units) => [faces("Select the faces held at a temperature"), { title: "Magnitude", rows: [temperatureField("temperature", "Temperature", units)] }],
  read: (get) => ({ kind: "constraint", item: { name: itemName(get), type: "temperature", faces: faceNames(get), temperature: readTemperature(get, "temperature", "Temperature") } }),
  fill(params, load) {
    load.entities("faces", "face", params.faces as string[]);
    load.set("temperature", temperatureText(params.temperature as number, load.context.units));
  },
});

const convection = itemCommand({
  kind: SIMULATION_KINDS.convection,
  title: "Convection",
  icon: "simConvection",
  cue: "Select the faces exchanging heat with the ambient",
  defaults: (units) => ({ coefficient: "10", ambient: temperatureText(293.15, units) }),
  rows: (_values, units) => [
    faces("Select the faces exchanging heat with the ambient"),
    { title: "Properties", rows: [amount("coefficient", "Convection Coefficient", "coefficient", units, "positive"), temperatureField("ambient", "Ambient Temperature", units)] },
  ],
  read(get) {
    const coefficient = readAmount(get, "coefficient", "coefficient");
    if (!(coefficient > 0)) get.refuse("Convection Coefficient must be greater than 0");
    return { kind: "constraint", item: { name: itemName(get), type: "convection", faces: faceNames(get), coefficient, ambient: readTemperature(get, "ambient", "Ambient Temperature") } };
  },
  fill(params, load) {
    load.entities("faces", "face", params.faces as string[]);
    load.set("coefficient", shownText("coefficient", params.coefficient as number, load.context.units));
    load.set("ambient", temperatureText(params.ambient as number, load.context.units));
  },
});

const heatFlux = itemCommand({
  kind: SIMULATION_KINDS.heatFlux,
  title: "Heat Flux",
  icon: "simHeatFlux",
  cue: "Select the faces the heat flux enters through",
  defaults: () => ({ flux: "1000" }),
  rows: (_values, units) => [faces("Select the faces the heat flux enters through"), { title: "Magnitude", rows: [amount("flux", "Heat Flux", "heatFlux", units)] }],
  read(get) {
    const flux = readAmount(get, "flux", "heatFlux");
    if (flux === 0) get.refuse("The heat flux is zero");
    return { kind: "load", item: { name: itemName(get), type: "heatFlux", faces: faceNames(get), flux } };
  },
  fill(params, load) {
    load.entities("faces", "face", params.faces as string[]);
    load.set("flux", shownText("heatFlux", params.flux as number, load.context.units));
  },
});

const heatGeneration = itemCommand({
  kind: SIMULATION_KINDS.heatGeneration,
  title: "Heat Generation",
  icon: "simHeatGeneration",
  cue: "Select the bodies generating heat",
  defaults: () => ({ bodiesToUse: "all", power: "100000" }),
  rows: (values, units) => [
    { title: "Bodies", rows: [choice("bodiesToUse", "Bodies", [["all", "All Bodies of the Study"], ["select", "Select"]]), ...(values.bodiesToUse === "select" ? [step("bodies", "Select Body", "Select the bodies generating heat", ["body"], { multiple: true })] : [])] },
    { title: "Magnitude", rows: [amount("power", "Heat Generation", "generation", units)] },
  ],
  read(get) {
    const power = readAmount(get, "power", "generation");
    if (power === 0) get.refuse("The heat generation is zero");
    const bodies = get.text("bodiesToUse") === "select" ? get.bodies("bodies") : [];
    if (get.text("bodiesToUse") === "select" && bodies.length === 0) get.refuse("Select the bodies");
    return { kind: "load", item: { name: itemName(get), type: "heatGeneration", bodies, power } };
  },
  fill(params, load) {
    const bodies = params.bodies as string[];
    load.set("bodiesToUse", bodies.length === 0 ? "all" : "select");
    for (const name of bodies) load.add("bodies", { kind: "body", name });
    load.set("power", shownText("generation", params.power as number, load.context.units));
  },
});

const bodyTemperature = itemCommand({
  kind: SIMULATION_KINDS.bodyTemperature,
  title: "Temperature Load",
  icon: "simTemperature",
  cue: "Select the bodies at the temperature",
  defaults: (units) => ({ bodiesToUse: "all", temperature: temperatureText(373.15, units) }),
  rows: (values, units) => [
    { title: "Bodies", rows: [choice("bodiesToUse", "Bodies", [["all", "All Bodies of the Study"], ["select", "Select"]]), ...(values.bodiesToUse === "select" ? [step("bodies", "Select Body", "Select the bodies at the temperature", ["body"], { multiple: true })] : [])] },
    { title: "Magnitude", rows: [temperatureField("temperature", "Temperature", units)] },
  ],
  read(get) {
    const bodies = get.text("bodiesToUse") === "select" ? get.bodies("bodies") : [];
    if (get.text("bodiesToUse") === "select" && bodies.length === 0) get.refuse("Select the bodies");
    return { kind: "load", item: { name: itemName(get), type: "bodyTemperature", bodies, temperature: readTemperature(get, "temperature", "Temperature") } };
  },
  fill(params, load) {
    const bodies = params.bodies as string[];
    load.set("bodiesToUse", bodies.length === 0 ? "all" : "select");
    for (const name of bodies) load.add("bodies", { kind: "body", name });
    load.set("temperature", temperatureText(params.temperature as number, load.context.units));
  },
});

const study: CommandDef = {
  kind: SIMULATION_KINDS.study,
  title: "New Study",
  icon: "simulation",
  type: [],
  transient: ["study"],
  ready: (state) => (state.values.study ? "Click OK or MB2 to change the study" : "Click OK or MB2 to create the study"),
  defaults: (context) => ({ study: "", bodiesToUse: "all", analysis: "linearStatics", modeCount: "6", range: "", lowFrequency: "0", highFrequency: "1000", reference: temperatureText(REFERENCE_TEMPERATURE, context.units) }),
  blocks: (state, context) => [
    { title: "Bodies to Use", rows: [choice("bodiesToUse", "Bodies to Use", [["all", "All Visible"], ["select", "Select"]]), ...(state.values.bodiesToUse === "select" ? [step("bodies", "Select Body", "Select the solid bodies the study analyses", ["body"], { multiple: true })] : [])] },
    {
      title: "Analysis",
      // The type of a study is kept once it is made, as the type of a solution: its constraints and loads are of that type.
      rows: [
        state.values.study ? fixed("Analysis Type", ANALYSIS_LABELS[state.values.analysis as SimulationStudy["type"]] ?? "") : choice("analysis", "Analysis Type", [["linearStatics", "Linear Statics"], ["modal", "Vibration Modes"], ["thermal", "Thermal"], ["thermalStructural", "Thermal-Structural"]]),
        fixed("Elements", "Parabolic tetrahedra, 10 nodes"),
      ],
    },
    ...(state.values.analysis === "thermalStructural" ? [{ title: "Temperature", rows: [temperatureField("reference", "Reference Temperature", context.units)] }] : []),
    ...(state.values.analysis === "modal"
      ? [
          {
            title: "Eigenvalue Method",
            rows: [
              fixed("Method", "Lanczos"),
              number("modeCount", "Number of Desired Modes", "", "count", { name: "Number of Desired Modes" }),
              check("range", "Frequency Range"),
              ...(state.values.range === "true" ? [number("lowFrequency", "Lower Frequency (Hz)", "", "nonNegative", { name: "Lower Frequency" }), number("highFrequency", "Upper Frequency (Hz)", "", "positive", { name: "Upper Frequency" })] : []),
            ],
          },
        ]
      : []),
  ],
  params(get) {
    let modes: SimulationModes | undefined;
    if (get.text("analysis") === "modal") {
      const count = Number(get.num("modeCount"));
      if (count > 200) get.refuse("Number of Desired Modes: 200 at most");
      modes = { count, low: null, high: null };
      if (get.on("range")) {
        modes.low = Number(get.num("lowFrequency"));
        modes.high = Number(get.num("highFrequency"));
        if (!(modes.high > modes.low)) get.refuse("The upper frequency must be above the lower one");
      }
    }
    const analysis = get.text("analysis") as SimulationStudy["type"];
    const name = get.text("study");
    const extra = {
      ...(name ? { name } : {}),
      ...(modes ? { modes } : {}),
      ...(analysis === "thermal" || analysis === "thermalStructural" ? { analysis } : {}),
      ...(analysis === "thermalStructural" ? { referenceTemperature: readTemperature(get, "reference", "Reference Temperature") } : {}),
    };
    if (get.text("bodiesToUse") !== "select") return { simulation: { kind: "study", bodies: [], ...extra } };
    const bodies = get.bodies("bodies");
    if (bodies.length === 0) return { missing: "Select the bodies" };
    return { simulation: { kind: "study", bodies, ...extra } };
  },
  load(feature, load) {
    const study = feature.params as unknown as SimulationStudy;
    load.set("study", study.name);
    load.set("analysis", study.type);
    load.set("bodiesToUse", study.bodies.length === 0 ? "all" : "select");
    for (const name of study.bodies) load.add("bodies", { kind: "body", name });
    if (study.modes) {
      load.set("modeCount", String(study.modes.count));
      load.set("range", study.modes.low !== null && study.modes.high !== null ? "true" : "");
      if (study.modes.low !== null) load.set("lowFrequency", String(study.modes.low));
      if (study.modes.high !== null) load.set("highFrequency", String(study.modes.high));
    }
    if (study.referenceTemperature !== undefined) load.set("reference", temperatureText(study.referenceTemperature, load.context.units));
  },
};

const mesh: CommandDef = {
  kind: SIMULATION_KINDS.mesh,
  title: "3D Tetrahedral Mesh",
  icon: "simMesh",
  type: [],
  ready: "Click OK or MB2 to mesh the bodies of the study",
  defaults: () => ({ automatic: "true", size: defaultMeshSize === null ? "5" : String(Number(defaultMeshSize.toPrecision(3))), spanAngle: "coarse", growthRate: "1.85", faceSize: "1", edgeSize: "1" }),
  blocks: (state) => [
    { title: "Element Properties", rows: [fixed("Type", "Parabolic tetrahedra, 10 nodes")] },
    {
      title: "Mesh Parameters",
      rows: [
        check("automatic", "Automatic Element Size"),
        ...(state.values.automatic === "true" ? [fixed("Element Size", automaticSizeText(defaultMeshSize, bodyMeshSizes))] : [number("size", "Element Size", "mm")]),
        choice("spanAngle", "Span Angle Center", SPAN_ANGLES),
        number("growthRate", "Growth Rate", ""),
      ],
    },
    {
      title: "Mesh Control",
      collapsed: !(state.picks.controlFaces?.length || state.picks.controlEdges?.length),
      rows: [
        step("controlFaces", "Select Face", "Optionally select faces meshed finer; OK or MB2 meshes the bodies", ["face"], { multiple: true, optional: true }),
        number("faceSize", "Size on Face", "mm"),
        ...(components.length > 0 ? [] : [step("controlEdges", "Select Edge", "Optionally select edges meshed finer; OK or MB2 meshes the bodies", ["edge"], { multiple: true, optional: true }), number("edgeSize", "Size on Edge", "mm")]),
      ],
    },
  ],
  params(get) {
    const growthRate = Number(get.num("growthRate"));
    if (!(growthRate > 1 && growthRate <= 2)) get.refuse("Growth Rate: above 1, at most 2");
    const spanAngle = SPAN_ANGLES.find(([value]) => value === get.text("spanAngle"))?.[0] ?? "coarse";
    const controls: SimulationMeshSettings["controls"] = [];
    const named = (id: string) => get.entities(id).names.filter((name): name is string => typeof name === "string");
    const onFaces = get.picks("controlFaces").length > 0 ? faceNames(get, { id: "controlFaces" }) : [];
    const onEdges = components.length === 0 && get.picks("controlEdges").length > 0 ? named("controlEdges") : [];
    if (onFaces.length > 0) controls.push({ type: "faceSize", refs: onFaces, size: Number(get.num("faceSize")) });
    if (onEdges.length > 0) controls.push({ type: "edgeSize", refs: onEdges, size: Number(get.num("edgeSize")) });
    return { simulation: { kind: "mesh", mesh: { size: get.on("automatic") ? null : Number(get.num("size")), spanAngle, growthRate, controls } } };
  },
  load(feature, load) {
    const settings = feature.params as unknown as SimulationMeshSettings;
    load.set("automatic", settings.size === null);
    if (settings.size !== null) load.num("size", settings.size);
    load.set("spanAngle", settings.spanAngle);
    load.num("growthRate", settings.growthRate);
    const faceControl = settings.controls.find((control) => control.type === "faceSize");
    const edgeControl = settings.controls.find((control) => control.type === "edgeSize");
    if (faceControl) {
      load.entities("controlFaces", "face", faceControl.refs);
      load.num("faceSize", faceControl.size);
    }
    if (edgeControl) {
      load.entities("controlEdges", "edge", edgeControl.refs);
      load.num("edgeSize", edgeControl.size);
    }
  },
};

const gluing: CommandDef = {
  kind: SIMULATION_KINDS.gluing,
  title: "Contacts",
  icon: "simGluing",
  type: [],
  ready: "Click OK or MB2 to find the contacts",
  defaults: () => ({ searchDistance: "0.01" }),
  blocks: () => [{ title: "Automatic Detection", rows: [number("searchDistance", "Tolerance Value", "mm")] }],
  params(get) {
    const searchDistance = Number(get.num("searchDistance"));
    if (!(searchDistance > 0)) get.refuse("Tolerance Value: above 0");
    return { simulation: { kind: "gluing", searchDistance } };
  },
  load(feature, load) {
    load.num("searchDistance", (feature.params as { searchDistance: number }).searchDistance);
  },
};

let frictionless = true;

/** Whether the active study solves frictionless contact: linear statics only. */
export function setFrictionlessOffered(on: boolean): void {
  frictionless = on;
}

/** The types a contact region can take in the active study. */
export const contactTypes = (): [ContactType, string][] => (frictionless ? [["bonded", "Bonded"], ["frictionless", "Frictionless"]] : [["bonded", "Bonded"]]);

const contact: CommandDef = {
  kind: SIMULATION_KINDS.contact,
  title: "Contact Region",
  icon: "simContact",
  type: [],
  transient: ["item", "automatic"],
  ready: "Click OK or MB2 to put it in the study",
  defaults: () => ({ item: "", automatic: "false", type: "bonded" }),
  blocks: (state) => [
    ...(state.values.automatic === "true"
      ? []
      : [
          { title: "Contact", rows: [step("contact", "Select Face", "Select the contact faces", ["face"], { multiple: true })] },
          { title: "Target", rows: [step("target", "Select Face", "Select the target faces", ["face"], { multiple: true })] },
        ]),
    { title: "Definition", rows: [frictionless ? choice("type", "Type", contactTypes()) : fixed("Type", "Bonded")] },
  ],
  params(get) {
    const automatic = get.text("automatic") === "true";
    const type: ContactType = frictionless && get.text("type") === "frictionless" ? "frictionless" : "bonded";
    const contact = automatic ? [] : faceNames(get, { id: "contact" });
    const target = automatic ? [] : faceNames(get, { id: "target" });
    return { simulation: { kind: "contact", region: { id: get.text("item") || null, type, contact, target } } };
  },
  load(feature, load) {
    const params = feature.params as unknown as ContactRegionLoad;
    load.set("item", params.id);
    load.set("automatic", params.automatic ? "true" : "false");
    load.set("type", params.type);
    if (!params.automatic) {
      load.entities("contact", "face", params.contact);
      load.entities("target", "face", params.target);
    }
  },
};

/** What the Contact Region dialog opens on: a region of the study by its id. */
export interface ContactRegionLoad {
  id: string;
  automatic: boolean;
  type: ContactType;
  contact: string[];
  target: string[];
}
export const SIMULATION_COMMANDS: CommandDef[] = [study, mesh, gluing, contact, fixedConstraint, pinnedConstraint, simplySupported, symmetricConstraint, userDefined, enforcedDisplacement, force, pressure, torque, bearing, gravity, temperature, convection, heatFlux, heatGeneration, bodyTemperature];

/** The dialog that edits a constraint or a load. */
const STUDY_DIALOGS = new Set(SIMULATION_COMMANDS.map((def) => def.kind));

/** What the busy panel says while OK of a dialog is carried out: a dialog of the study changes no body. */
export const confirmLabel = (kind: string | undefined): string => (kind !== undefined && STUDY_DIALOGS.has(kind) ? "Updating the study" : "Updating the part");

export const commandOfItem = (item: SimulationConstraint | SimulationLoad): string => SIMULATION_KINDS[item.type];
