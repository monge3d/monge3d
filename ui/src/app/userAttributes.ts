// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { UserAttributes } from "../engine/types";

export type AttributeType = "string" | "integer" | "number" | "boolean";

/** One attribute as the Attributes list edits it: the value as typed. */
export interface AttributeRow {
  title: string;
  type: AttributeType;
  value: string;
}

export const ATTRIBUTE_TYPES: [AttributeType, string][] = [
  ["string", "String"],
  ["integer", "Integer"],
  ["number", "Number"],
  ["boolean", "Boolean"],
];

/** The stored attributes as rows, sorted by title as the engine keeps them. */
export function attributeRows(attributes: UserAttributes | undefined): AttributeRow[] {
  return Object.entries(attributes ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([title, value]): AttributeRow => {
      if (typeof value === "boolean") return { title, type: "boolean", value: value ? "true" : "false" };
      if (typeof value === "number") return { title, type: Number.isInteger(value) ? "integer" : "number", value: String(value) };
      return { title, type: "string", value };
    });
}

export const rowsText = (rows: readonly AttributeRow[]): string => JSON.stringify(rows);
export const textRows = (text: string): AttributeRow[] => JSON.parse(text) as AttributeRow[];

/** The attributes the rows give, or why they cannot be stored. */
export function attributesOf(rows: readonly AttributeRow[]): { attributes: UserAttributes } | { problem: string } {
  const attributes: UserAttributes = {};
  for (const row of rows) {
    const title = row.title.trim();
    if (title === "") return { problem: "Enter a title for each attribute" };
    if (title.length > 128) return { problem: `Title too long: ${title.slice(0, 20)}...` };
    if (Object.keys(attributes).some((each) => each === title)) return { problem: `Two attributes titled ${title}` };
    const text = row.value.trim();
    if (row.type === "string") attributes[title] = row.value;
    else if (row.type === "boolean") attributes[title] = text === "true";
    else {
      const value = Number(text);
      if (text === "" || !Number.isFinite(value) || (row.type === "integer" && !Number.isInteger(value))) return { problem: `${title}: enter ${row.type === "integer" ? "an integer" : "a number"}` };
      attributes[title] = value;
    }
  }
  return { attributes };
}

/** Whether the rows store something else than `attributes`. */
export function attributesChanged(rows: readonly AttributeRow[], attributes: UserAttributes | undefined): boolean {
  const read = attributesOf(rows);
  if ("problem" in read) return true;
  const stored = attributes ?? {};
  const keys = Object.keys(read.attributes);
  return keys.length !== Object.keys(stored).length || keys.some((key) => stored[key] !== read.attributes[key]);
}
