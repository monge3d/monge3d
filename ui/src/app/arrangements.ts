// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent, AssemblyOccurrence, AssemblyState, ArrangementsAndSets, Mesh, ReferenceSetChanges, ReferenceSetMembers, ReferenceSetName } from "../engine/types";
import { engine, refresh, run } from "./controller";
import { arrangementDeleteProblem, automaticSetLock, meshOfBodies, MODEL_HOLDS_BODIES, narrows, nextArrangementName, referenceSetEntries, referenceSetNameProblem, type ArrangementsDialog, type ReferenceSetsDialog } from "./referenceSetsModel";
import { store, type MenuItem } from "./store";

/** What `assembly.state` carries beside the tree, read from the state the displayed assembly already has. */
export type AssemblyWithSets = AssemblyState & Partial<ArrangementsAndSets>;

export const assemblySets = (): AssemblyWithSets | null => store.get().assembly as AssemblyWithSets | null;

/** The arrangements and the reference sets of each part placed, by its document, for the menus of its components. */
const partSets = new Map<number, ArrangementsAndSets>();

/** The sets last read of each part, and the revision of the part then. */
const setsRead = new Map<number, { revision: number; sets: ArrangementsAndSets }>();

/** Reads the sets of every part placed in the displayed assembly, at any depth; with `reuse`, not for a part read at the same revision. */
export async function loadPartSets(state: AssemblyState | null, reuse = false): Promise<void> {
  partSets.clear();
  const revisions = new Map((state?.parts ?? []).map((part) => [part.doc, part.revision]));
  const docs = new Set<number>();
  const walk = (components: readonly AssemblyComponent[]) => {
    for (const each of components) {
      if (each.loaded && each.doc !== 0) docs.add(each.doc);
      walk(each.children);
    }
  };
  walk(state?.components ?? []);
  for (const doc of docs) {
    const revision = revisions.get(doc);
    const kept = setsRead.get(doc);
    if (reuse && kept && kept.revision === revision) {
      partSets.set(doc, kept.sets);
      continue;
    }
    try {
      const sets = await engine.arrangementsAndSets(doc);
      partSets.set(doc, sets);
      if (revision === undefined) setsRead.delete(doc);
      else setsRead.set(doc, { revision, sets });
    } catch {
      // A part the engine cannot answer for keeps only Model, Entire Part and Empty in its menu.
    }
  }
}

// --- drawing ---------------------------------------------------------------------------

/**
 * Meshes narrowed to the bodies a reference set holds, under keys below zero so that they never
 * meet a document in the map of parts the viewport draws from. Kept while the source mesh is the
 * same object, so that the viewport does not build them again at each redraw.
 */
const narrowed = new Map<string, { key: number; source: Mesh; mesh: Mesh }>();
let nextKey = -1;

/** The key of the mesh an occurrence is drawn from: its part's, or the part of it its reference set holds, added to `parts`. */
export function shownMesh(occurrence: Pick<AssemblyOccurrence, "doc" | "bodies">, parts: Map<number, Mesh>): number {
  const source = parts.get(occurrence.doc);
  if (!source || !narrows(occurrence.bodies, source.bodyRanges.length / 4)) return occurrence.doc;
  const id = `${occurrence.doc}:${occurrence.bodies.join(",")}`;
  let held = narrowed.get(id);
  if (!held || held.source !== source) {
    held = { key: held?.key ?? nextKey--, source, mesh: meshOfBodies(source, occurrence.bodies) };
    narrowed.set(id, held);
  }
  parts.set(held.key, held.mesh);
  return held.key;
}

// --- the menu of a component -------------------------------------------------------------

function change(action: (doc: number) => Promise<unknown>, status: string): void {
  void run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    await action(doc);
    await refresh();
    store.set({ status });
  });
}

export function replaceReferenceSet(component: AssemblyComponent, choice: string | number, label: string): void {
  change((doc) => engine.updateComponent(doc, component.id, { referenceSet: choice }), `${component.name || component.partName} shows ${label}`);
}

/** The sets a component may show, the one it shows checked: the cascade of Replace Reference Set and the list of the navigator's column. */
export function referenceSetChoices(component: AssemblyComponent): MenuItem[] {
  const entries = referenceSetEntries(partSets.get(component.doc)?.referenceSets ?? [], component.referenceSet, component.referenceSetId);
  return entries.map((entry) => ({ label: entry.label, checked: entry.current, action: () => replaceReferenceSet(component, entry.choice, entry.label) }));
}

/** Replace Reference Set, Individually Positioned and, for a subassembly, Used Arrangement. */
export function componentSetItems(component: AssemblyComponent): MenuItem[] {
  const sets = partSets.get(component.doc);
  const items: MenuItem[] = [
    {
      label: "Replace Display Set",
      disabled: !component.loaded,
      ...(component.loaded ? { children: referenceSetChoices(component) } : {}),
    },
    {
      label: "Individually Positioned",
      checked: component.individuallyPositioned === true,
      action: () => change((doc) => engine.updateComponent(doc, component.id, { individuallyPositioned: !component.individuallyPositioned }), `${component.name} ${component.individuallyPositioned ? "placed the same in every arrangement" : "positioned by arrangement"}`),
    },
  ];
  if (component.children.length > 0 && sets && sets.arrangements.length > 0) {
    const chosen = component.arrangement ?? null;
    items.push({
      label: "Used Arrangement",
      children: [
        { label: "Default", checked: chosen === null, action: () => change((doc) => engine.updateComponent(doc, component.id, { arrangement: null }), `${component.name} shows the default arrangement of its part`) },
        ...sets.arrangements.map((each) => ({ label: each.name, checked: chosen === each.id, action: () => change((doc) => engine.updateComponent(doc, component.id, { arrangement: each.id }), `${component.name} shows ${each.name}`) })),
      ],
    });
  }
  return items;
}

// --- the active arrangement ----------------------------------------------------------------

export function switchArrangement(id: number): void {
  const name = assemblySets()?.arrangements?.find((each) => each.id === id)?.name ?? `Arrangement ${id}`;
  void run(async () => {
    const { doc } = store.get();
    if (doc === null) return;
    await engine.useArrangement(doc, id);
    await refresh();
    await reloadDialog();
    store.set({ status: `${name} in use` });
  });
}

// --- the dialogs --------------------------------------------------------------------------

const referenceSetsDialog = (): ReferenceSetsDialog | null => (store.get().setsDialog?.kind === "referenceSets" ? (store.get().setsDialog as ReferenceSetsDialog) : null);
const arrangementsDialog = (): ArrangementsDialog | null => (store.get().setsDialog?.kind === "arrangements" ? (store.get().setsDialog as ArrangementsDialog) : null);

/** Reads again what the open dialog lists, from its part. */
async function reloadDialog(): Promise<void> {
  const open = store.get().setsDialog;
  if (!open) return;
  const sets = await engine.arrangementsAndSets(open.doc);
  const now = store.get().setsDialog;
  if (now?.kind === "referenceSets") {
    const selected = typeof now.selected === "string" || sets.referenceSets.some((set) => set.id === now.selected) ? now.selected : null;
    store.set({ setsDialog: { ...now, sets: sets.referenceSets, current: sets.currentReferenceSet, model: sets.modelSet, selected } });
  } else if (now?.kind === "arrangements") {
    store.set({ setsDialog: { ...now, arrangements: sets.arrangements } });
  }
}

export function openReferenceSets(): void {
  const { doc } = store.get();
  if (doc === null) return;
  void run(async () => {
    const sets = await engine.arrangementsAndSets(doc);
    store.set({ setsDialog: { kind: "referenceSets", doc, sets: sets.referenceSets, current: sets.currentReferenceSet, model: sets.modelSet, selected: null, name: "", error: "" }, menu: null });
  });
}

export function openArrangements(): void {
  const { doc } = store.get();
  if (doc === null) return;
  void run(async () => {
    const sets = await engine.arrangementsAndSets(doc);
    store.set({ setsDialog: { kind: "arrangements", doc, arrangements: sets.arrangements, selected: sets.activeArrangement, renaming: null, error: "" }, menu: null });
  });
}

export const closeSetsDialog = () => store.set({ setsDialog: null });

/** Chooses the set whose objects the dialog lists; one every part has leaves the name field to a new set. */
export function selectReferenceSet(id: number | ReferenceSetName | null): void {
  const open = referenceSetsDialog();
  if (!open) return;
  store.set({ setsDialog: { ...open, selected: id, name: typeof id === "number" ? (open.sets.find((set) => set.id === id)?.name ?? "") : "", error: "" } });
}

export const typeReferenceSetName = (name: string) => {
  const open = referenceSetsDialog();
  if (open) store.set({ setsDialog: { ...open, name, error: "" } });
};

/** A request of the dialog: on failure the engine's reason is shown in it; on success the part and the dialog are read again. */
function dialogRequest(action: (doc: number) => Promise<unknown>, status: string): void {
  const open = store.get().setsDialog;
  if (!open) return;
  void run(async () => {
    try {
      await action(open.doc);
    } catch (error) {
      const now = store.get().setsDialog;
      if (now) store.set({ setsDialog: { ...now, error: error instanceof Error ? error.message : String(error) } });
      return;
    }
    await refresh();
    await reloadDialog();
    store.set({ status });
  });
}

/** Add New Reference Set: named from the field, holding what is selected in the graphics window. */
export function addReferenceSet(): void {
  const open = referenceSetsDialog();
  if (!open) return;
  const name = open.name.trim() || `REFERENCE_SET${open.sets.length + 1}`;
  const problem = referenceSetNameProblem(name, open.sets, null);
  if (problem) return store.set({ setsDialog: { ...open, error: problem } });
  void run(async () => {
    let id: number;
    try {
      id = await engine.createReferenceSet(open.doc, { name, ...selectedMembers() });
    } catch (error) {
      store.set({ setsDialog: { ...open, error: error instanceof Error ? error.message : String(error) } });
      return;
    }
    await refresh();
    store.set({ setsDialog: { ...open, selected: id, name, error: "" } });
    await reloadDialog();
    store.set({ status: `Reference set ${name} added` });
  });
}

export function renameReferenceSet(): void {
  const open = referenceSetsDialog();
  if (!open || typeof open.selected !== "number") return;
  const problem = referenceSetNameProblem(open.name, open.sets, open.selected);
  if (problem) return store.set({ setsDialog: { ...open, error: problem } });
  const id = open.selected;
  dialogRequest((doc) => engine.updateReferenceSet(doc, id, { name: open.name.trim() }), `Reference set renamed ${open.name.trim()}`);
}

export function updateReferenceSet(changes: ReferenceSetChanges, status: string): void {
  const open = referenceSetsDialog();
  if (!open || open.selected === null) return;
  const id = open.selected;
  if (id === "entire" || id === "empty") return store.set({ setsDialog: { ...open, error: automaticSetLock(id) } });
  dialogRequest((doc) => engine.updateReferenceSet(doc, id, changes), status);
}

export function removeReferenceSet(): void {
  const open = referenceSetsDialog();
  if (!open || typeof open.selected !== "number") return;
  const id = open.selected;
  const name = open.sets.find((set) => set.id === id)?.name ?? "";
  dialogRequest((doc) => engine.removeReferenceSet(doc, id), `Reference set ${name} removed`);
}

export function setCurrentReferenceSet(): void {
  const open = referenceSetsDialog();
  if (!open || typeof open.selected === "string") return;
  const id = open.selected;
  dialogRequest((doc) => engine.setCurrentReferenceSet(doc, id), id === null ? "No current display set" : `${open.sets.find((set) => set.id === id)?.name} is the current display set`);
}

/** The bodies, features and components selected in the graphics window or the navigators, as a set names them. */
export function selectedMembers(): { bodies: string[]; features: number[]; components: number[] } {
  const { selection, names, document } = store.get();
  const bodies = new Set<string>();
  const features = new Set<number>();
  const components = new Set<number>();
  for (const target of selection) {
    if (target.kind === "body") {
      const name = names?.bodies[target.id - 1]?.name;
      if (name) bodies.add(name);
    } else if (target.kind === "face") {
      const body = document?.bodies.find((each) => target.id >= each.firstFace && target.id < each.firstFace + each.faceCount);
      if (body) bodies.add(body.name);
    } else if (target.kind === "feature") {
      const madeBodies = document?.bodies.filter((each) => each.feature === target.id) ?? [];
      if (madeBodies.length > 0) for (const each of madeBodies) bodies.add(each.name);
      else features.add(target.id);
    } else if (target.kind === "component" && target.path.length === 1) components.add(target.id);
  }
  return { bodies: [...bodies], features: [...features], components: [...components] };
}

export function addSelectedObjects(remove: boolean): void {
  const open = referenceSetsDialog();
  const selected = selectedMembers();
  const members: ReferenceSetMembers = open?.selected === "model" ? { bodies: selected.bodies, components: selected.components } : selected;
  if ((members.bodies?.length ?? 0) + (members.features?.length ?? 0) + (members.components?.length ?? 0) === 0) {
    const reason = open?.selected === "model" && selected.features.length > 0 ? MODEL_HOLDS_BODIES : "Nothing selected";
    if (open) store.set({ setsDialog: { ...open, error: reason } });
    return;
  }
  updateReferenceSet(remove ? { remove: members } : { add: members }, remove ? "Objects removed from the display set" : "Objects added to the display set");
}

// Arrangements

export function selectArrangement(id: number): void {
  const open = arrangementsDialog();
  if (open) store.set({ setsDialog: { ...open, selected: id, renaming: null, error: "" } });
}

export function newArrangement(copy: boolean): void {
  const open = arrangementsDialog();
  if (!open) return;
  const from = copy ? (open.selected ?? undefined) : undefined;
  const base = copy ? (open.arrangements.find((each) => each.id === from)?.name ?? "Arrangement") : "Arrangement";
  const name = copy ? nextArrangementName(open.arrangements, `${base} copy`) : nextArrangementName(open.arrangements);
  void run(async () => {
    let id: number;
    try {
      id = await engine.createArrangement(open.doc, { name, ...(from === undefined ? {} : { from }) });
    } catch (error) {
      store.set({ setsDialog: { ...open, error: error instanceof Error ? error.message : String(error) } });
      return;
    }
    await refresh();
    store.set({ setsDialog: { ...open, selected: id, renaming: null, error: "" } });
    await reloadDialog();
    store.set({ status: `${name} created` });
  });
}

export function deleteArrangement(): void {
  const open = arrangementsDialog();
  if (!open || open.selected === null) return;
  const problem = arrangementDeleteProblem(open.arrangements, open.selected);
  if (problem) return store.set({ setsDialog: { ...open, error: problem } });
  const id = open.selected;
  const name = open.arrangements.find((each) => each.id === id)?.name ?? "";
  store.set({ setsDialog: { ...open, selected: open.arrangements.find((each) => each.active)?.id ?? null } });
  dialogRequest((doc) => engine.removeArrangement(doc, id), `${name} deleted`);
}

export function renameArrangement(id: number, name: string): void {
  const open = arrangementsDialog();
  if (!open) return;
  store.set({ setsDialog: { ...open, renaming: null } });
  const wanted = name.trim();
  if (!wanted || open.arrangements.find((each) => each.id === id)?.name === wanted) return;
  dialogRequest((doc) => engine.renameArrangement(doc, id, wanted), `Arrangement renamed ${wanted}`);
}

export const startRenameArrangement = () => {
  const open = arrangementsDialog();
  if (open && open.selected !== null) store.set({ setsDialog: { ...open, renaming: open.selected, error: "" } });
};

export function setDefaultArrangement(): void {
  const open = arrangementsDialog();
  if (!open || open.selected === null) return;
  const id = open.selected;
  dialogRequest((doc) => engine.setDefaultArrangement(doc, id), `${open.arrangements.find((each) => each.id === id)?.name} is the default arrangement`);
}

export function applySelectedArrangement(): void {
  const open = arrangementsDialog();
  if (open?.selected != null) switchArrangement(open.selected);
}
