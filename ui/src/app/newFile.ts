// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StandardSheetSize } from "../engine/types";

/** The tabs of New dialog that Monge3D honours; Simulation, Manufacturing and the others are left out. */
export type NewFileTab = "model" | "drawing";

export interface NewFileTemplate {
  id: string;
  tab: NewFileTab;
  name: string;
  /** The Type column: the application the new part opens in. */
  type: "Modeling" | "Assemblies" | "Drafting" | "Sheet Metal";
  relationship: "Stand-alone" | "Reference Existing Part";
  description: string;
  /** Drawing templates only. */
  sheet?: { size: StandardSheetSize; orientation: "landscape" | "portrait" };
}

const drawing = (size: StandardSheetSize, orientation: "landscape" | "portrait"): NewFileTemplate => ({
  id: size,
  tab: "drawing",
  name: `${size} - Size`,
  type: "Drafting",
  relationship: "Reference Existing Part",
  description: `ISO 5457 ${size} sheet, ${orientation}`,
  sheet: { size, orientation },
});

export const NEW_FILE_TEMPLATES: readonly NewFileTemplate[] = [
  { id: "model", tab: "model", name: "Model", type: "Modeling", relationship: "Stand-alone", description: "Part" },
  { id: "assembly", tab: "model", name: "Assembly", type: "Assemblies", relationship: "Stand-alone", description: "Assembly" },
  { id: "sheetMetal", tab: "model", name: "Sheet Metal", type: "Sheet Metal", relationship: "Stand-alone", description: "Sheet metal part" },
  drawing("A0", "landscape"),
  drawing("A1", "landscape"),
  drawing("A2", "landscape"),
  drawing("A3", "landscape"),
  // ISO 5457 draws A4 upright.
  drawing("A4", "portrait"),
];

export const templatesOf = (tab: NewFileTab): NewFileTemplate[] => NEW_FILE_TEMPLATES.filter((each) => each.tab === tab);

/** The template selected when a tab is shown: Model, and A3 as the size of the first sheet of a new drawing. */
export const defaultTemplate = (tab: NewFileTab): NewFileTemplate => NEW_FILE_TEMPLATES.find((each) => each.id === (tab === "model" ? "model" : "A3"))!;

/** `prefix1`, or the first number not taken by a part of the session. */
export function freeFileName(prefix: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  let count = 1;
  while (names.has(`${prefix}${count}`)) count++;
  return `${prefix}${count}`;
}

/** Default names: `model1`, `assembly1`, and `<part>_dwg1` for a drawing of a part. */
export function defaultFileName(template: NewFileTemplate, master: string | null, taken: Iterable<string>): string {
  if (template.tab === "drawing") return freeFileName(`${master ?? "drawing"}_dwg`, taken);
  return freeFileName(template.id === "assembly" ? "assembly" : "model", taken);
}

/** A name is kept as a file name of the browser: not empty, and no character a file system refuses. */
export const validFileName = (name: string): boolean => name.trim() !== "" && !/[\\/:*?"<>|]/.test(name);

export interface DrawablePart {
  doc: number;
  name: string;
}

/** The parts a drawing can show: those of the session that are not drawings, the displayed one first. */
export function drawableParts(parts: readonly DrawablePart[], isDrawing: (doc: number) => boolean, displayed: number | null): DrawablePart[] {
  const candidates = parts.filter((each) => !isDrawing(each.doc));
  const first = candidates.findIndex((each) => each.doc === displayed);
  return first <= 0 ? candidates : [candidates[first]!, ...candidates.slice(0, first), ...candidates.slice(first + 1)];
}
