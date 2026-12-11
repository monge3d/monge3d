// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnnotationFields, LaidAnnotation } from "../../engine/types";

/** One button of the symbol palette: what it inserts and its tooltip. */
export interface NoteSymbol {
  text: string;
  title: string;
}

/**
 * Symbol palette of the note's text editor: drafting symbols, GD&T characteristics, circled modifiers.
 * Each is a character of osifont, but the arc length mark U+2322, which the engine draws as an arc.
 */
export const SYMBOL_GROUPS: { name: string; symbols: NoteSymbol[] }[] = [
  {
    name: "Drafting",
    symbols: [
      { text: "⌀", title: "Diameter" },
      { text: "□", title: "Square" },
      { text: "±", title: "Plus-minus" },
      { text: "°", title: "Degree" },
      { text: "⌴", title: "Counterbore" },
      { text: "⌵", title: "Countersink" },
      { text: "↧", title: "Depth" },
      { text: "R", title: "Radius" },
      { text: "SR", title: "Spherical radius" },
      { text: "S⌀", title: "Spherical diameter" },
      { text: "⌢", title: "Arc length" },
      { text: "×", title: "Multiplication" },
    ],
  },
  {
    name: "GD&T",
    symbols: [
      { text: "⏤", title: "Straightness" },
      { text: "⏥", title: "Flatness" },
      { text: "○", title: "Circularity" },
      { text: "⌭", title: "Cylindricity" },
      { text: "⌒", title: "Profile of a line" },
      { text: "⌓", title: "Profile of a surface" },
      { text: "∥", title: "Parallelism" },
      { text: "⟂", title: "Perpendicularity" },
      { text: "∠", title: "Angularity" },
      { text: "⌖", title: "Position" },
      { text: "◎", title: "Concentricity" },
      { text: "⌯", title: "Symmetry" },
      { text: "↗", title: "Circular runout" },
      { text: "⌰", title: "Total runout" },
    ],
  },
  {
    name: "Modifiers",
    symbols: [
      { text: "Ⓜ", title: "Maximum material condition" },
      { text: "Ⓛ", title: "Least material condition" },
      { text: "Ⓢ", title: "Regardless of feature size" },
      { text: "Ⓟ", title: "Projected tolerance zone" },
      { text: "Ⓕ", title: "Free state" },
      { text: "Ⓣ", title: "Tangent plane" },
      { text: "Ⓤ", title: "Unequally disposed" },
      { text: "Ⓔ", title: "Envelope requirement" },
    ],
  },
];

/** `insert` typed over the selection `start`..`end` of `text`, and where the caret stands after it. */
export function insertAtCaret(text: string, start: number, end: number, insert: string): { text: string; caret: number } {
  const from = Math.max(0, Math.min(start, end, text.length));
  const to = Math.min(text.length, Math.max(start, end));
  return { text: text.slice(0, from) + insert + text.slice(to), caret: from + insert.length };
}

/** Control string of a part or drawing attribute: `<W@title>`, a drawing one titled `$SH_...`. */
export const attributeReference = (title: string): string => `<W@${title}>`;

/** Control string of an expression, with `decimals` after the point when given: `<X@name>`, `<X0.2@name>`. */
export const expressionReference = (name: string, decimals?: number): string => (decimals === undefined ? `<X@${name}>` : `<X0.${decimals}@${name}>`);

/** The references written in a text, as the engine reads them: `<W...@...>` and `<X...@...>` on one line. */
export function referencesIn(text: string): string[] {
  return [...text.matchAll(/<([WX][^<>\n@]*@[^<>\n]*)>/g)].map((match) => match[1] ?? "");
}

/** What a note carries over to another by Inherit: its text and its settings, not its place or leaders. */
export function inheritedFields(note: Pick<LaidAnnotation, "text" | "height" | "underline" | "align">): AnnotationFields {
  return { text: note.text ?? "", height: note.height ?? 3.5, underline: note.underline === true, align: note.align ?? "left" };
}
