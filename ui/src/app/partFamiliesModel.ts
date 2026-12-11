// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent, FamilyComponent, FamilyCriteria, FamilyFeature, FamilyMatch, FamilyMemberRow, FamilyRow, FamilyTable } from "../engine/types";
import { partNameProblem } from "./partFilesModel";

/** The Choose Family Member dialog: the template, its members and the criterion of each column. */
export interface FamilyChooser {
  template: number;
  templateName: string;
  columns: string[];
  rows: FamilyMemberRow[];
  /** What the member chosen goes to. */
  target: "add" | "replace";
  /** The assembly whose expressions the criteria read. */
  assembly: number | null;
  /** Replace Component of one component: the member it shows, so that choosing it again only keeps the criteria. */
  component: { id: number; doc: number } | null;
  /** By column: the criterion typed or picked, absent while any is valid. */
  criteria: FamilyCriteria;
  /** What the engine answered for the criteria, null until it has. */
  match: FamilyMatch | null;
  /** Part Name: a member typed by name, which skips the criteria. */
  name: string;
  error: string;
}

/**
 * Rows pasted from a spreadsheet: one per line, cells separated by tabs, the member name first, then the
 * description when the table shows one, then a value per column. Blank lines are skipped, missing cells left empty.
 */
export function pastedRows(text: string, columns: number, withDescription: boolean, features = 0): FamilyRow[] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const cells = line.split("\t").map((cell) => cell.trim());
      const name = cells[0] ?? "";
      const description = withDescription ? (cells[1] ?? "") : "";
      const values = cells.slice(withDescription ? 2 : 1);
      const row: FamilyRow = { name, description, values: Array.from({ length: columns }, (_, column) => values[column] ?? "") };
      if (features > 0) row.features = Array.from({ length: features }, (_, column) => featureCell(values[columns + column] ?? ""));
      return row;
    });
}

/** A feature cell as the table keeps it: Yes, No, or empty for the template's state; anything else is left for the engine to refuse. */
export function featureCell(text: string): string {
  const lower = text.trim().toLowerCase();
  if (lower === "yes" || lower === "no") return lower === "yes" ? "Yes" : "No";
  return text.trim();
}

/** The heading of a feature column: the feature's name, else its type and id. */
export function featureLabel(id: number, features: readonly FamilyFeature[]): string {
  const feature = features.find((each) => each.id === id);
  if (!feature) return `Feature ${id}`;
  return feature.name !== "" ? feature.name : `${feature.type} (${id})`;
}

/** The table with a feature column added at the end, every row given an empty cell for it. */
export function withFeatureColumn(table: FamilyTable, id: number): FamilyTable {
  const features = table.features ?? [];
  if (features.includes(id)) return table;
  return { ...table, features: [...features, id], rows: table.rows.map((row) => ({ ...row, features: [...(row.features ?? features.map(() => "")), ""] })) };
}

/** The table without its feature column `index`; the key goes when no feature column is left. */
export function withoutFeatureColumn(table: FamilyTable, index: number): FamilyTable {
  const features = (table.features ?? []).filter((_, at) => at !== index);
  const rows = table.rows.map((row): FamilyRow => {
    const kept: FamilyRow = { name: row.name, description: row.description, values: row.values };
    if (features.length > 0) kept.features = (row.features ?? []).filter((_, at) => at !== index);
    return kept;
  });
  const kept: FamilyTable = { columns: table.columns, rows, folder: table.folder };
  if (features.length > 0) kept.features = features;
  return kept;
}

/** The value of a row in a column, the template's own value standing for an empty cell. */
export function cellValue(row: FamilyRow, column: number, own: string): string {
  return row.values[column] === "" || row.values[column] === undefined ? own : row.values[column];
}

/** The members that give every value picked. */
export function matchingRows<T extends FamilyRow>(rows: readonly T[], columns: readonly string[], criteria: Record<string, string>, own: Record<string, string> = {}): T[] {
  return rows.filter((row) => row.name !== "" && columns.every((column, index) => criteria[column] === undefined || cellValue(row, index, own[column] ?? "") === criteria[column]));
}

/** The values a column takes among the members that match the other criteria: the valid values, in numeric order. */
export function validValues(rows: readonly FamilyRow[], columns: readonly string[], column: string, criteria: Record<string, string>, own: Record<string, string> = {}): string[] {
  const others = { ...criteria };
  delete others[column];
  const index = columns.indexOf(column);
  const values = new Set(matchingRows(rows, columns, others, own).map((row) => cellValue(row, index, own[column] ?? "")));
  return [...values].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
}

/** The criteria that are a value of the table, which narrow the valid values of the other columns. */
export function plainCriteria(criteria: FamilyCriteria): FamilyCriteria {
  return Object.fromEntries(Object.entries(criteria).filter(([, text]) => !/[<>=!&|()]/.test(text) && text.trim() !== ""));
}

/** Largest or Smallest of a criterion: `Largest(< 12)`; again on a wrapped one, the other kind or none. */
export function extremeOf(text: string, kind: "Largest" | "Smallest"): string {
  const wrapped = /^\s*(largest|smallest)\((.*)\)\s*$/i.exec(text);
  const inner = wrapped ? (wrapped[2] ?? "").trim() : text.trim();
  return wrapped && wrapped[1]?.toLowerCase() === kind.toLowerCase() ? inner : `${kind}(${inner})`;
}

const STATE_TEXT: Record<FamilyComponent["state"], string> = {
  current: "up to date",
  stale: "out of date with its template",
  orphan: "its row is gone from the table",
  missing: "its file is missing",
  unknown: "template not open",
};

/** Family Report: a line per component that shows a member. */
export function reportLines(components: readonly FamilyComponent[]): string[] {
  return components.map((each) => {
    const criteria = Object.entries(each.criteria).map(([column, text]) => `${column} ${text}`).join(", ");
    const held = each.holds === null ? "" : each.holds ? "; criteria hold" : each.chosen ? `; criteria now choose ${each.chosen}` : `; ${each.message}`;
    return `${each.name}: ${each.member} of ${each.templateName}, ${STATE_TEXT[each.state]}${criteria ? `; criteria ${criteria}` : ""}${held}`;
  });
}

/** Why a table cannot be saved as it is, empty when it can: the engine says the rest. */
export function tableProblem(rows: readonly FamilyRow[]): string {
  const seen = new Set<string>();
  for (const row of rows) {
    const name = row.name.trim().toLowerCase();
    if (name === "") continue;
    if (seen.has(name)) return `Two rows name the member ${row.name.trim()}`;
    seen.add(name);
  }
  return "";
}

/** Save As of a member: the name to save under, and whether an independent copy is made; a name differing only by case is the member's own. */
export function memberSaveName(typed: string, row: string): { name: string; independent: boolean } {
  if (typed === "") return { name: typed, independent: false };
  return typed.toLowerCase() === row.toLowerCase() ? { name: row, independent: false } : { name: typed, independent: true };
}

/** The components that show the part of document `doc`, by the document of the assembly that holds them; pattern instances follow their seed. */
export function componentsShowing(doc: number, components: readonly AssemblyComponent[], parent: number, into = new Map<number, Set<number>>()): Map<number, Set<number>> {
  for (const component of components) {
    if (component.doc === doc && component.pattern === undefined) into.set(parent, (into.get(parent) ?? new Set()).add(component.id));
    else if (component.doc > 0 && component.children.length > 0) componentsShowing(doc, component.children, component.doc, into);
  }
  return into;
}

/** Why the name typed in Save Member As is refused; null when it can be taken. */
export function memberNameProblem(typed: string, member: string, fileNames: boolean): string | null {
  const name = typed.trim().replace(/\.mprt$/i, "");
  if (!name) return "Enter a name";
  if (name.toLowerCase() === member.toLowerCase()) return "Enter another name";
  return fileNames ? partNameProblem(name) : null;
}
