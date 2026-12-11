// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { LibraryMember, LibraryStandard } from "../engine/types";
import { draggedEntry, editedComponent, keptLength, keptSize, lengthsOf, libraryEntryNamed, matchingMembers, NO_FILTER, reusableMember, settledFilter, settledReusable, sizesOf, standardsOf, type ReusableDialog } from "./reuseLibraryModel";

const member = (name: string, size: string, d: number, length: number | null): LibraryMember => ({ name, description: name, size, d, length, values: {} });
const catalog: LibraryStandard[] = [
  { standard: "ISO 4762", category: "Screws", title: "Socket head cap screw", template: "", source: "", columns: [], members: [member("ISO 4762 M10x20", "M10", 10, 20), member("ISO 4762 M6x20", "M6", 6, 20), member("ISO 4762 M6x30", "M6", 6, 30)] },
  { standard: "ISO 4017", category: "Screws", title: "Hex head screw", template: "", source: "", columns: [], members: [member("ISO 4017 M6x16", "M6", 6, 16), member("ISO 4017 M8x30", "M8", 8, 30)] },
  { standard: "ISO 4032", category: "Nuts", title: "Hex nut", template: "", source: "", columns: [], members: [member("ISO 4032 M6", "M6", 6, null), member("ISO 4032 M8", "M8", 8, null)] },
  { standard: "ISO 2338", category: "Pins", title: "Dowel pin", template: "", source: "", columns: [], members: [member("ISO 2338 6x20", "6", 6, 20)] },
];

describe("the Reuse Library filter", () => {
  it("lists the standards of a category", () => {
    expect(standardsOf(catalog, "Screws").map((each) => each.standard)).toEqual(["ISO 4762", "ISO 4017"]);
    expect(standardsOf(catalog, "All")).toHaveLength(4);
    expect(standardsOf(catalog, "Washers")).toEqual([]);
  });
  it("orders sizes by diameter, not as text", () => {
    expect(sizesOf(catalog, { ...NO_FILTER, category: "Screws" })).toEqual(["M6", "M8", "M10"]);
    expect(sizesOf(catalog, { ...NO_FILTER, standard: "ISO 4762" })).toEqual(["M6", "M10"]);
  });
  it("offers lengths only where members have one", () => {
    expect(lengthsOf(catalog, { ...NO_FILTER, standard: "ISO 4762", size: "M6" })).toEqual([20, 30]);
    expect(lengthsOf(catalog, { ...NO_FILTER, standard: "ISO 4032" })).toEqual([]);
  });
  it("narrows the members by standard, size and length", () => {
    expect(matchingMembers(catalog, { category: "Screws", standard: "ISO 4762", size: "M6", length: null }).map((each) => each.member.name)).toEqual(["ISO 4762 M6x20", "ISO 4762 M6x30"]);
    expect(matchingMembers(catalog, { ...NO_FILTER, size: "M6", length: 20 }).map((each) => each.member.name)).toEqual(["ISO 4762 M6x20"]);
    expect(matchingMembers(catalog, { ...NO_FILTER, category: "Nuts" }).map((each) => each.standard)).toEqual(["ISO 4032", "ISO 4032"]);
  });
  it("lets go of choices a new category or standard no longer offers", () => {
    expect(settledFilter(catalog, { category: "Nuts", standard: "ISO 4762", size: "M10", length: 20 })).toEqual({ category: "Nuts", standard: "", size: "", length: null });
    expect(settledFilter(catalog, { category: "Screws", standard: "ISO 4017", size: "M6", length: 30 })).toEqual({ category: "Screws", standard: "ISO 4017", size: "M6", length: null });
    expect(settledFilter(catalog, { category: "Screws", standard: "ISO 4762", size: "M6", length: 30 })).toEqual({ category: "Screws", standard: "ISO 4762", size: "M6", length: 30 });
  });
});

describe("the Insert Fastener choices", () => {
  it("keeps a size and length still offered, else takes the proposal", () => {
    expect(keptSize(["M5", "M6"], "M6", "M5")).toBe("M6");
    expect(keptSize(["M5"], "M6", "M5")).toBe("M5");
    expect(keptLength([16, 20, 25], 25, 20)).toBe(25);
    expect(keptLength([16, 20], 25, 20)).toBe(20);
    expect(keptLength([16, 20], null, 16)).toBe(16);
  });
});

describe("Edit Reusable Component", () => {
  const screws = catalog.filter((each) => each.category === "Screws");
  const dialog = (standard: string, size: string, length: number | null): ReusableDialog => ({ doc: 1, path: [2], current: "ISO 4762 M6x20", standards: screws, standard, size, length, all: false, error: "" });
  it("finds the standard and member a part name designates", () => {
    expect(libraryEntryNamed(catalog, "ISO 4762 M6x30")?.standard).toBe("ISO 4762");
    expect(libraryEntryNamed(catalog, "ISO 4032 M8")?.member.size).toBe("M8");
    expect(libraryEntryNamed(catalog, "bracket")).toBeNull();
  });
  it("names the member of the parameters chosen", () => {
    expect(reusableMember(dialog("ISO 4762", "M6", 30))?.name).toBe("ISO 4762 M6x30");
    expect(reusableMember(dialog("ISO 4762", "M8", 30))).toBeNull();
  });
  it("keeps a size and length the new choice offers, else takes the nearest", () => {
    expect(settledReusable(dialog("ISO 4762", "M10", 30))).toMatchObject({ size: "M10", length: 20 });
    expect(settledReusable(dialog("ISO 4762", "M6", 25))).toMatchObject({ size: "M6", length: 20 });
    expect(settledReusable(dialog("ISO 4017", "M6", 30))).toMatchObject({ size: "M6", length: 16 });
    expect(settledReusable(dialog("ISO 4017", "M10", 20))).toMatchObject({ size: "M8", length: 30 });
  });
});

describe("the component Edit Reusable Component changes", () => {
  // 1 seeds a row (5, 6); a pattern carrying the row repeats 5 as 7; a mirror copies 1 as 8 reusing its part, as 9 with a part of its own.
  const parts = new Map<number, string>([[1, "screw"], [3, "screw"], [5, "screw"], [6, "screw"], [7, "screw"], [8, "screw"], [9, "mirror_screw"], [10, "screw"]]);
  const patterns = [
    { layout: "linear", seed: 1, instances: [{ label: "1,0", component: 5 }, { label: "2,0", component: 6 }] },
    { layout: "linear", seed: 5, instances: [{ label: "0,1/5", component: 7 }] },
    { layout: "mirror", instances: [{ label: "c1", component: 8 }, { label: "c1", component: 9 }] },
    { layout: "linear", seed: [4, 2], instances: [{ label: "1,0", component: 10 }] },
  ];
  it("is the component itself when nothing repeats it", () => {
    expect(editedComponent(parts, patterns, 1)).toBe(1);
    expect(editedComponent(parts, patterns, 3)).toBe(3);
  });
  it("is the seed for an instance, through a pattern that carries another", () => {
    expect(editedComponent(parts, patterns, 6)).toBe(1);
    expect(editedComponent(parts, patterns, 7)).toBe(1);
  });
  it("is the original for a mirror copy that reuses its part, none for one that shows its own", () => {
    expect(editedComponent(parts, patterns, 8)).toBe(1);
    expect(editedComponent(parts, patterns, 9)).toBeNull();
  });
  it("is none for an instance of a seed in a subassembly", () => {
    expect(editedComponent(parts, patterns, 10)).toBeNull();
  });
});

describe("a dragged row", () => {
  it("reads back its standard and name, and nothing else", () => {
    expect(draggedEntry(JSON.stringify({ standard: "ISO 4032", name: "ISO 4032 M6" }))).toEqual({ standard: "ISO 4032", name: "ISO 4032 M6" });
    expect(draggedEntry("not json")).toBeNull();
    expect(draggedEntry(JSON.stringify({ standard: 1, name: "x" }))).toBeNull();
  });
});
