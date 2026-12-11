// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { AssemblyComponent, FamilyTable } from "../engine/types";
import {
  componentsShowing,
  extremeOf,
  featureCell,
  featureLabel,
  memberNameProblem,
  memberSaveName,
  matchingRows,
  pastedRows,
  plainCriteria,
  reportLines,
  tableProblem,
  validValues,
  withFeatureColumn,
  withoutFeatureColumn,
} from "./partFamiliesModel";

const columns = ["d", "len"];
const rows = [
  { name: "M6x20", description: "", values: ["6", "20"] },
  { name: "M6x30", description: "", values: ["6", "30"] },
  { name: "M8x20", description: "", values: ["8", ""] },
  { name: "", description: "notes", values: ["10", "40"] },
];

describe("part families", () => {
  it("reads rows pasted from a spreadsheet, tab separated, short rows padded", () => {
    expect(pastedRows("B10\tBlock\t10\t5\r\n\nB20\tLong\t20\n", 2, true)).toEqual([
      { name: "B10", description: "Block", values: ["10", "5"] },
      { name: "B20", description: "Long", values: ["20", ""] },
    ]);
    expect(pastedRows("B10\t10", 1, false)).toEqual([{ name: "B10", description: "", values: ["10"] }]);
  });

  it("narrows the members by the values picked, an empty cell standing for the template's value", () => {
    expect(matchingRows(rows, columns, {}).map((row) => row.name)).toEqual(["M6x20", "M6x30", "M8x20"]);
    expect(matchingRows(rows, columns, { d: "6" }).map((row) => row.name)).toEqual(["M6x20", "M6x30"]);
    expect(matchingRows(rows, columns, { len: "20" }, { len: "20" }).map((row) => row.name)).toEqual(["M6x20", "M8x20"]);
    expect(matchingRows(rows, columns, { d: "6", len: "30" }).map((row) => row.name)).toEqual(["M6x30"]);
  });

  it("offers as valid the values the other criteria leave", () => {
    expect(validValues(rows, columns, "len", { d: "6" })).toEqual(["20", "30"]);
    expect(validValues(rows, columns, "d", { d: "6" })).toEqual(["6", "8"]);
    expect(validValues(rows, columns, "d", { len: "30" })).toEqual(["6"]);
  });

  it("refuses two rows of one member name whatever their case", () => {
    expect(tableProblem(rows)).toBe("");
    expect(tableProblem([...rows, { name: "m6x20 ", description: "", values: ["6", "25"] }])).toMatch(/M6x20|m6x20/);
  });
});

describe("criteria kept on a component", () => {
  it("narrows the valid values by the criteria that are values of the table only", () => {
    expect(plainCriteria({ d: "6", len: "> 20", x: " " })).toEqual({ d: "6" });
  });

  it("wraps a criterion in Largest or Smallest, and unwraps it on the same kind", () => {
    expect(extremeOf("< 12", "Largest")).toBe("Largest(< 12)");
    expect(extremeOf("Largest(< 12)", "Largest")).toBe("< 12");
    expect(extremeOf("largest(< 12)", "Smallest")).toBe("Smallest(< 12)");
    expect(extremeOf("", "Smallest")).toBe("Smallest()");
  });

  it("reports each component with the state of its member and whether its criteria hold", () => {
    const base = { component: 1, name: "B20", member: "B20", part: "p", doc: 3, template: "t", templateName: "Block", templateDoc: 2, message: "", update: false };
    const lines = reportLines([
      { ...base, criteria: {}, state: "current", chosen: null, holds: null },
      { ...base, criteria: { len: "Largest(< 25)" }, state: "stale", chosen: "B10", holds: false, update: true },
    ]);
    expect(lines[0]).toBe("B20: B20 of Block, up to date");
    expect(lines[1]).toBe("B20: B20 of Block, out of date with its template; criteria len Largest(< 25); criteria now choose B10");
  });

  it("saves a member under its own name when the name differs only by case, and as a copy otherwise", () => {
    expect(memberSaveName("b20", "B20")).toEqual({ name: "B20", independent: false });
    expect(memberSaveName("Special", "B20")).toEqual({ name: "Special", independent: true });
    expect(memberSaveName("", "B20")).toEqual({ name: "", independent: false });
  });
});

describe("Save Member As", () => {
  const component = (id: number, doc: number, children: AssemblyComponent[] = [], pattern?: number) => ({ id, doc, children, ...(pattern !== undefined ? { pattern } : {}) }) as unknown as AssemblyComponent;

  it("finds the components showing the member in the assembly and in its subassemblies, pattern instances left to their seed", () => {
    const tree = [component(1, 7), component(2, 9, [component(1, 7), component(2, 8)]), component(3, 7, [], 5), component(4, 7)];
    const found = componentsShowing(7, tree, 100);
    expect([...found].map(([parent, ids]) => [parent, [...ids]])).toEqual([
      [100, [1, 4]],
      [9, [1]],
    ]);
    expect(componentsShowing(42, tree, 100).size).toBe(0);
  });

  it("takes another name, and on the desktop one that makes a file", () => {
    expect(memberNameProblem("  ", "B20", false)).toBe("Enter a name");
    expect(memberNameProblem("b20.mprt", "B20", false)).toBe("Enter another name");
    expect(memberNameProblem("B20 long", "B20", true)).toBeNull();
    expect(memberNameProblem("B20/long", "B20", false)).toBeNull();
    expect(memberNameProblem("B20/long", "B20", true)).not.toBeNull();
  });

  it("adds and removes feature columns, each row given its cell, the key gone with the last one", () => {
    const table: FamilyTable = { columns: ["len"], rows: [{ name: "B10", description: "", values: ["10"] }], folder: "" };
    const one = withFeatureColumn(table, 4);
    expect(one.features).toEqual([4]);
    expect(one.rows[0]?.features).toEqual([""]);
    expect(withFeatureColumn(one, 4)).toBe(one);
    const two = withFeatureColumn({ ...one, rows: [{ name: "B10", description: "", values: ["10"], features: ["No"] }] }, 7);
    expect(two.features).toEqual([4, 7]);
    expect(two.rows[0]?.features).toEqual(["No", ""]);
    const back = withoutFeatureColumn(two, 0);
    expect(back.features).toEqual([7]);
    expect(back.rows[0]?.features).toEqual([""]);
    const none = withoutFeatureColumn(back, 0);
    expect(none).toEqual(table);
    expect("features" in none).toBe(false);
  });

  it("reads feature cells pasted after the values, and names feature columns", () => {
    expect(pastedRows("B10\tShort\t10\tno\tYES\nB20\t\t20", 1, true, 2)).toEqual([
      { name: "B10", description: "Short", values: ["10"], features: ["No", "Yes"] },
      { name: "B20", description: "", values: ["20"], features: ["", ""] },
    ]);
    expect(featureCell(" yes ")).toBe("Yes");
    expect(featureCell("maybe")).toBe("maybe");
    const features = [
      { id: 3, type: "cylinder", name: "", suppressed: false },
      { id: 5, type: "hole", name: "Bore", suppressed: true },
    ];
    expect(featureLabel(3, features)).toBe("cylinder (3)");
    expect(featureLabel(5, features)).toBe("Bore");
    expect(featureLabel(9, features)).toBe("Feature 9");
  });
});
