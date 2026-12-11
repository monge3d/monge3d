// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The methods of `part` for the Simulation workshop: materials, studies, their constraints, loads and
// mesh, the solve and its results. Each argument is checked before the engine sees it, so that a
// refusal names what is expected and what the part holds.
import { ITEM_LABELS, nextItemName, nextStudyName, newStudy, REFERENCE_TEMPERATURE, THERMAL_ITEMS, withItem, withoutItem } from "../app/simulationModel";
import type { EngineClient } from "../engine/client";
import type { AnyField, ContactRegion, ContactType, MeshReport, ResultsSummary, SimulationContactRegion, Vec3, SimulationConstraint, SimulationLoad, SimulationMeshSettings, SimulationStudy, SolveReply, StudyCheck } from "../engine/types";

/** A material a body can be given: moduli and strengths in Pa, density in kg/m3. */
export interface JournalMaterial {
  name: string;
  category: string;
  density: number;
  youngsModulus: number;
  poissonRatio: number;
  /** Absent where the material has no standard one. */
  yieldStrength?: number;
  tensileStrength?: number;
  /** The library's, or the part's own. */
  source: "library" | "part";
}

type Unnamed<T> = T extends unknown ? Omit<T, "name"> & { name?: string } : never;
/** A constraint of a study, by its type; without a name it takes the next free one, Fixed(1), Fixed(2). */
export type StudyConstraintInput = Unnamed<SimulationConstraint>;
/** A load of a study, by its type; without a name it takes the next free one, Force(1), Force(2). */
export type StudyLoadInput = Unnamed<SimulationLoad>;

export type StudyType = SimulationStudy["type"];

export interface NewStudyOptions {
  /** linearStatics by default. */
  type?: StudyType;
  /** Body names; every solid body by default. */
  bodies?: string[];
  /** A modal study: how many modes, 6 by default, and a range in Hz. */
  modes?: { count?: number; low?: number | null; high?: number | null };
  /** K, where the thermal strain is 0; a thermalStructural study only, 293.15 by default. */
  referenceTemperature?: number;
}

export interface SimulationApi {
  /** The materials a body can be given, the library's and the part's own: moduli and strengths in Pa, density kg/m3. */
  materials(): Promise<JournalMaterial[]>;
  /** Gives bodies a material by its name; without bodies, the part's default material, which every body without its own takes. A body with none is solved as Steel S235JR. */
  assignMaterial(material: string, bodies?: string[]): Promise<void>;
  /** The names of the simulation studies of the part. */
  studies(): Promise<string[]>;
  /** Adds a simulation study, linear statics of every solid body unless `options` say otherwise, its mesh automatic; answers its name. */
  newStudy(name?: string, options?: NewStudyOptions): Promise<string>;
  /** A study as the part keeps it: type, bodies, mesh settings, constraints and loads. */
  study(name: string): Promise<SimulationStudy>;
  /** Adds a constraint on faces named as part.names() gives them (fixed, pinned, symmetric, userDefined, enforcedDisplacement; temperature, convection in a thermal study), or replaces the one of its name; answers its name. */
  addStudyConstraint(study: string, constraint: StudyConstraintInput): Promise<string>;
  /** Adds a load (force in N, pressure in Pa pushing into the face, torque in N m, gravity in m/s2; heatFlux, heatGeneration, bodyTemperature), or replaces the one of its name; answers its name. */
  addStudyLoad(study: string, load: StudyLoadInput): Promise<string>;
  /** Deletes a constraint or a load of a study, by its name. */
  removeStudyItem(study: string, name: string): Promise<void>;
  /** Changes the mesh settings of a study: `size` in mm (null for automatic), `spanAngle`, `growthRate`, `controls` (faceSize or edgeSize on faces or edges named). */
  setStudyMesh(study: string, settings: Partial<SimulationMeshSettings>): Promise<void>;
  /** Meshes the bodies of a study that have no current mesh; answers each body's size, nodes, elements and seconds, and the bodies that failed. */
  meshStudy(study: string): Promise<MeshReport>;
  /** What keeps a study from being solved, in words; empty when nothing does. */
  checkStudy(study: string): Promise<string[]>;
  /** Meshes what is not meshed yet and solves a study; answers its results (displacements in mm, stresses in Pa, reactions in N) and the mesh. */
  solveStudy(study: string): Promise<SolveReply>;
  /** The results of a study solved before; `current` is false when the part or the study changed since. */
  studyResults(study: string): Promise<ResultsSummary & { current: boolean }>;
  /** Deletes a study, its mesh and its results. */
  deleteStudy(name: string): Promise<void>;
  /** Drops the mesh of a study, or of its bodies named, and the results made from it. */
  clearStudyMesh(study: string, bodies?: string[]): Promise<string[]>;
  /** The contact regions of a study: those found between bodies touching within the search distance (bonded by default) and those given by faces. */
  studyContacts(study: string): Promise<JournalContactRegion[]>;
  /** Sets a contact region: between two bodies (`bodies`, changing the one found) or between faces (`contact` and `target`), bonded or frictionless (linear statics), suppressed or not; a `name` already given replaces it. */
  setStudyContact(study: string, region: JournalContactInput): Promise<JournalContactRegion[]>;
  /** The value of a result field at the mesh node nearest a point of the model (mm): displacement in mm, stresses in Pa, temperature in K; `distance` how far that node is. */
  probeResult(study: string, field: AnyField, point: Vec3, mode?: number): Promise<JournalProbe>;
}

/** A contact region of a study: faces of each side, their area in mm2. */
export interface JournalContactRegion {
  id: string;
  name: string;
  scope: "automatic" | "manual";
  type: ContactType;
  suppressed: boolean;
  searchDistance: number;
  contact: { faces: string[]; bodies: string[]; area: number };
  target: { faces: string[]; bodies: string[]; area: number };
}

export type JournalContactInput = Omit<SimulationContactRegion, "flipped">;

export interface JournalProbe {
  field: string;
  value: number;
  unit: string;
  /** The node read, its body, and its distance in mm from the point asked. */
  at: Vec3;
  body: string;
  distance: number;
  current: boolean;
}

export const SIMULATION_METHODS: readonly (keyof SimulationApi)[] = [
  "materials", "assignMaterial", "studies", "newStudy", "study", "addStudyConstraint", "addStudyLoad", "removeStudyItem", "setStudyMesh", "meshStudy", "checkStudy", "solveStudy", "studyResults", "deleteStudy",
  "clearStudyMesh", "studyContacts", "setStudyContact", "probeResult",
];

export type SimulationEngine = Pick<
  EngineClient,
  "documentState" | "entityNames" | "measureBody" | "materialLibrary" | "assignMaterial" | "saveStudy" | "deleteStudy" | "generateMesh" | "checkStudy" | "solveStudy" | "resultsSummary" | "clearMesh" | "studyConnections" | "meshSurface" | "resultField"
>;

const CONTACT_KEYS = ["name", "type", "suppressed", "bodies", "contact", "target", "searchDistance"];
const FIELDS: readonly string[] = ["displacement", "displacementX", "displacementY", "displacementZ", "vonMises", "principal1", "principal2", "principal3", "temperature", "heatFlux", "heatFluxX", "heatFluxY", "heatFluxZ", "thermalStrain", "contactPressure", "contactStatus"];
const roundTo = (value: number) => Math.round(value * 1e6) / 1e6;
const regionOf = (region: ContactRegion): JournalContactRegion => {
  const side = (each: ContactRegion["contact"]) => ({ faces: each.faces, bodies: each.bodies.map((body) => body.body), area: roundTo(each.area) });
  return { id: region.id, name: region.name, scope: region.scope, type: region.type, suppressed: region.suppressed, searchDistance: region.searchDistance, contact: side(region.contact), target: side(region.target) };
};

/** A size whose mesh would pass this many tetrahedra is refused: meshing and solving it would hold a journal for minutes. */
export const ELEMENT_LIMIT = 300_000;
/** Regular tetrahedra of edge h fill h^3 / (6 sqrt 2) each. */
const elementsIn = (volume: number, size: number) => (volume * 6 * Math.SQRT2) / size ** 3;

const STUDY_TYPES: readonly StudyType[] = ["linearStatics", "modal", "thermal", "thermalStructural"];
const CONSTRAINT_TYPES: readonly SimulationConstraint["type"][] = ["fixed", "pinned", "symmetric", "userDefined", "enforcedDisplacement", "temperature", "convection"];
const LOAD_TYPES: readonly SimulationLoad["type"][] = ["force", "pressure", "torque", "gravity", "heatFlux", "heatGeneration", "bodyTemperature"];
/** What a study of each type takes; the engine refuses the others. */
const TAKES: Record<StudyType, (type: string) => boolean> = {
  linearStatics: (type) => !THERMAL_ITEMS.has(type as never) && type !== "bodyTemperature",
  modal: (type) => !THERMAL_ITEMS.has(type as never) && type !== "bodyTemperature",
  thermal: (type) => THERMAL_ITEMS.has(type as never),
  thermalStructural: () => true,
};
const SHOWN = 6;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value === "") throw new Error(`${what} is a string`);
  return value;
};
const finite = (value: unknown, what: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${what} is a number`);
  return value;
};
const vector = (value: unknown, what: string, nonZero: boolean): void => {
  if (!Array.isArray(value) || value.length !== 3 || value.some((each) => typeof each !== "number" || !Number.isFinite(each))) throw new Error(`${what} is three numbers [x, y, z]`);
  if (nonZero && value.every((each) => each === 0)) throw new Error(`${what} is not [0, 0, 0]`);
};
const names = (value: unknown, what: string): string[] => {
  if (!Array.isArray(value) || value.some((each) => typeof each !== "string")) throw new Error(`${what} is a list of names`);
  return value as string[];
};

/** The known names nearest `given`: those sharing its longest start first. */
function nearest(given: string, known: readonly string[]): string[] {
  const shared = (name: string) => {
    let at = 0;
    while (at < name.length && at < given.length && name[at]?.toLowerCase() === given[at]?.toLowerCase()) at += 1;
    return at;
  };
  return [...known].sort((a, b) => shared(b) - shared(a) || Math.abs(a.length - given.length) - Math.abs(b.length - given.length) || a.localeCompare(b)).slice(0, SHOWN);
}

/** The faces a name designates: the face itself, or the pieces of a face split since, `<name>#<n>`. */
const designates = (known: readonly string[], name: string) => known.some((each) => each === name || each.startsWith(`${name}#`));

export function simulationMethods(engine: SimulationEngine, current: () => number): SimulationApi {
  const doc = () => current();
  const state = () => engine.documentState(doc());
  const all = async () => (await state()).studies ?? [];
  const find = async (given: unknown): Promise<SimulationStudy> => {
    const name = text(given, "a study name");
    const studies = await all();
    const found = studies.find((each) => each.name.toLowerCase() === name.toLowerCase());
    if (found) return found;
    if (studies.length === 0) throw new Error(`the part has no simulation study ${name}: part.newStudy(${JSON.stringify(name)}) makes one`);
    throw new Error(`the part has no study ${name}; its studies: ${studies.map((each) => each.name).join(", ")}`);
  };
  const facesHeld = async (faces: unknown, what: string) => {
    const given = names(faces, `${what}: faces`);
    if (given.length === 0) throw new Error(`${what} acts on one face at least: faces: ["box:1:xmax"], names as part.names().faces gives them`);
    const { faces: known } = await engine.entityNames(doc());
    if (known.length === 0) return;
    for (const face of given) if (!designates(known, face)) throw new Error(`${what}: the part has no face ${face}; nearest: ${nearest(face, known).join(", ")}`);
  };
  const bodiesOf = async (bodies: unknown, what: string) => {
    const given = names(bodies, what);
    const known = (await engine.entityNames(doc())).bodies.map((each) => each.name);
    for (const body of given) if (!known.includes(body)) throw new Error(`the part has no body ${body}; its bodies: ${known.join(", ") || "none"}`);
    return given;
  };
  const checkedItem = async (study: SimulationStudy, item: unknown, kind: "constraint" | "load"): Promise<SimulationConstraint | SimulationLoad> => {
    if (!isObject(item)) throw new Error(`a ${kind} is an object { type, faces, ... }`);
    const type = item.type as string;
    const own: readonly string[] = kind === "constraint" ? CONSTRAINT_TYPES : LOAD_TYPES;
    const other: readonly string[] = kind === "constraint" ? LOAD_TYPES : CONSTRAINT_TYPES;
    if (other.includes(type)) throw new Error(`${type} is a ${kind === "constraint" ? "load: part.addStudyLoad" : "constraint: part.addStudyConstraint"} adds it`);
    if (!own.includes(type)) throw new Error(`a ${kind} type is ${own.join(", ")}`);
    if (!TAKES[study.type](type)) throw new Error(`a ${study.type} study takes no ${type}; it takes ${[...CONSTRAINT_TYPES, ...LOAD_TYPES].filter(TAKES[study.type]).join(", ")}`);
    const name = item.name === undefined ? nextItemName(study, type as keyof typeof ITEM_LABELS) : text(item.name, "a name");
    const what = `${type} ${name}`;
    if (type !== "gravity" && type !== "heatGeneration" && type !== "bodyTemperature") {
      if (!(item.faces === undefined && Array.isArray(item.bodies) && item.bodies.length > 0)) await facesHeld(item.faces, what);
    }
    if (Array.isArray(item.bodies)) await bodiesOf(item.bodies, `${what}: bodies`);
    if (type === "force" || type === "enforcedDisplacement") {
      if (item.mode === "direction") {
        vector(item.direction, `${what}: direction`, true);
        finite(item.magnitude, `${what}: magnitude`);
      } else if (item.mode === "normal") finite(item.magnitude, `${what}: magnitude`);
      else if (item.mode === "components") {
        if (type === "force") vector(item.components, `${what}: components`, true);
      } else throw new Error(`${what}: mode is "direction" (with direction and magnitude), "normal" (magnitude) or "components"`);
    }
    if (type === "pressure") finite(item.pressure, `${what}: pressure, in Pa, positive pushing into the face`);
    if (type === "torque") finite(item.torque, `${what}: torque, in N m`);
    if (type === "gravity") vector(item.acceleration, `${what}: acceleration, in m/s2, as [0, 0, -9.81]`, true);
    if (type === "userDefined" && (!Array.isArray(item.dofs) || item.dofs.length !== 3)) throw new Error(`${what}: dofs is three values, a number holding that component at it, null leaving it free: [0, null, null]`);
    if (type === "temperature" || type === "bodyTemperature") finite(item.temperature, `${what}: temperature, in K`);
    if (type === "convection") {
      finite(item.coefficient, `${what}: coefficient, in W/(m2 K)`);
      finite(item.ambient, `${what}: ambient, in K`);
    }
    if (type === "heatFlux") finite(item.flux, `${what}: flux, in W/m2`);
    if (type === "heatGeneration") finite(item.power, `${what}: power, in W/m3`);
    const made = { ...item, name } as unknown as SimulationConstraint | SimulationLoad;
    if ((type === "heatGeneration" || type === "bodyTemperature") && !Array.isArray(item.bodies)) (made as { bodies: string[] }).bodies = [];
    if (item.faces === undefined && Array.isArray(item.bodies) && type !== "heatGeneration" && type !== "bodyTemperature") (made as { faces: string[] }).faces = [];
    return made;
  };
  const tooFine = async (study: SimulationStudy) => {
    const size = study.mesh?.size ?? null;
    if (size === null) return;
    const bodies = study.bodies.length > 0 ? study.bodies : (await engine.entityNames(doc())).bodies.map((each) => each.name);
    // A body that is not a solid has no volume to mesh.
    const volume = (await Promise.all(bodies.map((body) => engine.measureBody(doc(), { body }).then((each) => each.volume, () => 0)))).reduce((sum, each) => sum + each, 0);
    const count = elementsIn(volume, size);
    if (count > ELEMENT_LIMIT) {
      const least = Math.cbrt((volume * 6 * Math.SQRT2) / ELEMENT_LIMIT);
      throw new Error(`a size of ${size} mm makes about ${Math.round(count)} elements in ${Math.round(volume)} mm3; a journal meshes ${ELEMENT_LIMIT} at most: a size of ${least.toPrecision(2)} mm or more, and a faceSize control where it must be finer`);
    }
  };
  const hinted = (study: string) => (error: unknown): never => {
    const message = error instanceof Error ? error.message : String(error);
    const quoted = JSON.stringify(study);
    if (/has no constraint: hold the part/.test(message)) throw new Error(`${message}; part.addStudyConstraint(${quoted}, { type: "fixed", faces: [<face name>] }) holds a face`);
    if (/has no load/.test(message)) throw new Error(`${message}; part.addStudyLoad(${quoted}, { type: "force", faces: [<face name>], mode: "direction", direction: [0, 0, -1], magnitude: 100 }) loads a face`);
    throw error instanceof Error ? error : new Error(message);
  };
  const save = (study: SimulationStudy) => engine.saveStudy(doc(), study);

  return {
    materials: async () => {
      const [library, held] = await Promise.all([engine.materialLibrary(), state()]);
      const shown = (source: JournalMaterial["source"]) => (each: (typeof library)[number]): JournalMaterial => ({
        name: each.name,
        category: each.category,
        density: each.density,
        youngsModulus: each.youngsModulus,
        poissonRatio: each.poissonRatio,
        ...(each.yieldStrength === undefined ? {} : { yieldStrength: each.yieldStrength }),
        ...(each.tensileStrength === undefined ? {} : { tensileStrength: each.tensileStrength }),
        source,
      });
      const own = (held.materials?.local ?? []).filter((each) => !each.library);
      return [...library.map(shown("library")), ...own.map(shown("part"))];
    },
    assignMaterial: async (material, bodies) => {
      const name = text(material, "a material name");
      const [library, held] = await Promise.all([engine.materialLibrary(), state()]);
      const known = [...library.map((each) => each.name), ...(held.materials?.local ?? []).map((each) => each.name)];
      if (!known.includes(name)) throw new Error(`no material ${name}; nearest: ${nearest(name, known).join(", ")}; part.materials() lists them`);
      if (bodies === undefined) return engine.assignMaterial(doc(), [], name, true);
      const chosen = await bodiesOf(bodies, "the bodies");
      if (chosen.length === 0) throw new Error("the bodies are one body name at least; without them the material is the part's default");
      return engine.assignMaterial(doc(), chosen, name);
    },
    studies: async () => (await all()).map((study) => study.name),
    newStudy: async (name, options) => {
      const studies = await all();
      const chosen = name === undefined ? nextStudyName(studies) : text(name, "a study name");
      const clash = studies.find((each) => each.name.toLowerCase() === chosen.toLowerCase());
      if (clash) throw new Error(`the part has a study ${clash.name}: part.study(${JSON.stringify(clash.name)}) reads it, part.deleteStudy deletes it`);
      if (options !== undefined && !isObject(options)) throw new Error("the options are an object { type, bodies, modes, referenceTemperature }");
      const given: NewStudyOptions = options ?? {};
      const type = given.type ?? "linearStatics";
      if (!STUDY_TYPES.includes(type)) throw new Error(`a study type is ${STUDY_TYPES.join(", ")}`);
      const bodies = given.bodies === undefined ? [] : await bodiesOf(given.bodies, "the bodies");
      const modes = type === "modal" ? { count: given.modes?.count ?? 6, low: given.modes?.low ?? null, high: given.modes?.high ?? null } : undefined;
      if (modes && !(Number.isInteger(modes.count) && modes.count >= 1 && modes.count <= 200)) throw new Error("a modal study finds 1 to 200 modes");
      const study = newStudy(chosen, bodies, modes, type);
      if (type === "thermalStructural") study.referenceTemperature = given.referenceTemperature === undefined ? REFERENCE_TEMPERATURE : finite(given.referenceTemperature, "a reference temperature, in K,");
      await save(study);
      return chosen;
    },
    study: (name) => find(name),
    addStudyConstraint: async (name, constraint) => {
      const study = await find(name);
      const item = await checkedItem(study, constraint, "constraint");
      await save(withItem(study, item, "constraint"));
      return item.name;
    },
    addStudyLoad: async (name, load) => {
      const study = await find(name);
      const item = await checkedItem(study, load, "load");
      await save(withItem(study, item, "load"));
      return item.name;
    },
    removeStudyItem: async (name, item) => {
      const study = await find(name);
      const given = text(item, "the name of a constraint or a load");
      const items = [...study.constraints, ...study.loads].map((each) => each.name);
      if (!items.includes(given)) throw new Error(`the study ${study.name} has no constraint or load ${given}; it has ${items.join(", ") || "none"}`);
      await save(withoutItem(study, given));
    },
    setStudyMesh: async (name, settings) => {
      const study = await find(name);
      if (!isObject(settings)) throw new Error("the mesh settings are an object { size, spanAngle, growthRate, controls }");
      const unknown = Object.keys(settings).filter((key) => !["size", "spanAngle", "growthRate", "controls"].includes(key));
      if (unknown.length > 0) throw new Error(`the mesh settings have no ${unknown.join(", ")}; they are size, spanAngle, growthRate, controls`);
      const { size, controls } = settings as Partial<SimulationMeshSettings>;
      if (size !== undefined && size !== null && !(finite(size, "a size, in mm,") > 0)) throw new Error("a size is above 0 mm, or null for the automatic size");
      if (controls !== undefined) {
        if (!Array.isArray(controls)) throw new Error('controls is a list of { type: "faceSize" | "edgeSize", refs: [names], size }');
        const known = await engine.entityNames(doc());
        for (const control of controls) {
          if (!isObject(control) || (control.type !== "faceSize" && control.type !== "edgeSize")) throw new Error('a control is { type: "faceSize" | "edgeSize", refs: [names], size }');
          if (!(finite(control.size, "a control's size, in mm,") > 0)) throw new Error("a control's size is above 0 mm");
          const list = control.type === "faceSize" ? known.faces : known.edges;
          for (const ref of names(control.refs, "a control's refs"))
            if (list.length > 0 && !designates(list, ref)) throw new Error(`${control.type}: the part has no ${control.type === "faceSize" ? "face" : "edge"} ${ref}; nearest: ${nearest(ref, list).join(", ")}`);
        }
      }
      const changed = { ...study, mesh: { ...study.mesh, ...(settings as Partial<SimulationMeshSettings>) } };
      await tooFine(changed);
      await save(changed);
    },
    meshStudy: async (name) => {
      const study = await find(name);
      await tooFine(study);
      return engine.generateMesh(doc(), study.name);
    },
    checkStudy: async (name) => {
      const study = await find(name);
      const check: StudyCheck = await engine.checkStudy(doc(), study.name);
      return check.problems;
    },
    solveStudy: async (name) => {
      const study = await find(name);
      await tooFine(study);
      return engine.solveStudy(doc(), study.name).catch(hinted(study.name));
    },
    studyResults: async (name) => engine.resultsSummary(doc(), (await find(name)).name),
    deleteStudy: async (name) => engine.deleteStudy(doc(), (await find(name)).name),
    clearStudyMesh: async (name, bodies) => {
      const study = await find(name);
      return (await engine.clearMesh(doc(), study.name, bodies === undefined ? undefined : await bodiesOf(bodies, "bodies"))).bodies;
    },
    studyContacts: async (name) => (await engine.studyConnections(doc(), (await find(name)).name)).regions.map(regionOf),
    setStudyContact: async (name, given) => {
      const study = await find(name);
      if (!isObject(given)) throw new Error("a contact region is an object { bodies: [a, b] } or { contact: [faces], target: [faces] }, with type bonded or frictionless");
      const unknown = Object.keys(given).filter((key) => !CONTACT_KEYS.includes(key));
      if (unknown.length > 0) throw new Error(`a contact region has no ${unknown.join(", ")}: it takes ${CONTACT_KEYS.join(", ")}`);
      const type = given.type ?? "bonded";
      if (type !== "bonded" && type !== "frictionless") throw new Error("a contact type is bonded or frictionless");
      if (type === "frictionless" && study.type !== "linearStatics") throw new Error(`a ${study.type} study bonds its contacts: frictionless is for linear statics`);
      const byBodies = given.bodies !== undefined;
      if (byBodies === (given.contact !== undefined || given.target !== undefined)) throw new Error("a contact region is either between two bodies, bodies: [a, b], or between faces, contact: [faces] and target: [faces]");
      if (byBodies) {
        const pair = await bodiesOf(given.bodies, "bodies");
        if (pair.length !== 2 || pair[0] === pair[1]) throw new Error("bodies are two different bodies of the study");
      } else {
        await facesHeld(given.contact, "the contact side");
        await facesHeld(given.target, "the target side");
      }
      if (given.searchDistance !== undefined && !(finite(given.searchDistance, "a search distance") > 0)) throw new Error("a search distance is above 0 mm");
      const region = { ...given, type } as SimulationContactRegion;
      const same = (each: SimulationContactRegion) =>
        (region.name !== undefined && each.name?.toLowerCase() === region.name.toLowerCase()) || (byBodies && each.bodies !== undefined && [...each.bodies].sort().join("|") === [...(region.bodies ?? [])].sort().join("|"));
      const regions = (study.connections?.regions ?? []).filter((each) => !same(each));
      await save({ ...study, connections: { ...study.connections, regions: [...regions, region] } });
      return (await engine.studyConnections(doc(), study.name)).regions.map(regionOf);
    },
    probeResult: async (name, field, point, mode) => {
      const study = await find(name);
      if (!FIELDS.includes(field)) throw new Error(`a result field is ${FIELDS.join(", ")}`);
      vector(point, "a point", false);
      if (mode !== undefined && !(Number.isInteger(mode) && mode >= 1)) throw new Error("a mode is a whole number from 1");
      const values = await engine.resultField(doc(), study.name, field, mode).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(/no result|not solved|solve/i.test(message) ? `${message}; part.solveStudy(${JSON.stringify(study.name)}) solves it first` : message);
      });
      const surface = await engine.meshSurface(doc(), study.name);
      let best = -1;
      let nearestDistance = Infinity;
      for (let at = 0; at * 3 < surface.positions.length; at += 1) {
        const d = Math.hypot(surface.positions[at * 3]! - point[0], surface.positions[at * 3 + 1]! - point[1], surface.positions[at * 3 + 2]! - point[2]);
        if (d < nearestDistance) [best, nearestDistance] = [at, d];
      }
      if (best < 0) throw new Error(`the study ${study.name} has no mesh: part.solveStudy(${JSON.stringify(study.name)}) meshes and solves it`);
      const body = surface.bodies.find((each) => best >= each.firstVertex && best < each.firstVertex + each.vertexCount)?.body ?? "";
      const position: Vec3 = [roundTo(surface.positions[best * 3]!), roundTo(surface.positions[best * 3 + 1]!), roundTo(surface.positions[best * 3 + 2]!)];
      return { field, value: values.values[best] ?? Number.NaN, unit: values.unit, at: position, body, distance: roundTo(nearestDistance), current: values.current };
    },
  };
}
