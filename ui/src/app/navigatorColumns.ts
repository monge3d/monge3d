// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent, AssemblyPart, ComponentPosition } from "../engine/types";
import type { NavigatorRow } from "./assemblyModel";

/** The columns of the Assembly Navigator after the name, in their order. */
export type NavigatorColumn = "info" | "modified" | "position" | "referenceSet" | "count" | "partName" | "representation" | "loadState";

export interface ColumnSpec {
  id: NavigatorColumn;
  label: string;
  /** What the header shows: the label when it fits the column. */
  header: string;
  width: number;
  shown: boolean;
}

export const NAVIGATOR_COLUMNS: readonly ColumnSpec[] = [
  { id: "info", label: "Info", header: "Info", width: 24, shown: true },
  { id: "modified", label: "Modified", header: "Mod", width: 24, shown: true },
  { id: "position", label: "Position", header: "Pos", width: 30, shown: true },
  { id: "referenceSet", label: "Display Set", header: "Set", width: 44, shown: false },
  { id: "count", label: "Count", header: "Count", width: 32, shown: false },
  { id: "partName", label: "Part Name", header: "Part", width: 56, shown: false },
  { id: "representation", label: "Representation", header: "Rep", width: 30, shown: false },
  { id: "loadState", label: "Load State", header: "Load", width: 30, shown: false },
];

const COLUMNS_KEY = "monge3d.assemblyNavigatorColumns";

/** The columns shown, read from the viewer's browser; the default set when nothing usable is kept. */
export function storedColumns(storage: Pick<Storage, "getItem"> | null = safeStorage()): NavigatorColumn[] {
  const fallback = NAVIGATOR_COLUMNS.filter((column) => column.shown).map((column) => column.id);
  try {
    const kept: unknown = JSON.parse(storage?.getItem(COLUMNS_KEY) ?? "null");
    if (!Array.isArray(kept)) return fallback;
    const ids: readonly unknown[] = NAVIGATOR_COLUMNS.map((column) => column.id);
    const known = [...new Set(kept)].filter((id): id is NavigatorColumn => ids.includes(id));
    // An empty list is a choice to show no column; a list of ids no longer known is not.
    return known.length > 0 || kept.length === 0 ? known : fallback;
  } catch {
    return fallback;
  }
}

/** The columns with `id` moved one place toward the start (-1) or the end (1); unchanged at either end. */
export function movedColumn(columns: readonly NavigatorColumn[], id: NavigatorColumn, direction: -1 | 1): NavigatorColumn[] {
  const at = columns.indexOf(id);
  const to = at + direction;
  const next = [...columns];
  if (at < 0 || to < 0 || to >= next.length) return next;
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}

/** The columns with `id` shown after those already shown, or hidden. */
export function toggledColumn(columns: readonly NavigatorColumn[], id: NavigatorColumn): NavigatorColumn[] {
  return columns.includes(id) ? columns.filter((each) => each !== id) : [...columns, id];
}

export function keepColumns(columns: readonly NavigatorColumn[], storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  keep(COLUMNS_KEY, columns, storage);
}

const VIEW_KEY = "monge3d.assemblyNavigatorView";

/** How the viewer last sorted the tree and whether the Constraints folder was shown. */
export interface NavigatorView {
  sort: NavigatorSort | null;
  includeConstraints: boolean;
  /** Suppressed components are listed, dimmed; off, they are left out of the tree. */
  includeSuppressed: boolean;
}

export function storedView(storage: Pick<Storage, "getItem"> | null = safeStorage()): NavigatorView {
  const view: NavigatorView = { sort: null, includeConstraints: true, includeSuppressed: true };
  try {
    const kept = JSON.parse(storage?.getItem(VIEW_KEY) ?? "null") as { sort?: { column?: unknown; descending?: unknown } | null; includeConstraints?: unknown; includeSuppressed?: unknown } | null;
    if (!kept || typeof kept !== "object") return view;
    const column = kept.sort?.column;
    if (column === "name" || NAVIGATOR_COLUMNS.some((each) => each.id === column)) view.sort = { column: column as NavigatorSort["column"], descending: kept.sort?.descending === true };
    if (kept.includeConstraints === false) view.includeConstraints = false;
    if (kept.includeSuppressed === false) view.includeSuppressed = false;
    return view;
  } catch {
    return view;
  }
}

export function keepView(view: NavigatorView, storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  keep(VIEW_KEY, view, storage);
}

function keep(key: string, value: unknown, storage: Pick<Storage, "setItem"> | null): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // A private window or blocked site data: the choice lasts for the visit.
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** What the columns tell of a part of the session, as the assembly state gives it. */
export interface PartFacts {
  modified: boolean;
  /** Expressions of other parts it reads and geometry it links from other parts. */
  links: number;
  /** Why a link or an expression of another part holds a value read before. */
  outOfDate: string[];
  loadState?: "lightweight" | "exact";
}

/** The facts of each part of the assembly state, by document. */
export function factsOfParts(parts: readonly Pick<AssemblyPart, "doc" | "saved" | "links" | "outOfDate" | "loadState">[]): Map<number, PartFacts> {
  return new Map(parts.map((part) => [part.doc, { modified: part.saved === false, links: part.links ?? 0, outOfDate: part.outOfDate ?? [], loadState: part.loadState ?? "exact" }]));
}

/** How the geometry of a component is built and shown: its history replayed, or its facets only. */
export type Representation = "lightweight" | "exact" | "mixed";

/** How much of a part is loaded: Fully (history replayed), Minimally (facets only), Partially (some of what is below left out), Not Loaded. */
export type LoadState = "full" | "minimal" | "partial" | "notLoaded";

/** What the representation and the load state of a component are worked out from; an `AssemblyComponent` is one. */
export interface LoadTree {
  doc: number;
  loaded: boolean;
  children: readonly LoadTree[];
}

type Facts = ReadonlyMap<number, Pick<PartFacts, "loadState">>;

/** The representation of a component: that of its part, or for a subassembly that of the loaded parts under it, "mixed" when they differ; null when nothing is loaded. */
export function componentRepresentation(component: LoadTree, facts: Facts): Representation | null {
  if (!component.loaded) return null;
  if (component.children.length === 0) return facts.get(component.doc)?.loadState ?? "exact";
  const below = new Set(component.children.map((child) => componentRepresentation(child, facts)));
  below.delete(null);
  return below.size === 0 ? null : below.size === 1 ? [...below][0]! : "mixed";
}

/**
 * The load state of a component: that of its part, or for a subassembly Partially Loaded when a component
 * under it is not loaded or is itself partial, or when full and minimal parts are mixed.
 */
export function componentLoadState(component: LoadTree, facts: Facts): LoadState {
  if (!component.loaded) return "notLoaded";
  if (component.children.length === 0) return facts.get(component.doc)?.loadState === "lightweight" ? "minimal" : "full";
  const below = new Set(component.children.map((child) => componentLoadState(child, facts)));
  return below.size === 1 && !below.has("notLoaded") && !below.has("partial") ? [...below][0]! : "partial";
}

/** The documents of the parts a component shows, itself or those under it: what Show Exact and Show Lightweight act on. */
export function partsOfComponent(component: LoadTree): number[] {
  if (!component.loaded) return [];
  if (component.children.length === 0) return component.doc !== 0 ? [component.doc] : [];
  return [...new Set(component.children.flatMap(partsOfComponent))];
}

/** The parts several components show, and which of Show Exact and Show Lightweight would change one of them. */
export function loadStateTargets(components: readonly LoadTree[], facts: ReadonlyMap<number, Pick<PartFacts, "loadState">>): { docs: number[]; toExact: boolean; toLightweight: boolean } {
  const docs = [...new Set(components.flatMap(partsOfComponent))];
  const states = new Set(docs.map((doc) => facts.get(doc)?.loadState ?? "exact"));
  return { docs, toExact: states.has("lightweight"), toLightweight: states.has("exact") };
}

export const REPRESENTATION_LABELS: Record<Representation, string> = { lightweight: "Lightweight", exact: "Exact", mixed: "Mixed" };
export const REPRESENTATION_ICONS = { lightweight: "loadLightweight", exact: "loadExact", mixed: "loadMixed" } as const satisfies Record<Representation, string>;
export const LOAD_STATE_LABELS: Record<LoadState, string> = { full: "Fully Loaded", minimal: "Minimally Loaded", partial: "Partially Loaded", notLoaded: "Not Loaded" };
export const LOAD_STATE_MARKS: Record<LoadState, string> = { full: "\u25CF", minimal: "\u25D4", partial: "\u25D1", notLoaded: "\u25CB" };

export interface InfoMark {
  kind: "referenceOnly" | "links" | "outOfDate";
  mark: string;
  title: string;
}

export function infoMarks(component: Pick<AssemblyComponent, "referenceOnly">, facts: PartFacts | undefined): InfoMark[] {
  const marks: InfoMark[] = [];
  if (component.referenceOnly) marks.push({ kind: "referenceOnly", mark: "R", title: "Reference Only: left out of parts lists" });
  if (facts && facts.outOfDate.length > 0) marks.push({ kind: "outOfDate", mark: "!", title: `Out of date: ${facts.outOfDate.join("; ")}` });
  else if (facts && facts.links > 0) marks.push({ kind: "links", mark: "⇄", title: facts.links === 1 ? "Interpart link" : `Interpart links: ${facts.links}` });
  return marks;
}

/** Every component under a subassembly, at any depth; 1 for a piece part, which counts itself; null when the part is not loaded, its components unknown. */
export function componentCount(component: Pick<AssemblyComponent, "children" | "loaded">): number | null {
  if (!component.loaded) return null;
  if (component.children.length === 0) return 1;
  const under = (node: Pick<AssemblyComponent, "children">): number => node.children.reduce((sum, child) => sum + 1 + under(child), 0);
  return under(component);
}

const INFO_ORDER: readonly InfoMark["kind"][] = ["outOfDate", "links", "referenceOnly"];

/** Out of date first, then linked, then Reference Only; a component with no mark after all of them. */
export function infoRank(component: Pick<AssemblyComponent, "referenceOnly">, facts: PartFacts | undefined): number {
  return Math.min(INFO_ORDER.length, ...infoMarks(component, facts).map((mark) => INFO_ORDER.indexOf(mark.kind)));
}

export const POSITION_ORDER: readonly (ComponentPosition | "notAnalysed" | "none")[] = ["fixed", "fullyConstrained", "partiallyConstrained", "unconstrained", "notAnalysed", "suppressed", "none"];

export interface NavigatorSort {
  column: "name" | NavigatorColumn;
  descending: boolean;
}

/**
 * The value a column sorts a component by: text compared without regard to case, numbers as numbers, null for a
 * row that shows no value, which goes last in both directions. `members` is the group a packed row stands for.
 */
export type SortKey = (component: AssemblyComponent, members?: readonly AssemblyComponent[]) => string | number | null;

/** Which siblings fold into one row: `key` is their pack key, `packed` whether the group of that key is packed. */
export interface SortPacking {
  key: (component: AssemblyComponent) => string;
  packed: (key: string) => boolean;
}

/**
 * The rows of the tree with the siblings of each level in the order of the sort, each subassembly keeping its
 * components beneath it; without a sort, the order the components were added in. A packed group is sorted by the
 * value its single row shows.
 */
export function sortedRows(components: readonly AssemblyComponent[], sort: NavigatorSort | null, key: SortKey, depth = 0, packing?: SortPacking): NavigatorRow[] {
  let order = components;
  if (sort) {
    const groups = new Map<string, AssemblyComponent[]>();
    if (packing) {
      for (const component of components) {
        const each = packing.key(component);
        const group = groups.get(each);
        if (group) group.push(component);
        else groups.set(each, [component]);
      }
    }
    const values = new Map(
      components.map((component) => {
        const each = packing?.key(component);
        const group = each === undefined ? undefined : groups.get(each);
        return [component, key(component, group && group.length > 1 && packing!.packed(each!) ? group : undefined)] as const;
      }),
    );
    const sign = sort.descending ? -1 : 1;
    order = [...components].sort((a, b) => {
      const x = values.get(a)!;
      const y = values.get(b)!;
      if (x === null || y === null) return x === y ? a.id - b.id : x === null ? 1 : -1;
      return compareKeys(x, y) * sign || a.id - b.id;
    });
  }
  return order.flatMap((component) => [{ component, depth }, ...sortedRows(component.children, sort, key, depth + 1, packing)]);
}

function compareKeys(a: string | number, b: string | number): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
}

/** Columns whose values change as parts are edited, saved or solved: the tree keeps the order of the click rather than moving rows under the pointer. */
export const FROZEN_COLUMNS: readonly NavigatorSort["column"][] = ["info", "modified", "position"];

/** The place of each row, by path, in rows sorted once. */
export function frozenOrder(rows: readonly NavigatorRow[]): Map<string, number> {
  return new Map(rows.map((row, index) => [row.component.path.join("/"), index]));
}

/** A key that keeps rows in a frozen order, those added since after them in the order of creation. */
export function frozenKey(order: ReadonlyMap<string, number>): SortKey {
  return (component) => order.get(component.path.join("/")) ?? order.size;
}

/** The next sort when a header is clicked: ascending, then descending, then back to the order of creation. */
export function nextSort(current: NavigatorSort | null, column: NavigatorSort["column"]): NavigatorSort | null {
  if (current?.column !== column) return { column, descending: false };
  return current.descending ? null : { column, descending: true };
}
