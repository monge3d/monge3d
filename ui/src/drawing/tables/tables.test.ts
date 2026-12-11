// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { balloonPrompt, cellAt, defaultColumns, descriptionsToSend, editRevision, isTableKind, mergeCells, moveColumn, newTable, removeColumn, resizeTable, revisionsToSend, setCellText, tableLabel, unmergeCell } from "./tables";

const rows = [
  { rev: "A", description: "First issue", date: "2026-10-19", approved: "" },
  { rev: "B", description: "Pin length", date: "2026-10-20", approved: "CB" },
];

describe("tables of an assembly drawing", () => {
  it("tells the tables from the other annotations", () => {
    expect(isTableKind("partsList")).toBe(true);
    expect(isTableKind("revisionTable")).toBe(true);
    expect(isTableKind("balloon")).toBe(false);
    expect(isTableKind("holeTable")).toBe(false);
  });

  it("names them in the Part Navigator from what the drawing keeps", () => {
    expect(tableLabel({ kind: "balloon", item: "3" })).toBe("Balloon 3");
    // The listing wins over what the drawing keeps.
    expect(tableLabel({ kind: "balloon", item: "3", text: "2" })).toBe("Balloon 2");
    expect(tableLabel({ kind: "partsList", rows: [{}], parts: [{}, {}] })).toBe("Parts List (2 items)");
    expect(tableLabel({ kind: "partsList", rows: [{}, {}, {}] })).toBe("Parts List (3 items)");
    expect(tableLabel({ kind: "partsList", rows: [{}] })).toBe("Parts List (1 item)");
    expect(tableLabel({ kind: "revisionTable", revisions: rows })).toBe("Revision Table (B)");
    expect(tableLabel({ kind: "revisionTable", revisions: [] })).toBe("Revision Table");
  });

  it("asks for an edge, then for the place of a balloon", () => {
    expect(balloonPrompt(0, false)).toContain("select an edge");
    expect(balloonPrompt(1, false)).toContain("click to place");
    expect(balloonPrompt(1, true)).toContain("drag");
    expect(balloonPrompt(1, false, true)).toContain("balloon to stack on");
    expect(balloonPrompt(0, false, true)).toContain("select an edge");
  });

  it("edits a cell of a revision and refuses a row without its letter", () => {
    const edited = editRevision(rows, 1, "description", " Pin length 32 ");
    expect(edited[1]?.description).toBe(" Pin length 32 ");
    expect(rows[1]?.description).toBe("Pin length");
    expect(revisionsToSend(edited)).toEqual([rows[0], { ...rows[1], description: "Pin length 32" }]);
    expect(revisionsToSend(editRevision(rows, 0, "rev", " "))).toBe("Row 1 needs its revision letter");
  });

  it("sends the descriptions typed and null for those emptied", () => {
    // Only the cells changed: the descriptions of parts the scope hides are not sent, so they stay.
    expect(descriptionsToSend({ b: " ", c: "DIN 912 " })).toEqual({ b: null, c: "DIN 912" });
    expect(descriptionsToSend({})).toEqual({});
  });
});

describe("parts list columns", () => {
  it("moves a column with its sort and takes a sorted column away with its sort", () => {
    const columns = defaultColumns();
    const moved = moveColumn(columns, { column: 2 }, 2, -1);
    expect(moved.columns.map((each) => each.key)).toEqual(["item", "name", "quantity", "material", "description"]);
    expect(moved.sort).toEqual({ column: 1 });
    expect(moveColumn(columns, undefined, 0, -1).columns).toBe(columns);
    expect(removeColumn(columns, { column: 2 }, 2).sort).toBeUndefined();
    expect(removeColumn(columns, { column: 4, descending: true }, 1).sort).toEqual({ column: 3, descending: true });
    expect(removeColumn([{ key: "item" }], undefined, 0).columns).toHaveLength(1);
  });
});

describe("tabular note cells", () => {
  it("types, merges, splits and resizes", () => {
    let table = setCellText(newTable(2, 3), 0, 1, "B");
    expect(table.cells).toEqual([{ row: 0, column: 1, text: "B" }]);
    const merged = mergeCells(table, [0, 2], [0, 0]);
    if (typeof merged === "string") throw new Error(merged);
    expect(merged.cells).toEqual([{ row: 0, column: 0, text: "B", rows: 1, columns: 3 }]);
    expect(cellAt(merged, 0, 2)).toBe(merged.cells[0]);
    expect(mergeCells(merged, [0, 1], [1, 1])).toBe("The cells to merge cross a merge they do not hold whole");
    table = setCellText(merged, 0, 2, "TITLE");
    expect(table.cells).toEqual([{ row: 0, column: 0, text: "TITLE", rows: 1, columns: 3 }]);
    expect(unmergeCell(table, 0, 1).cells).toEqual([{ row: 0, column: 0, text: "TITLE" }]);
    expect(setCellText(unmergeCell(table, 0, 1), 0, 0, "").cells).toEqual([]);
    const smaller = resizeTable(table, 2, 2);
    expect(smaller.columns).toEqual([30, 30]);
    expect(smaller.cells).toEqual([]);
    expect(resizeTable(newTable(1, 1), 3, 1).rows).toEqual([7, 7, 7]);
    expect(isTableKind("tabularNote")).toBe(true);
    expect(tableLabel({ kind: "tabularNote" })).toBe("Tabular Note");
  });
});
