// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { STANDARD_VIEWS, type StandardView } from "../viewport/views";
import { syncGroup, type SyncGroup } from "../viewport/viewSync";
import type { SavedLayoutSettings } from "../engine/types";
import { resized } from "./windows";

export type LayoutName = "L1" | "L2" | "L3" | "L4" | "L6" | "L9";

/**
 * View layout: the graphics window of one part split into views, each with its own orientation and
 * camera. `work` is the Work View, which takes the view commands. `columns` and `rows` are the shares
 * of the separators. `title` is the name the layout was saved or opened under, if any. `names` are the
 * names Replace View gave that are not those of a standard view; `expanded` is the view that fills the
 * window after Expand. `synchronized` is the group Synchronize Views ties, `locked` the indices of the
 * views under Lock Rotations. `names`, `synchronized` and `locked` live in the window only (decision 128).
 */
export interface ViewLayout {
  name: LayoutName;
  views: StandardView[];
  work: number;
  columns: number[];
  rows: number[];
  title?: string;
  names?: (string | null)[];
  expanded?: number;
  synchronized?: SyncGroup;
  locked?: number[];
}

/** Where a view stands in the grid of its layout, and how many columns and rows it spans. */
export interface Cell {
  column: number;
  row: number;
  columns: number;
  rows: number;
}

interface Arrangement {
  columns: number;
  rows: number;
  views: StandardView[];
  label: string;
  /** The cells of the views when they do not fill the grid one by one, row by row. */
  cells?: Cell[];
}

/**
 * The arrangements of New Layout, with the views in their cells, row by row. L4 is default
 * four-view layout, Top and Isometric above Front and Right; L6 and L9 extend it by a column, then
 * a row, so that no view moves when a layout grows.
 */
export const LAYOUTS: Record<LayoutName, Arrangement> = {
  L1: { columns: 1, rows: 1, views: ["trimetric"], label: "L1: one view" },
  L2: { columns: 2, rows: 1, views: ["front", "trimetric"], label: "L2: two views side by side" },
  L3: {
    columns: 2,
    rows: 2,
    views: ["trimetric", "top", "front"],
    label: "L3: three views, Trimetric beside Top and Front",
    cells: [
      { column: 0, row: 0, columns: 1, rows: 2 },
      { column: 1, row: 0, columns: 1, rows: 1 },
      { column: 1, row: 1, columns: 1, rows: 1 },
    ],
  },
  L4: { columns: 2, rows: 2, views: ["top", "isometric", "front", "right"], label: "L4: four views, Top, Isometric, Front and Right" },
  L6: { columns: 3, rows: 2, views: ["top", "isometric", "trimetric", "front", "right", "left"], label: "L6: six views in two rows" },
  L9: { columns: 3, rows: 3, views: ["top", "isometric", "trimetric", "front", "right", "left", "bottom", "back", "isometric"], label: "L9: nine views in three rows" },
};

const even = (count: number): number[] => Array.from({ length: count }, () => 1 / count);
const PICTORIAL = new Set<StandardView>(["isometric", "trimetric"]);

/** A new layout: its views in their default orientations; the first pictorial view is the Work View. */
export function newLayout(name: LayoutName): ViewLayout {
  const shape = LAYOUTS[name];
  return { name, views: [...shape.views], work: Math.max(0, shape.views.findIndex((view) => PICTORIAL.has(view))), columns: even(shape.columns), rows: even(shape.rows) };
}

const LABELS = new Map(STANDARD_VIEWS.map(({ view, label }) => [view, label]));
export const standardLabel = (view: StandardView): string => LABELS.get(view) ?? view;

/** The names the views of a layout show, unique: a name a view before it already has gets `#` appended, as often as needed. */
export function viewNames(layout: ViewLayout): string[] {
  const names: string[] = [];
  layout.views.forEach((view, at) => names.push(uniqueName(names, layout.names?.[at] ?? standardLabel(view))));
  return names;
}

function uniqueName(taken: string[], wanted: string): string {
  let name = wanted;
  while (taken.some((each) => sameName(each, name))) name += "#";
  return name;
}

/** The name a view shows: Lock Rotations is appended to it while the view is locked. */
export const shownName = (layout: ViewLayout, index: number): string => `${viewNames(layout)[index] ?? ""}${layout.locked?.includes(index) ? " Lock Rotations" : ""}`;

/** Synchronize Views chosen in view `index`: its group is tied, or untied when it already is. */
export function withSynchronized(layout: ViewLayout, index: number): ViewLayout {
  const group = syncGroup(layout.views[index]);
  if (layout.synchronized !== group) return { ...layout, synchronized: group };
  const rest = { ...layout };
  delete rest.synchronized;
  return rest;
}

/** Lock Rotations toggled on view `index`. */
export function withLockToggled(layout: ViewLayout, index: number): ViewLayout {
  if (index < 0 || index >= layout.views.length) return layout;
  const locked = layout.locked ?? [];
  return { ...layout, locked: locked.includes(index) ? locked.filter((each) => each !== index) : [...locked, index] };
}

/** Whether the window is split: a layout of one view is the plain window. */
export const splits = (layout: ViewLayout | undefined): layout is ViewLayout => layout !== undefined && layout.views.length > 1;

/** The cell of view `index`, views being numbered row by row. */
export function cellOf(layout: ViewLayout, index: number): Cell {
  const given = LAYOUTS[layout.name]?.cells?.[index];
  if (given) return given;
  const columns = layout.columns.length;
  return { column: index % columns, row: Math.floor(index / columns), columns: 1, rows: 1 };
}

/**
 * The separators of a layout: after column (or row) `index`, a segment beside each row (or column)
 * `along` that no view spans across. A separator under a view that spans it would cut the view.
 */
export function separatorsOf(layout: ViewLayout): { axis: "columns" | "rows"; index: number; along: number }[] {
  const cells = layout.views.map((_, at) => cellOf(layout, at));
  const crosses = (cell: Cell, axis: "columns" | "rows", boundary: number, along: number): boolean => {
    const [from, span, otherFrom, otherSpan] = axis === "columns" ? [cell.column, cell.columns, cell.row, cell.rows] : [cell.row, cell.rows, cell.column, cell.columns];
    return from < boundary && from + span > boundary && otherFrom <= along && otherFrom + otherSpan > along;
  };
  const found: { axis: "columns" | "rows"; index: number; along: number }[] = [];
  for (const axis of ["columns", "rows"] as const) {
    const other = axis === "columns" ? layout.rows.length : layout.columns.length;
    for (let boundary = 1; boundary < layout[axis].length; boundary++) {
      for (let along = 0; along < other; along++) if (!cells.some((cell) => crosses(cell, axis, boundary, along))) found.push({ axis, index: boundary - 1, along });
    }
  }
  return found;
}

export const withWork = (layout: ViewLayout, index: number): ViewLayout => (index >= 0 && index < layout.views.length && index !== layout.work ? { ...layout, work: index } : layout);

/** Expand: view `index` fills the window and becomes the Work View; Expand on the expanded view (Unexpand) gives the layout back. */
export function expandedLayout(layout: ViewLayout, index: number): ViewLayout {
  if (index < 0 || index >= layout.views.length) return layout;
  if (layout.expanded === index) return { ...layout, expanded: undefined };
  return { ...layout, work: index, expanded: index };
}

/** The Replace View dialog: the window it belongs to, the layout it was opened on, the view to replace, what replaces it (`view:<standard>` or `saved:<name>`), Fit View. */
export interface ReplaceViewState {
  window: number;
  layout: LayoutName;
  target: number;
  by: string;
  fit: boolean;
}

/** The dialog as it opens in window `window`: on its Work View. */
export const freshReplacement = (window: number, layout: ViewLayout | undefined): ReplaceViewState => ({ window, layout: layout?.name ?? "L1", target: splits(layout) ? layout.work : 0, by: "view:top", fit: true });

/** The dialog kept for window `window`, or opened again there when it belongs to another window or layout, or its view is gone: an index kept across layouts would name another view. */
export function replacementIn(state: ReplaceViewState, window: number, layout: ViewLayout | undefined): ReplaceViewState {
  return state.window === window && state.layout === (layout?.name ?? "L1") && state.target < (splits(layout) ? layout.views.length : 1) ? state : freshReplacement(window, layout);
}

/** What Replace View puts in a view: a standard view, or a saved view by its name. */
export type Replacement = { view: StandardView } | { saved: string };

/**
 * Replace View: view `index`, the Work View by default, becomes another. Its name stays unique in
 * the layout: a name another view already shows gets `#` appended. A saved view keeps the standard
 * view of the cell as what the engine stores; its camera is saved with the layout anyway.
 */
export function replaced(layout: ViewLayout, by: Replacement, index = layout.work): ViewLayout {
  if (index < 0 || index >= layout.views.length) return layout;
  const others = viewNames(layout).filter((_, at) => at !== index);
  const view = "view" in by ? by.view : layout.views[index]!;
  const name = uniqueName(others, "view" in by ? standardLabel(by.view) : by.saved);
  const names = layout.views.map((_, at) => (at === index ? name : (layout.names?.[at] ?? null)));
  return { ...layout, views: layout.views.map((each, at) => (at === index ? view : each)), names };
}

/** The separator after column (or row) `index` moved by `delta`, a share of the window. */
export function resizedLayout(layout: ViewLayout, axis: "columns" | "rows", index: number, delta: number): ViewLayout {
  return { ...layout, [axis]: resized(layout[axis], index, delta) };
}

// --- layouts saved under a name -------------------------------------------------------------

/** Where a view of a saved layout looks from: as a named view, without its name. */
export interface LayoutCamera {
  orientation: [number, number, number, number];
  centre: [number, number, number];
  half: number;
}

/** Save Layout As: the arrangement, its views, the Work View, the separators and the camera of each view. */
export interface SavedLayout {
  name: string;
  layout: ViewLayout;
  cameras: LayoutCamera[];
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A saved layout as the engine keeps it with the part, without the title the window gives it, nor
 * `names` and `expanded`, which the engine refuses: a saved layout opens unexpanded, its views
 * named after their standard views.
 */
export function storedLayout({ name, layout, cameras }: SavedLayout): SavedLayoutSettings {
  return { name, layout: { name: layout.name, views: [...layout.views], work: layout.work, columns: [...layout.columns], rows: [...layout.rows] }, cameras };
}

export const findSavedLayout = (list: SavedLayout[], name: string): SavedLayout | undefined => list.find((each) => sameName(each.name, name));

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const numbers = (value: unknown, size: number): boolean => Array.isArray(value) && value.length === size && value.every(finite);
const STANDARD = new Set<string>(["trimetric", "isometric", "top", "front", "right", "back", "bottom", "left"]);

function readLayout(value: unknown): ViewLayout | null {
  const layout = value as Partial<ViewLayout> | null;
  if (!layout || typeof layout !== "object" || typeof layout.name !== "string" || !(layout.name in LAYOUTS)) return null;
  const shape = LAYOUTS[layout.name];
  if (!Array.isArray(layout.views) || layout.views.length !== shape.views.length || !layout.views.every((view) => STANDARD.has(view))) return null;
  const shares = (list: unknown, size: number) => numbers(list, size) && (list as number[]).every((share) => share > 0);
  if (!shares(layout.columns, shape.columns) || !shares(layout.rows, shape.rows)) return null;
  const work = finite(layout.work) && layout.work >= 0 && layout.work < shape.views.length ? Math.floor(layout.work) : 0;
  return { name: layout.name, views: [...layout.views], work, columns: [...layout.columns!], rows: [...layout.rows!] };
}

/** The layouts kept with a part, read leniently: one that is not well formed is dropped, not the others. */
export function readSavedLayouts(value: unknown): SavedLayout[] {
  if (!Array.isArray(value)) return [];
  return value.reduce<SavedLayout[]>((kept, each) => {
    const saved = each as Partial<SavedLayout> | null;
    const name = typeof saved?.name === "string" ? saved.name.trim() : "";
    const layout = readLayout(saved?.layout);
    const cameras = Array.isArray(saved?.cameras) ? saved.cameras : [];
    const camerasValid = cameras.length === layout?.views.length && cameras.every((camera: Partial<LayoutCamera>) => numbers(camera?.orientation, 4) && numbers(camera?.centre, 3) && finite(camera?.half) && camera.half! > 0);
    if (!name || !layout || !camerasValid || findSavedLayout(kept, name)) return kept;
    return [...kept, { name, layout: { ...layout, title: name }, cameras: cameras as LayoutCamera[] }];
  }, []);
}
