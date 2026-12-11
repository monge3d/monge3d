// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { annotationLabel, fieldsFor } from "./annotation";
import { attributeReference, expressionReference, inheritedFields, insertAtCaret, referencesIn, SYMBOL_GROUPS } from "./noteText";

describe("note text", () => {
  it("inserts a symbol at the caret, over the selection, and puts the caret after it", () => {
    expect(insertAtCaret("10 H7", 0, 0, "⌀")).toEqual({ text: "⌀10 H7", caret: 1 });
    expect(insertAtCaret("4x 10", 2, 3, "× ")).toEqual({ text: "4x× 10", caret: 4 });
    expect(insertAtCaret("AB", 5, 9, "°")).toEqual({ text: "AB°", caret: 3 });
    // A selection made backwards is the same selection.
    expect(insertAtCaret("ABCD", 3, 1, "S⌀")).toEqual({ text: "AS⌀D", caret: 3 });
  });

  it("offers three symbol groups, each symbol once", () => {
    expect(SYMBOL_GROUPS.map((group) => group.name)).toEqual(["Drafting", "GD&T", "Modifiers"]);
    expect(SYMBOL_GROUPS[1]?.symbols).toHaveLength(14);
    const all = SYMBOL_GROUPS.flatMap((group) => group.symbols.map((symbol) => symbol.text));
    expect(new Set(all).size).toBe(all.length);
    for (const symbol of ["⌀", "□", "±", "°", "⌴", "⌵", "↧", "R", "SR", "S⌀", "⌢", "Ⓜ", "Ⓛ"]) expect(all).toContain(symbol);
  });

  it("writes and finds references in syntax", () => {
    expect(attributeReference("$SH_SHEET_NUMBER")).toBe("<W@$SH_SHEET_NUMBER>");
    expect(attributeReference("material")).toBe("<W@material>");
    expect(expressionReference("p1")).toBe("<X@p1>");
    expect(expressionReference("p1", 2)).toBe("<X0.2@p1>");
    expect(referencesIn("SHEET <W@$SH_SHEET_NUMBER>/<W@$SH_NUMBER_OF_SHEETS> L=<X0.2@len> a<b <XA@len>\n<W@x")).toEqual(["W@$SH_SHEET_NUMBER", "W@$SH_NUMBER_OF_SHEETS", "X0.2@len", "XA@len"]);
  });

  it("sends a note's formatting, inherits its text and settings, and names it by what it shows", () => {
    expect(fieldsFor("note", { text: "A", height: 5, underline: true, align: "center" }, false)).toEqual({ text: "A", height: 5, underline: true, align: "center" });
    expect(fieldsFor("note", { text: "A", height: 5, underline: false, align: "left" }, true)).toEqual({ text: "A", height: 5, underline: false, align: "left" });
    expect(inheritedFields({ text: "MAT <W@material>", height: 5, underline: true })).toEqual({ text: "MAT <W@material>", height: 5, underline: true, align: "left" });
    expect(annotationLabel({ kind: "note", text: "SHEET <W@$SH_SHEET_NUMBER>", resolved: "SHEET 1" })).toBe('Note "SHEET 1"');
  });
});
