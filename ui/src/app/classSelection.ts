// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { isCurveType } from "../commands/model";
import type { AssemblyOccurrence, DocumentState, SelectQuery, SelectionSet, UserAttributes } from "../engine/types";
import { drawComponents, partEntityNames, workPart } from "./assembly";
import { componentAt, occurrenceOf } from "./assemblyModel";
import { WIRE_EDGE } from "./wire";
import { applyFound, componentCandidate, occurrencesWithin, searchesComponents, setMembers, setTargets, type SetContext, componentsWithin, emptyQuery, engineQuery, evaluate, readSavedQueries, scopeRoot, typeFilterClass, withSavedQuery, type Candidate, type ClassQuery, type ClassType, type SavedClassQuery } from "./classSelectionModel";
import { changeViews, engine, featureLabel, replaceSelection, sameTarget, setTypeFilter } from "./controller";
import { store, type Target } from "./store";

const SETS_KEY = "monge3d.classSelectionSets";
let preset: ClassQuery = emptyQuery();

/** What the dialog's main button does with the objects found when a command opened it for want of a selection, as Hide does. */
let then: { label: string; run(): void } | null = null;
export const pendingAction = () => then;

/** Class Selection, from the Top Border Bar; Find Components opens it on components; a command with nothing selected opens it with its own action. */
export function openClassSelection(type?: ClassType, action: { label: string; run(): void } | null = null): void {
  then = action;
  if (type) preset = { ...emptyQuery(type) };
  else if (!store.get().assembly && preset.type === "component") preset = emptyQuery("body");
  store.set({ panel: "classSelection", menu: null });
}
export const presetQuery = (): ClassQuery => preset;
export const keepQuery = (query: ClassQuery) => (preset = query);

function featureClass(type: string): ClassType {
  if (type === "sketch") return "sketch";
  if (type === "point") return "point";
  if (type === "datumPlane" || type === "datumAxis" || type === "datumCsys") return "datum";
  if (isCurveType(type)) return "curve";
  return "feature";
}

/** The occurrences whose faces, edges and bodies the query searches; empty outside an assembly. */
function searchedOccurrences(query: ClassQuery): AssemblyOccurrence[] {
  const assembly = store.get().assembly;
  if (!assembly || !searchesComponents(query.type) || query.type === "component") return [];
  const root = scopeRoot(query, workPart()?.occurrence ?? null);
  return root === null ? [] : occurrencesWithin(assembly.occurrences, root, query.depth).filter((occurrence) => partEntityNames(occurrence.doc) !== undefined);
}

const ownGeometrySearched = (query: ClassQuery) => !store.get().assembly || query.scope === "displayed";

function componentGeometry(query: ClassQuery): Candidate[] {
  const components = store.get().assembly?.components ?? [];
  return searchedOccurrences(query).flatMap((occurrence): Candidate[] => {
    const names = partEntityNames(occurrence.doc)!;
    const found = componentAt(components, occurrence.path);
    const owner = found?.name || found?.partName || `Component ${occurrence.path.at(-1)}`;
    const values = { ...found?.partAttributes, ...found?.attributes, component: owner };
    if (query.type === "body") {
      return names.bodies.map((body): Candidate => ({ target: { kind: "face", id: occurrence.faceBase + body.firstFace }, label: `${body.name} in ${owner}`, name: body.name, values: { ...values, name: body.name }, states: ["shown"], inComponent: true }));
    }
    const kind = query.type as "face" | "edge";
    const base = kind === "face" ? occurrence.faceBase : occurrence.edgeBase;
    return (kind === "face" ? names.faces : names.edges).map((name, index): Candidate => ({ target: { kind, id: base + index + 1 }, label: `${name} in ${owner}`, name, values, states: [], inComponent: true }));
  });
}

/** Every object of the class the query searches, where its scope and depth say. */
export function candidates(query: ClassQuery): Candidate[] {
  const own = query.type === "component" || ownGeometrySearched(query) ? ownCandidates(query) : [];
  return [...own, ...componentGeometry(query)];
}

function ownCandidates(query: ClassQuery): Candidate[] {
  const state = store.get();
  if (query.type === "component") {
    const assembly = state.assembly;
    if (!assembly) return [];
    const root = scopeRoot(query, workPart()?.occurrence ?? null);
    if (root === null) return [];
    const loadStates = new Map(assembly.parts.map((part) => [part.doc, part.loadState]));
    return componentsWithin(assembly.components, root, query.depth).map((component) => componentCandidate(component, loadStates.get(component.doc)));
  }
  const document = state.document as DocumentState | null;
  if (!document) return [];
  if (query.type === "face" || query.type === "edge") {
    const names = (query.type === "face" ? state.names?.faces : state.names?.edges) ?? [];
    return names.map((name, index): Candidate => ({ target: { kind: query.type as "face" | "edge", id: index + 1 }, label: name, name, values: {}, states: [] }));
  }
  if (query.type === "body") {
    return document.bodies.map((body, index): Candidate => {
      const name = body.attributes?.name || body.name;
      const hidden = body.attributes?.visible === false || state.bodyDisplay[body.name]?.hidden === true;
      const values: Candidate["values"] = { name, kind: body.kind ?? "solid", volume: body.stats.volume, area: body.stats.area, faces: body.stats.faces, edges: body.stats.edges };
      for (const [key, value] of Object.entries(body.attributes ?? {})) if (typeof value !== "object") values[key] = value;
      if (body.material?.name) values.material = body.material.name;
      if (body.material) values.density = body.material.density;
      return { target: { kind: "body", id: index + 1 }, label: name, name, values, color: body.attributes?.color, layer: body.layer, material: body.material?.name, states: [hidden ? "hidden" : "shown"] };
    });
  }
  return document.features
    .filter((feature) => !feature.inactive && (query.type === "feature" || featureClass(feature.type) === query.type))
    .map((feature): Candidate => {
      const label = featureLabel(feature);
      const name = feature.name || label;
      const values: Candidate["values"] = { name, type: feature.type, suppressed: feature.suppressed, id: feature.id };
      if (feature.layer !== undefined) values.layer = feature.layer;
      return { target: { kind: "feature", id: feature.id }, label, name, values, layer: feature.layer, states: [feature.suppressed ? "suppressed" : "active"] };
    });
}

const answers = new Map<string, Promise<Set<number>>>();
let answeredFor: unknown[] = [];

function asked(doc: number, params: Record<string, unknown>): Promise<Set<number>> {
  const key = `${doc}:${JSON.stringify(params)}`;
  let ids = answers.get(key);
  if (!ids) {
    ids = engine.selectQuery({ doc, ...params } as SelectQuery).then((answer) => new Set(answer.ids));
    ids.catch(() => answers.delete(key));
    answers.set(key, ids);
  }
  return ids;
}

/**
 * The ids the engine finds for each criterion it answers, by index of criterion; asked once per part
 * revision. In components, each part is asked once and its ids taken to those of each occurrence.
 */
export async function engineAnswers(query: ClassQuery): Promise<Map<number, Set<number>>> {
  const { doc, document, assembly } = store.get();
  if (answeredFor[0] !== document || answeredFor[1] !== assembly) {
    answers.clear();
    answeredFor = [document, assembly];
  }
  const out = new Map<number, Set<number>>();
  if (doc === null) return out;
  const occurrences = searchedOccurrences(query);
  await Promise.all(
    query.criteria.map(async (criterion, index) => {
      const own = ownGeometrySearched(query) ? engineQuery(query.type, criterion) : null;
      const inParts = occurrences.length > 0 ? engineQuery(query.type, criterion, true) : null;
      if (!own && !inParts) return;
      const ids = own ? new Set(await asked(doc, own)) : new Set<number>();
      for (const occurrence of inParts ? occurrences : []) {
        const local = await asked(occurrence.doc, inParts!);
        const bodies = partEntityNames(occurrence.doc)?.bodies ?? [];
        for (const id of local) {
          if (query.type !== "body") ids.add((query.type === "face" ? occurrence.faceBase : occurrence.edgeBase) + id);
          else if (bodies[id - 1]) ids.add(occurrence.faceBase + bodies[id - 1]!.firstFace);
        }
      }
      out.set(index, ids);
    }),
  );
  return out;
}

export async function findObjects(query: ClassQuery): Promise<Candidate[]> {
  return evaluate(query, candidates(query), await engineAnswers(query));
}

const plural = (count: number) => `${count} object${count === 1 ? "" : "s"}`;

/** `componentBodies`: the faces found stand for bodies of components, which the Solid Body filter draws whole. */
export function applyToSelection(found: readonly Target[], action: "select" | "add" | "remove" | "invert", componentBodies = false): void {
  if (componentBodies && store.get().typeFilter !== "body") setTypeFilter("body");
  const selection = applyFound(store.get().selection, found, action, sameTarget);
  replaceSelection(selection, `${plural(selection.length)} selected`);
  if (found.some((target) => target.kind === "component")) drawComponents();
}

/** Select All (Ctrl+A): every shown object the Type Filter lets through; with no filter, the bodies and the top components. */
export function selectAll(): void {
  const shown = (candidate: Candidate) => !candidate.states.includes("hidden") && !candidate.states.includes("suppressed");
  const of = (query: ClassQuery) => ownCandidates(query).filter(shown).map((candidate) => candidate.target);
  const { typeFilter, typeFilters } = store.get();
  const found: Target[] = [];
  for (const filter of typeFilters ?? [typeFilter]) {
    const type = typeFilterClass(filter);
    let more: Target[];
    if (type === null) more = [...of(emptyQuery("body")), ...(store.get().assembly ? of({ ...emptyQuery("component"), depth: 1 }) : [])];
    else if (type === "datum" && filter !== "datum") {
      const wanted = filter === "csys" ? "datumCsys" : filter;
      more = of(emptyQuery("datum")).filter((target) => store.get().document?.features.find((feature) => feature.id === target.id)?.type === wanted);
    } else more = of(emptyQuery(type));
    for (const target of more) if (!found.some((each) => sameTarget(each, target))) found.push(target);
  }
  replaceSelection(found, `${plural(found.length)} selected`);
  if (found.some((target) => target.kind === "component")) drawComponents();
}

export function savedQueries(): SavedClassQuery[] {
  try {
    return readSavedQueries(JSON.parse(localStorage.getItem(SETS_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export function saveQuery(name: string, query: ClassQuery): SavedClassQuery[] {
  const sets = withSavedQuery(savedQueries(), { name, query });
  persist(sets);
  return sets;
}

export function deleteQuery(name: string): SavedClassQuery[] {
  const sets = savedQueries().filter((set) => set.name !== name);
  persist(sets);
  return sets;
}

function persist(sets: SavedClassQuery[]): void {
  try {
    localStorage.setItem(SETS_KEY, JSON.stringify(sets));
  } catch {
    store.set({ status: "The selection sets could not be saved in this browser" });
  }
}

function setContext(): SetContext {
  const { names, document, assembly } = store.get();
  return {
    faces: names?.faces ?? [],
    edges: names?.edges ?? [],
    bodies: (document?.bodies ?? []).map((body) => body.name),
    features: new Set((document?.features ?? []).map((feature) => feature.id)),
    hasComponent: (path) => (assembly ? componentAt(assembly.components, path) !== undefined : false),
  };
}

export const selectionSets = (): SelectionSet[] => store.get().document?.selectionSets ?? [];
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Saves the current selection under `name` with the displayed part, replacing a set of that name. */
export async function saveSelectionSet(name: string): Promise<boolean> {
  const clean = name.trim();
  if (!clean) return store.set({ status: "Type a name for the set" }), false;
  const members = setMembers(store.get().selection, setContext());
  if (members.length === 0) return store.set({ status: "Nothing selected that a set can keep" }), false;
  const replacing = selectionSets().some((set) => sameName(set.name, clean));
  return changeViews((doc) => engine.saveSelectionSet(doc, { name: clean, members }), `${replacing ? "Set replaced" : "Set saved"}: ${clean}, ${plural(members.length)}`, {});
}

/** Selects, adds or removes the objects of a set that the part still has. */
export function applySelectionSet(name: string, action: "select" | "add" | "remove"): void {
  const set = selectionSets().find((each) => sameName(each.name, name));
  if (!set) return;
  const { targets, missing } = setTargets(set.members, setContext());
  applyToSelection(targets, action);
  if (missing > 0) store.set({ status: `${store.get().status}, ${missing} no longer found` });
}

export function renameSelectionSet(name: string, to: string): Promise<boolean> {
  return changeViews((doc) => engine.renameSelectionSet(doc, name, to), `Set renamed ${to.trim()}`, {});
}

export function deleteSelectionSet(name: string): Promise<boolean> {
  return changeViews((doc) => engine.deleteSelectionSet(doc, name), `Set ${name} deleted`, {});
}

/** Up One Level: each selected component gives way to the component that holds it. */
export function upOneLevel(): void {
  const selection = store.get().selection;
  const raised: Target[] = [];
  for (const target of selection) {
    const next: Target = target.kind === "component" && target.path.length > 1 ? { kind: "component", id: target.path.at(-2)!, path: target.path.slice(0, -1) } : target;
    if (!raised.some((each) => sameTarget(each, next))) raised.push(next);
  }
  replaceSelection(raised, `${plural(raised.length)} selected`);
  drawComponents();
}

/** The selected edges of solids, own and of components, as seeds of a chain. */
export const chainSeeds = (selection: readonly Target[]): Target[] => selection.filter((target) => target.kind === "edge" && target.id < WIRE_EDGE);

/** Select Chain: adds to the selection the edges chained to the selected ones, in the displayed part and in each occurrence. */
export async function selectChain(rule: "tangent" | "connected"): Promise<void> {
  const { doc, selection, assembly } = store.get();
  const seeds = chainSeeds(selection);
  if (doc === null || seeds.length === 0) return;
  const groups = new Map<AssemblyOccurrence | null, number[]>();
  for (const seed of seeds) {
    const occurrence = assembly ? occurrenceOf(assembly.occurrences, "edge", seed.id) : null;
    groups.set(occurrence, [...(groups.get(occurrence) ?? []), occurrence ? seed.id - occurrence.edgeBase : seed.id]);
  }
  const chained: Target[] = [];
  try {
    for (const [occurrence, edges] of groups) {
      const answer = await engine.selectChain({ doc: occurrence ? occurrence.doc : doc, edges, rule });
      for (const id of answer.ids) chained.push({ kind: "edge", id: (occurrence?.edgeBase ?? 0) + id });
    }
  } catch (error) {
    store.set({ status: `Select Chain: ${error instanceof Error ? error.message : String(error)}` });
    return;
  }
  applyToSelection(chained, "add");
}

/** Replaces the attributes of the user of the displayed part, one step of undo. */
export function setPartAttributes(attributes: UserAttributes): Promise<boolean> {
  return changeViews((doc) => engine.setDocAttributes(doc, attributes), "Attributes changed", {});
}
