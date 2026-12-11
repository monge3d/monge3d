// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnnotationKind, PartsListColumn, PartsListScope, Revision, TableCell, TableContent } from "../../engine/types";

export type PartsListSort = { column: number; descending?: boolean };

/** The tables the engine lays out on the sheet, not in a view: the parts list, the revision table and the tabular note. */
export const isTableKind = (kind: AnnotationKind): kind is "partsList" | "revisionTable" | "tabularNote" => kind === "partsList" || kind === "revisionTable" || kind === "tabularNote";

/** Scope list of the Parts List dialog. */
export const SCOPES: [PartsListScope, string][] = [
  ["allLevels", "All Levels"],
  ["topLevelOnly", "Top Level Only"],
  ["leavesOnly", "Leaves Only"],
];

/** What the Balloon command asks for at each step, as cue line. */
export function balloonPrompt(picked: number, editing: boolean, stacking = false): string {
  if (editing) return "Balloon: drag the balloon to move it; a pick on another component points it there";
  if (stacking && picked > 0) return "Balloon: select the balloon to stack on";
  return picked === 0 ? "Balloon: select an edge of a component in a view" : "Balloon: click to place the balloon";
}

/** How the Part Navigator names a table or a balloon: from the listing (`text`, `parts`), else from what the drawing keeps (`item`, `rows`). */
export function tableLabel(annotation: { kind: AnnotationKind; text?: string; item?: string; parts?: unknown[]; rows?: unknown[]; revisions?: Revision[] }): string {
  if (annotation.kind === "balloon") {
    const shown = annotation.text ?? annotation.item;
    return shown ? `Balloon ${shown}` : "Balloon";
  }
  if (annotation.kind === "partsList") {
    const count = (annotation.parts ?? annotation.rows)?.length ?? 0;
    return `Parts List (${count} item${count === 1 ? "" : "s"})`;
  }
  if (annotation.kind === "tabularNote") return "Tabular Note";
  const last = annotation.revisions?.at(-1)?.rev;
  return last ? `Revision Table (${last})` : "Revision Table";
}

/** The rows of a revision table with one cell changed, as typed in its dialog. */
export function editRevision(rows: Revision[], index: number, key: keyof Revision, value: string): Revision[] {
  return rows.map((row, at) => (at === index ? { ...row, [key]: value } : row));
}

/** The rows of a revision table as sent: cells trimmed; what is wrong with them, if anything. */
export function revisionsToSend(rows: Revision[]): Revision[] | string {
  const sent = rows.map((row) => ({ rev: row.rev.trim(), description: row.description.trim(), date: row.date.trim(), approved: row.approved.trim() }));
  const missing = sent.findIndex((row) => row.rev === "");
  return missing >= 0 ? `Row ${missing + 1} needs its revision letter` : sent;
}

/**
 * What an update sends of the Description cells of a parts list: only those the user changed (`edited`), null
 * for one emptied. The others stay as kept, by part identity, whatever the scope shows.
 */
export function descriptionsToSend(edited: Record<string, string>): Record<string, string | null> {
  return Object.fromEntries(Object.entries(edited).map(([part, text]) => [part, text.trim() === "" ? null : text.trim()]));
}

/** The five columns of ISO 7573, in their order, as a parts list shows them when it keeps none. */
export const PARTS_COLUMNS: [Exclude<PartsListColumn["key"], undefined>, string][] = [
  ["item", "Item"],
  ["quantity", "Quantity"],
  ["name", "Part Name"],
  ["material", "Material"],
  ["description", "Description"],
];

export const defaultColumns = (): PartsListColumn[] => PARTS_COLUMNS.map(([key]) => ({ key }));

/** The columns with the one at `index` moved by `step` places; a sort follows its column. */
export function moveColumn(columns: PartsListColumn[], sort: PartsListSort | undefined, index: number, step: number): { columns: PartsListColumn[]; sort?: PartsListSort } {
  const to = index + step;
  if (to < 0 || to >= columns.length) return { columns, sort };
  const moved = [...columns];
  moved.splice(to, 0, ...moved.splice(index, 1));
  if (!sort) return { columns: moved };
  const column = sort.column === index ? to : sort.column === to ? index : sort.column;
  return { columns: moved, sort: { ...sort, column } };
}

/** The columns without the one at `index`, the last one kept; a sort on it goes, one after it follows. */
export function removeColumn(columns: PartsListColumn[], sort: PartsListSort | undefined, index: number): { columns: PartsListColumn[]; sort?: PartsListSort } {
  if (columns.length <= 1) return { columns, sort };
  const kept = columns.filter((_, at) => at !== index);
  if (!sort || sort.column === index) return { columns: kept };
  return { columns: kept, sort: { ...sort, column: sort.column > index ? sort.column - 1 : sort.column } };
}

/** How a column is named in the dialog: its title, else that of its key. */
export const columnName = (column: PartsListColumn): string => column.title ?? PARTS_COLUMNS.find(([key]) => key === column.key)?.[1] ?? "";

/** A tabular note as placed: 5 x 5 cells, 30 wide and 7 high. */
export const newTable = (rows = 5, columns = 5): TableContent => ({ columns: Array<number>(columns).fill(30), rows: Array<number>(rows).fill(7), cells: [] });

/** The table with `rows` x `columns` cells, sizes kept, the cells and merges that no longer fit taken away. */
export function resizeTable(table: TableContent, rows: number, columns: number): TableContent {
  const size = (sizes: number[], count: number, made: number) => (count <= sizes.length ? sizes.slice(0, count) : [...sizes, ...Array<number>(count - sizes.length).fill(made)]);
  return {
    columns: size(table.columns, columns, 30),
    rows: size(table.rows, rows, 7),
    cells: table.cells.filter((cell) => cell.row + (cell.rows ?? 1) <= rows && cell.column + (cell.columns ?? 1) <= columns),
  };
}

/** The cell whose block covers (row, column): itself, or the merged cell it lies in. */
export function cellAt(table: TableContent, row: number, column: number): TableCell | undefined {
  return table.cells.find((cell) => row >= cell.row && row < cell.row + (cell.rows ?? 1) && column >= cell.column && column < cell.column + (cell.columns ?? 1));
}

const byPlace = (a: TableCell, b: TableCell) => a.row - b.row || a.column - b.column;
// A cell with nothing but its place is not kept.
const kept = (cell: TableCell) => Object.keys(cell).length > 2;

/** The table with the text of the cell at (row, column) set, kept by the cell of its block. */
export function setCellText(table: TableContent, row: number, column: number, text: string): TableContent {
  const owner = cellAt(table, row, column);
  const changed: TableCell = { ...(owner ?? { row, column }), text };
  if (text === "") delete changed.text;
  const cells = [...table.cells.filter((cell) => cell !== owner), changed].filter(kept).sort(byPlace);
  return { ...table, cells };
}

/**
 * The table with the block between two corner cells merged into its upper left cell, which keeps the first
 * text met in the block; refused (a string) when the block crosses a merge it does not hold whole.
 */
export function mergeCells(table: TableContent, from: [number, number], to: [number, number]): TableContent | string {
  const top = Math.min(from[0], to[0]);
  const left = Math.min(from[1], to[1]);
  const rows = Math.abs(from[0] - to[0]) + 1;
  const columns = Math.abs(from[1] - to[1]) + 1;
  const inside = (cell: TableCell) => cell.row >= top && cell.column >= left && cell.row + (cell.rows ?? 1) <= top + rows && cell.column + (cell.columns ?? 1) <= left + columns;
  const overlaps = (cell: TableCell) => cell.row < top + rows && cell.row + (cell.rows ?? 1) > top && cell.column < left + columns && cell.column + (cell.columns ?? 1) > left;
  if (table.cells.some((cell) => (cell.rows ?? 1) * (cell.columns ?? 1) > 1 && overlaps(cell) && !inside(cell))) return "The cells to merge cross a merge they do not hold whole";
  if (rows * columns === 1) return table;
  const text = table.cells.filter(inside).find((cell) => cell.text)?.text;
  const merged: TableCell = { row: top, column: left, ...(text ? { text } : {}), rows, columns };
  return { ...table, cells: [...table.cells.filter((cell) => !inside(cell)), merged].sort(byPlace) };
}

/** The table with the merge holding (row, column) split back into single cells, the text left in the first. */
export function unmergeCell(table: TableContent, row: number, column: number): TableContent {
  const owner = cellAt(table, row, column);
  if (!owner || (owner.rows ?? 1) * (owner.columns ?? 1) === 1) return table;
  const split: TableCell = { ...owner };
  delete split.rows;
  delete split.columns;
  return { ...table, cells: table.cells.map((cell) => (cell === owner ? split : cell)).filter(kept) };
}
