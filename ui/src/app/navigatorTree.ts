// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent } from "../engine/types";
import type { NavigatorRow } from "./assemblyModel";
import { samePath } from "./quickPickModel";
import type { Target } from "./store";

/**
 * Which subassemblies of the Assembly Navigator are open and which groups of identical siblings are packed,
 * per displayed document. A subassembly is open when its path is in `open`, so by default the displayed
 * assembly shows its own components and every subassembly below is closed. A group is packed when the
 * mode of the document (Pack All, the default, or Unpack All) says so, unless its key is in `toggled`.
 *
 * A document is known by the identity of its part, which its file keeps, so the state survives a reload of
 * the page; a document known only by its number in the session is kept for the session. The browser stores
 * it as a convenience of the viewer: storage refused or full only loses it.
 */
export type TreeDoc = string | number | null;

interface DocTree {
  open: Set<string>;
  toggled: Set<string>;
  unpacked: boolean;
}

type Stored = Record<string, { open?: unknown; toggled?: unknown; unpacked?: unknown } | null>;

const STORAGE_KEY = "monge3d.assemblyNavigatorTree";
/** The documents kept in storage, the most recently changed last; older ones are dropped. */
export const KEPT_DOCUMENTS = 50;

const trees = new Map<string, DocTree>();
/** The documents changed by this page since it last wrote: another tab's documents are not written back over. */
const dirty = new Set<string>();
/** Groups unpacked for as long as the selection needs their rows; never stored. */
const revealed = new Map<string, Set<string>>();
let storage: Pick<Storage, "getItem" | "setItem"> | null = null;
const listeners = new Set<() => void>();
let version = 0;

const pathKey = (path: readonly number[]): string => path.join("/");
const docKey = (doc: TreeDoc): string => (typeof doc === "string" ? `part:${doc}` : `doc:${doc}`);
const isKept = (key: string): boolean => key.startsWith("part:");
const isEmpty = (value: DocTree): boolean => value.open.size === 0 && value.toggled.size === 0 && !value.unpacked;

/** The state of `doc`, which this write makes the most recently changed. */
function touched(doc: TreeDoc): DocTree {
  const key = docKey(doc);
  const found = trees.get(key) ?? { open: new Set<string>(), toggled: new Set<string>(), unpacked: false };
  trees.delete(key);
  trees.set(key, found);
  dirty.add(key);
  return found;
}

function readStored(source: Pick<Storage, "getItem"> | null): Stored {
  try {
    const kept = JSON.parse(source?.getItem(STORAGE_KEY) ?? "null") as { documents?: unknown } | null;
    return kept && typeof kept.documents === "object" && kept.documents !== null ? (kept.documents as Stored) : {};
  } catch {
    return {};
  }
}

/** Reads the kept state from `source`, replacing what the session held; `attachStorage(null)` forgets everything. */
export function attachStorage(source: Pick<Storage, "getItem" | "setItem"> | null): void {
  storage = source;
  trees.clear();
  dirty.clear();
  revealed.clear();
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : []);
  for (const [key, value] of Object.entries(readStored(source))) if (isKept(key) && value && typeof value === "object") trees.set(key, { open: new Set(strings(value.open)), toggled: new Set(strings(value.toggled)), unpacked: value.unpacked === true });
  changed(false);
}

/** Writes the documents this page changed over what the store holds now, so that two tabs lose one part's state at worst. */
function persist(): void {
  if (!storage || dirty.size === 0) return;
  const documents = readStored(storage);
  for (const key of dirty) {
    const value = trees.get(key);
    delete documents[key];
    if (value && isKept(key) && !isEmpty(value)) documents[key] = { open: [...value.open], toggled: [...value.toggled], unpacked: value.unpacked };
  }
  const kept = Object.fromEntries(Object.entries(documents).slice(-KEPT_DOCUMENTS));
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ documents: kept }));
    dirty.clear();
    for (const key of [...trees.keys()]) if (isKept(key) && !(key in kept)) trees.delete(key);
  } catch {
    // Full or refused: the state stays for the session.
  }
}

function safeStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function subscribeTree(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const treeVersion = (): number => version;

function changed(save = true): void {
  if (save) persist();
  version++;
  listeners.forEach((listener) => listener());
}

export function openPaths(doc: TreeDoc): ReadonlySet<string> {
  return trees.get(docKey(doc))?.open ?? new Set();
}

export const isOpen = (set: ReadonlySet<string>, path: readonly number[]): boolean => set.has(pathKey(path));

/** The rows whose every ancestor is open: closed subassemblies leave no row, so none is rendered. */
export function visibleRows<Row extends NavigatorRow>(rows: readonly Row[], set: ReadonlySet<string>): Row[] {
  const shown: Row[] = [];
  let hiddenBelow = -1;
  for (const row of rows) {
    if (hiddenBelow >= 0 && row.depth > hiddenBelow) continue;
    hiddenBelow = -1;
    shown.push(row);
    if (row.component.children.length > 0 && !set.has(pathKey(row.component.path))) hiddenBelow = row.depth;
  }
  return shown;
}

export function setOpen(doc: TreeDoc, path: readonly number[], value: boolean): void {
  if (value === openPaths(doc).has(pathKey(path))) return;
  const set = new Set(openPaths(doc));
  if (value) set.add(pathKey(path));
  else set.delete(pathKey(path));
  touched(doc).open = set;
  changed();
}

/** Opens every ancestor of the path; true when something opened. */
export function openAncestors(doc: TreeDoc, path: readonly number[]): boolean {
  const set = new Set(openPaths(doc));
  const before = set.size;
  for (let length = 1; length < path.length; length++) set.add(pathKey(path.slice(0, length)));
  if (set.size === before) return false;
  touched(doc).open = set;
  changed();
  return true;
}

export function expandAll(doc: TreeDoc, components: readonly AssemblyComponent[]): void {
  const set = new Set<string>();
  const walk = (list: readonly AssemblyComponent[]) =>
    list.forEach((component) => {
      if (component.children.length === 0) return;
      set.add(pathKey(component.path));
      walk(component.children);
    });
  walk(components);
  touched(doc).open = set;
  changed();
}

export function collapseAll(doc: TreeDoc): void {
  touched(doc).open = new Set();
  changed();
}

/** Where Left and Right take the selected row: toggling a subassembly, else moving to its first child or its parent. */
export type TreeMove = { kind: "open" | "close" | "select"; path: readonly number[] } | null;

export function keyMove(key: "ArrowLeft" | "ArrowRight", rows: readonly TreeRow[], index: number, set: ReadonlySet<string>): TreeMove {
  const row = rows[index];
  if (!row) return null;
  const parent = row.component.path.slice(0, -1);
  const hasChildren = row.component.children.length > 0 && !row.members;
  const opened = set.has(pathKey(row.component.path));
  if (key === "ArrowRight") {
    if (!hasChildren) return null;
    return opened ? { kind: "select", path: row.component.children[0]!.path } : { kind: "open", path: row.component.path };
  }
  if (hasChildren && opened) return { kind: "close", path: row.component.path };
  return parent.length > 0 ? { kind: "select", path: parent } : null;
}

/** Siblings are identical, and packed together, when they use the same part with the same reference set. */
export const packKey = (component: Pick<AssemblyComponent, "path" | "part" | "referenceSet" | "deform">): string =>
  `${pathKey(component.path.slice(0, -1))}|${component.part}|${component.referenceSet}${component.deform ? `|${JSON.stringify(component.deform)}` : ""}`;

/** A row of the tree. In a group of identical siblings `siblings` lists them all in the order shown; `members` is set when the row stands for them. */
export interface TreeRow extends NavigatorRow {
  siblings?: readonly AssemblyComponent[];
  members?: readonly AssemblyComponent[];
}

/** Whether Unpack All is the mode of the document. */
export const unpackedByDefault = (doc: TreeDoc): boolean => trees.get(docKey(doc))?.unpacked ?? false;

const packedInStorage = (doc: TreeDoc, key: string): boolean => (trees.get(docKey(doc))?.toggled.has(key) ?? false) === unpackedByDefault(doc);

export function isPacked(doc: TreeDoc, key: string): boolean {
  return !revealed.get(docKey(doc))?.has(key) && packedInStorage(doc, key);
}

/**
 * Packs the rows: of each group of two or more identical siblings that `packed` says is packed, the first row
 * shown stands for the group, with no row below it; the others leave no row. One pass over the rows.
 */
export function packRows(rows: readonly NavigatorRow[], packed: (key: string) => boolean): TreeRow[] {
  const groups = new Map<string, AssemblyComponent[]>();
  const keys = new Map<AssemblyComponent, string>();
  for (const { component } of rows) {
    const key = packKey(component);
    keys.set(component, key);
    const group = groups.get(key);
    if (group) group.push(component);
    else groups.set(key, [component]);
  }
  const shown: TreeRow[] = [];
  let hiddenBelow = -1;
  for (const row of rows) {
    if (hiddenBelow >= 0 && row.depth > hiddenBelow) continue;
    hiddenBelow = -1;
    const key = keys.get(row.component)!;
    const siblings = groups.get(key)!;
    if (siblings.length < 2) {
      shown.push(row);
    } else if (!packed(key)) {
      shown.push({ ...row, siblings });
    } else {
      hiddenBelow = row.depth;
      if (siblings[0] === row.component) shown.push({ ...row, siblings, members: siblings });
    }
  }
  return shown;
}

export function setPacked(doc: TreeDoc, key: string, packed: boolean): void {
  if (packedInStorage(doc, key) === packed) {
    if (packed && revealed.get(docKey(doc))?.delete(key)) changed(false);
    return;
  }
  const toggled = new Set(trees.get(docKey(doc))?.toggled ?? []);
  if (toggled.has(key)) toggled.delete(key);
  else toggled.add(key);
  touched(doc).toggled = toggled;
  changed();
}

/** Pack All and Unpack All of one displayed assembly: its mode, and every change made by hand to its groups forgotten. */
export function packAll(doc: TreeDoc, packed: boolean): void {
  const tree = touched(doc);
  tree.unpacked = !packed;
  tree.toggled = new Set();
  revealed.delete(docKey(doc));
  changed();
}

/**
 * Unpacks, for as long as the selection stays, the packed groups whose rows it needs: those above a selected
 * component, and those a selected row of which was already shown unpacked this way. Nothing is stored, as the
 * selection of a bolt in the graphics window is no wish to see its whole group unpacked later. True when something changed.
 */
export function revealSelection(doc: TreeDoc, components: readonly AssemblyComponent[], selection: readonly (readonly number[])[]): boolean {
  const key = docKey(doc);
  const before = revealed.get(key) ?? new Set<string>();
  const next = new Set<string>();
  const levels = new Map<string, Map<number, { key: string; size: number }>>();
  const level = (parent: readonly number[]) => {
    const id = pathKey(parent);
    let found = levels.get(id);
    if (!found) {
      let list = components;
      for (const step of parent) list = list.find((each) => each.id === step)?.children ?? [];
      const sizes = new Map<string, number>();
      for (const each of list) sizes.set(packKey(each), (sizes.get(packKey(each)) ?? 0) + 1);
      found = new Map(list.map((each) => [each.id, { key: packKey(each), size: sizes.get(packKey(each))! }]));
      levels.set(id, found);
    }
    return found;
  };
  for (const path of selection)
    for (let length = 1; length <= path.length; length++) {
      const group = level(path.slice(0, length - 1)).get(path[length - 1]!);
      if (group && group.size > 1 && packedInStorage(doc, group.key) && (length < path.length || before.has(group.key))) next.add(group.key);
    }
  if (next.size === before.size && [...next].every((each) => before.has(each))) return false;
  if (next.size === 0) revealed.delete(key);
  else revealed.set(key, next);
  changed(false);
  return true;
}

/** A document known by its number gets the identity of its part, which an empty assembly lacks until it holds a component: its state goes with it. */
export function adoptIdentity(number: number, identity: string): void {
  const from = docKey(number);
  const found = trees.get(from);
  if (!found || trees.has(docKey(identity))) return;
  trees.delete(from);
  trees.set(docKey(identity), found);
  dirty.add(docKey(identity));
  changed();
}

/** The selection after a click on a packed row: all its components, or with Ctrl all of them added, or taken out when every one was held. */
export function selectionWithGroup(selection: readonly Target[], paths: readonly (readonly number[])[], toggle: boolean): Target[] {
  const among = (target: Target) => target.kind === "component" && paths.some((path) => samePath(target.path, path));
  const others = selection.filter((target) => !among(target));
  const targets: Target[] = paths.map((path) => ({ kind: "component", id: path[path.length - 1]!, path: [...path] }));
  if (!toggle) return targets;
  return selection.length - others.length === paths.length ? others : [...others, ...targets];
}

attachStorage(safeStorage());

/** Whether the Part Navigator lists the components of the DCS: the choice made with its arrow, else only while the DCS is selected. */
export const dcsComponentsShown = (chosen: boolean | null, selected: boolean): boolean => chosen ?? selected;
