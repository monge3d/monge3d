// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent, SelectionSetMember, Vec3 } from "../engine/types";
import type { Target, TypeFilter } from "./store";

export type ClassType = "component" | "body" | "face" | "edge" | "feature" | "sketch" | "datum" | "point" | "curve";
export type NameMode = "contains" | "begins" | "exactly" | "wildcard" | "regex";
export type AttributeOp = "exists" | "=" | "!=" | "contains" | "<" | "<=" | ">" | ">=";
export type ObjectState = "shown" | "hidden" | "suppressed" | "active" | "exact" | "lightweight" | "unloaded";
export type SurfaceType = "plane" | "cylinder" | "cone" | "sphere" | "torus" | "other";
export type CurveType = "line" | "circle" | "other";

export type Criterion =
  | { kind: "name"; mode: NameMode; text: string; matchCase?: boolean }
  | { kind: "attribute"; name: string; op: AttributeOp; value: string }
  | { kind: "color"; rgb: Vec3; tolerance: number }
  | { kind: "layer"; layers: string }
  | { kind: "material"; name: string }
  | { kind: "state"; state: ObjectState }
  | { kind: "surface"; types: SurfaceType[] }
  | { kind: "curve"; types: CurveType[] }
  | { kind: "radius"; min: number | null; max: number | null };
export type CriterionKind = Criterion["kind"];

export type ClassScope = "displayed" | "work" | "component";

export interface ClassQuery {
  type: ClassType;
  combine: "all" | "any";
  criteria: Criterion[];
  scope: ClassScope;
  /** The subassembly searched under, with the `component` scope. */
  root: number[] | null;
  /** Levels below the root searched: 1 for its children only; null for every level. */
  depth: number | null;
}

export interface SavedClassQuery {
  name: string;
  query: ClassQuery;
}

export const CLASS_TYPES: [ClassType, string][] = [
  ["component", "Component"],
  ["body", "Solid Body"],
  ["face", "Face"],
  ["edge", "Edge"],
  ["feature", "Feature"],
  ["sketch", "Sketch"],
  ["datum", "Datums"],
  ["point", "Point"],
  ["curve", "Curve"],
];

export const CRITERIA_OF: Record<ClassType, CriterionKind[]> = {
  component: ["name", "attribute", "color", "state"],
  body: ["name", "attribute", "color", "layer", "material", "state"],
  face: ["name", "surface", "radius", "color", "layer", "material"],
  edge: ["name", "curve", "radius", "color", "layer", "material"],
  feature: ["name", "attribute", "layer", "state"],
  sketch: ["name", "attribute", "layer", "state"],
  datum: ["name", "attribute", "layer", "state"],
  point: ["name", "attribute", "layer", "state"],
  curve: ["name", "attribute", "layer", "state"],
};

export const CRITERION_LABELS: Record<CriterionKind, string> = {
  name: "Name",
  attribute: "Attribute",
  color: "Color",
  layer: "Layer",
  material: "Material",
  state: "State",
  surface: "Face Type",
  curve: "Edge Type",
  radius: "Radius",
};

export const STATES_OF: Record<ClassType, ObjectState[]> = {
  component: ["shown", "hidden", "suppressed", "active", "exact", "lightweight", "unloaded"],
  body: ["shown", "hidden"],
  face: [],
  edge: [],
  feature: ["suppressed", "active"],
  sketch: ["suppressed", "active"],
  datum: ["suppressed", "active"],
  point: ["suppressed", "active"],
  curve: ["suppressed", "active"],
};

export const STATE_LABELS: Record<ObjectState, string> = {
  shown: "Shown",
  hidden: "Hidden",
  suppressed: "Suppressed",
  active: "Not Suppressed",
  exact: "Loaded Exact",
  lightweight: "Loaded Lightweight",
  unloaded: "Not Loaded",
};

export function emptyQuery(type: ClassType = "component"): ClassQuery {
  return { type, combine: "all", criteria: [], scope: "displayed", root: null, depth: null };
}

export function newCriterion(kind: CriterionKind, type: ClassType): Criterion {
  switch (kind) {
    case "name": return { kind, mode: "contains", text: "" };
    case "attribute": return { kind, name: "", op: "exists", value: "" };
    case "color": return { kind, rgb: [1, 0, 0], tolerance: 0 };
    case "layer": return { kind, layers: "" };
    case "material": return { kind, name: "" };
    case "state": return { kind, state: STATES_OF[type][0] ?? "shown" };
    case "surface": return { kind, types: ["plane"] };
    case "curve": return { kind, types: ["line"] };
    case "radius": return { kind, min: null, max: null };
  }
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A test of names; null when the text cannot be read (a regular expression that does not compile). */
export function nameMatcher(mode: NameMode, text: string, matchCase = false): ((name: string) => boolean) | null {
  const flags = matchCase ? "" : "i";
  try {
    if (mode === "regex") {
      const regex = new RegExp(text, flags);
      return (name) => regex.test(name);
    }
    if (mode === "wildcard") {
      const regex = new RegExp(`^${text.split("").map((c) => (c === "*" ? ".*" : c === "?" ? "." : escapeRegex(c))).join("")}$`, flags);
      return (name) => regex.test(name);
    }
  } catch {
    return null;
  }
  const wanted = matchCase ? text : text.toLowerCase();
  const fold = (name: string) => (matchCase ? name : name.toLowerCase());
  if (mode === "begins") return (name) => fold(name).startsWith(wanted);
  if (mode === "exactly") return (name) => fold(name) === wanted;
  return (name) => fold(name).includes(wanted);
}

/** "1, 5-10" as the layers it names; null when it names none or one out of 1 to 256. */
export function parseLayers(text: string): Set<number> | null {
  const layers = new Set<number>();
  for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
    const range = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!range) return null;
    const low = Number(range[1]);
    const high = range[2] === undefined ? low : Number(range[2]);
    if (low < 1 || high > 256 || low > high) return null;
    for (let layer = low; layer <= high; layer++) layers.add(layer);
  }
  return layers.size > 0 ? layers : null;
}

/** What the page knows of one object it may select. */
export interface Candidate {
  target: Target;
  label: string;
  name: string;
  /** What attribute criteria read, by name. */
  values: Record<string, string | number | boolean>;
  color?: Vec3;
  layer?: number;
  material?: string;
  states: ObjectState[];
  /** In a component: its colour, layer and material are asked of the engine, the page not holding them. */
  inComponent?: boolean;
}

/** A criterion left blank counts for nothing, so that adding a row does not empty the result. */
export function criterionActive(criterion: Criterion): boolean {
  switch (criterion.kind) {
    case "name": return criterion.text !== "";
    case "attribute": return criterion.name.trim() !== "";
    case "layer": return parseLayers(criterion.layers) !== null;
    case "material": return criterion.name.trim() !== "";
    case "surface":
    case "curve": return criterion.types.length > 0;
    case "radius": return criterion.min !== null || criterion.max !== null;
    default: return true;
  }
}

/** The criteria the engine answers: geometry of faces and edges, and what they take from their body. */
export function engineCriterion(type: ClassType, criterion: Criterion): boolean {
  return (type === "face" || type === "edge") && criterion.kind !== "name";
}

const BODY_CRITERIA: ReadonlySet<CriterionKind> = new Set(["color", "layer", "material"]);

/** Whether the engine answers a criterion for this candidate: also what a body of a component takes from its part. */
export function engineAnswered(type: ClassType, criterion: Criterion, candidate: Pick<Candidate, "inComponent">): boolean {
  return engineCriterion(type, criterion) || (type === "body" && candidate.inComponent === true && BODY_CRITERIA.has(criterion.kind));
}

/** The `select.query` that answers one criterion, or null when the page answers it; `components` for the bodies of components. */
export function engineQuery(type: ClassType, criterion: Criterion, components = false): Record<string, unknown> | null {
  if (!engineAnswered(type, criterion, { inComponent: components }) || !criterionActive(criterion)) return null;
  const params: Record<string, unknown> = { kind: type };
  if (criterion.kind === "color") params.color = { rgb: criterion.rgb, tolerance: criterion.tolerance };
  else if (criterion.kind === "layer") params.layers = [...parseLayers(criterion.layers)!];
  else if (criterion.kind === "material") params.material = criterion.name.trim();
  else if (criterion.kind === "surface") params.surface = criterion.types;
  else if (criterion.kind === "curve") params.curve = criterion.types;
  else if (criterion.kind === "radius") params.radius = { ...(criterion.min !== null ? { min: criterion.min } : {}), ...(criterion.max !== null ? { max: criterion.max } : {}) };
  else return null;
  return params;
}

function attributeTest(criterion: Extract<Criterion, { kind: "attribute" }>, values: Candidate["values"]): boolean {
  const key = Object.keys(values).find((name) => name.toLowerCase() === criterion.name.trim().toLowerCase());
  if (key === undefined) return false;
  if (criterion.op === "exists") return true;
  const held = values[key]!;
  const text = String(held).toLowerCase();
  const wanted = criterion.value.trim().toLowerCase();
  if (criterion.op === "=") return text === wanted;
  if (criterion.op === "!=") return text !== wanted;
  if (criterion.op === "contains") return text.includes(wanted);
  const a = typeof held === "number" ? held : Number(held);
  const b = Number(criterion.value);
  if (!Number.isFinite(a) || !Number.isFinite(b) || criterion.value.trim() === "") return false;
  return criterion.op === "<" ? a < b : criterion.op === "<=" ? a <= b : criterion.op === ">" ? a > b : a >= b;
}

/** Whether one criterion the page answers holds for a candidate. */
export function pageTest(criterion: Criterion, candidate: Candidate): boolean {
  switch (criterion.kind) {
    case "name": {
      const test = nameMatcher(criterion.mode, criterion.text, criterion.matchCase);
      return test !== null && test(candidate.name);
    }
    case "attribute": return attributeTest(criterion, candidate.values);
    case "color": return candidate.color !== undefined && candidate.color.every((value, k) => Math.abs(value - criterion.rgb[k]!) <= criterion.tolerance + 1e-9);
    case "layer": return candidate.layer !== undefined && parseLayers(criterion.layers)!.has(candidate.layer);
    case "material": return (candidate.material ?? "").toLowerCase() === criterion.name.trim().toLowerCase();
    case "state": return candidate.states.includes(criterion.state);
    default: return false;
  }
}

/**
 * The candidates the query keeps. `engine` holds, by index of criterion, the ids the engine found
 * for a criterion it answers; one it has not answered yet keeps nothing.
 */
export function evaluate(query: ClassQuery, candidates: readonly Candidate[], engine: ReadonlyMap<number, ReadonlySet<number>>): Candidate[] {
  const active = query.criteria.map((criterion, index) => ({ criterion, index })).filter(({ criterion }) => CRITERIA_OF[query.type].includes(criterion.kind) && criterionActive(criterion));
  if (active.length === 0) return [...candidates];
  const holds = (candidate: Candidate, { criterion, index }: (typeof active)[number]) =>
    engineAnswered(query.type, criterion, candidate) ? (engine.get(index)?.has(candidate.target.id) ?? false) : pageTest(criterion, candidate);
  return candidates.filter((candidate) => (query.combine === "all" ? active.every((each) => holds(candidate, each)) : active.some((each) => holds(candidate, each))));
}

const hex = (rgb: Vec3) => `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
export const colorHex = hex;
export function hexColor(text: string): Vec3 | null {
  const found = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text.trim());
  return found ? [parseInt(found[1]!, 16) / 255, parseInt(found[2]!, 16) / 255, parseInt(found[3]!, 16) / 255] : null;
}

/** The component the scope searches under: [] for the displayed assembly. */
export function scopeRoot(query: ClassQuery, workPath: readonly number[] | null): number[] | null {
  if (query.scope === "displayed") return [];
  if (query.scope === "work") return workPath ? [...workPath] : [];
  return query.root ? [...query.root] : null;
}

/** The components under `root` down to `depth` levels, depth first in the order of the tree. */
export function componentsWithin(components: readonly AssemblyComponent[], root: readonly number[], depth: number | null): AssemblyComponent[] {
  let level: readonly AssemblyComponent[] = components;
  for (const id of root) {
    const found = level.find((component) => component.id === id);
    if (!found) return [];
    level = found.children;
  }
  const out: AssemblyComponent[] = [];
  const walk = (list: readonly AssemblyComponent[], at: number) => {
    for (const component of list) {
      out.push(component);
      if (depth === null || at < depth) walk(component.children, at + 1);
    }
  };
  walk(level, 1);
  return out;
}

/** The occurrences under `root` down to `depth` levels below it, the displayed part itself left out. */
export function occurrencesWithin<T extends { path: readonly number[]; visible: boolean }>(occurrences: readonly T[], root: readonly number[], depth: number | null): T[] {
  return occurrences.filter((occurrence) => occurrence.visible && occurrence.path.length > root.length && root.every((id, k) => occurrence.path[k] === id) && (depth === null || occurrence.path.length - root.length <= depth));
}

/** The class searches components as well as the displayed part: in an assembly, components, faces, edges and bodies. */
export const searchesComponents = (type: ClassType): boolean => type === "component" || type === "face" || type === "edge" || type === "body";

export function componentCandidate(component: AssemblyComponent, loadState: "exact" | "lightweight" | undefined): Candidate {
  const states: ObjectState[] = [component.visible ? "shown" : "hidden", component.suppressed ? "suppressed" : "active"];
  states.push(!component.loaded ? "unloaded" : loadState === "lightweight" ? "lightweight" : "exact");
  const values: Candidate["values"] = { ...component.partAttributes, ...component.attributes, name: component.name, partName: component.partName, part: component.part, referenceSet: component.referenceSet, bodies: component.bodies, suppressed: component.suppressed, visible: component.visible, loaded: component.loaded, components: component.children.length };
  if (component.translucency !== undefined) values.translucency = component.translucency;
  if (component.referenceOnly) values.referenceOnly = true;
  if (component.pattern !== undefined) values.pattern = component.pattern;
  if (component.color) values.color = hex(component.color);
  return { target: { kind: "component", id: component.id, path: [...component.path] }, label: component.name, name: component.name, values, color: component.color, states };
}

/** The class a Type Filter stands for, for Select All; null for no filter. */
export function typeFilterClass(filter: TypeFilter): ClassType | null {
  if (filter === "none") return null;
  if (filter === "datumPlane" || filter === "datumAxis" || filter === "csys") return "datum";
  return filter;
}

/** The selection after an action on the objects found: Select, Add, Remove, Invert. */
export function applyFound(selection: readonly Target[], found: readonly Target[], action: "select" | "add" | "remove" | "invert", same: (a: Target, b: Target) => boolean): Target[] {
  const isFound = (target: Target) => found.some((each) => same(each, target));
  const isHeld = (target: Target) => selection.some((each) => same(each, target));
  if (action === "select") return [...found];
  if (action === "add") return [...selection, ...found.filter((target) => !isHeld(target))];
  if (action === "remove") return selection.filter((target) => !isFound(target));
  return [...selection.filter((target) => !isFound(target)), ...found.filter((target) => !isHeld(target))];
}

/** The saved sets read back from the preferences, those that cannot be read left out. */
export function readSavedQueries(saved: unknown): SavedClassQuery[] {
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((entry): SavedClassQuery[] => {
    const query = (entry as { query?: Partial<ClassQuery> })?.query;
    const name = (entry as { name?: unknown })?.name;
    if (typeof name !== "string" || !query || !CLASS_TYPES.some(([type]) => type === query.type) || !Array.isArray(query.criteria)) return [];
    return [{ name, query: { ...emptyQuery(query.type), ...query, criteria: query.criteria.filter((c) => c && typeof c === "object" && c.kind in CRITERION_LABELS) } }];
  });
}

/** The sets with `entry` saved under its name, replacing one of the same name. */
export function withSavedQuery(sets: readonly SavedClassQuery[], entry: SavedClassQuery): SavedClassQuery[] {
  const at = sets.findIndex((set) => set.name === entry.name);
  return at < 0 ? [...sets, entry] : sets.map((set, index) => (index === at ? entry : set));
}

/** What the displayed document holds, by which a selection set names its members and finds them again. */
export interface SetContext {
  faces: readonly string[];
  edges: readonly string[];
  bodies: readonly string[];
  features: ReadonlySet<number>;
  hasComponent(path: readonly number[]): boolean;
}

/** The members a selection set keeps of `selection`; objects it cannot name again (a vertex, a sketch curve) are left out. */
export function setMembers(selection: readonly Target[], context: SetContext): SelectionSetMember[] {
  const members: SelectionSetMember[] = [];
  const add = (member: SelectionSetMember) => {
    if (!members.some((each) => JSON.stringify(each) === JSON.stringify(member))) members.push(member);
  };
  for (const target of selection) {
    if (target.kind === "component") add({ kind: "component", path: [...target.path] });
    else if (target.kind === "feature") add({ kind: "feature", id: target.id });
    else if (target.kind === "face" || target.kind === "edge" || target.kind === "body") {
      const name = (target.kind === "face" ? context.faces : target.kind === "edge" ? context.edges : context.bodies)[target.id - 1];
      if (name) add({ kind: target.kind, name });
    }
  }
  return members;
}

/** The objects of a selection set found in the document as it is now, and how many members it no longer finds. */
export function setTargets(members: readonly SelectionSetMember[], context: SetContext): { targets: Target[]; missing: number } {
  const targets: Target[] = [];
  let missing = 0;
  for (const member of members) {
    if (member.kind === "component") {
      if (context.hasComponent(member.path)) targets.push({ kind: "component", id: member.path.at(-1)!, path: [...member.path] });
      else missing++;
    } else if (member.kind === "feature") {
      if (context.features.has(member.id)) targets.push({ kind: "feature", id: member.id });
      else missing++;
    } else {
      const index = (member.kind === "face" ? context.faces : member.kind === "edge" ? context.edges : context.bodies).indexOf(member.name);
      if (index >= 0) targets.push({ kind: member.kind, id: index + 1 });
      else missing++;
    }
  }
  return { targets, missing };
}
