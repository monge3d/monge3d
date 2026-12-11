// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyComponent } from "../engine/types";
import { componentCount, componentLoadState, componentRepresentation, movedColumn, toggledColumn, factsOfParts, loadStateTargets, partsOfComponent, frozenKey, frozenOrder, infoMarks, infoRank, keepColumns, keepView, nextSort, sortedRows, storedColumns, storedView, type SortKey } from "./navigatorColumns";

const node = (id: number, name: string, children: AssemblyComponent[] = []): AssemblyComponent =>
  ({ id, path: [id], name, partName: name, part: name, doc: id, loaded: true, referenceSet: "model", suppressed: false, visible: true, bodies: 1, children }) as unknown as AssemblyComponent;

describe("part facts", () => {
  it("reads unsaved changes, links and what is out of date from the parts of the assembly state", () => {
    const facts = factsOfParts([
      { doc: 2, saved: true, links: 0, outOfDate: [] },
      { doc: 3, saved: false, links: 3, outOfDate: ["plate is not open"] },
      { doc: 4 },
      { doc: 5, loadState: "lightweight" },
    ]);
    expect(facts.get(2)).toEqual({ modified: false, links: 0, outOfDate: [], loadState: "exact" });
    expect(facts.get(3)).toEqual({ modified: true, links: 3, outOfDate: ["plate is not open"], loadState: "exact" });
    expect(facts.get(4)).toEqual({ modified: false, links: 0, outOfDate: [], loadState: "exact" });
    expect(facts.get(5)?.loadState).toBe("lightweight");
  });
});

describe("load state", () => {
  const leaf = (doc: number, loaded = true) => ({ doc, loaded, children: [] });
  const facts = new Map([
    [2, { loadState: "lightweight" as const }],
    [3, { loadState: "exact" as const }],
  ]);
  it("representation is that of the part, of the loaded parts under a subassembly, none when nothing is loaded", () => {
    expect(componentRepresentation(leaf(2), facts)).toBe("lightweight");
    expect(componentRepresentation(leaf(3), facts)).toBe("exact");
    expect(componentRepresentation(leaf(2, false), facts)).toBeNull();
    expect(componentRepresentation({ doc: 9, loaded: true, children: [leaf(2), leaf(2, false)] }, facts)).toBe("lightweight");
    expect(componentRepresentation({ doc: 9, loaded: true, children: [leaf(2, false)] }, facts)).toBeNull();
    expect(componentRepresentation({ doc: 9, loaded: true, children: [leaf(2), { doc: 8, loaded: true, children: [leaf(3)] }] }, facts)).toBe("mixed");
  });

  it("load state is separate: fully or minimally loaded parts, partial when something below is missing or they differ", () => {
    expect(componentLoadState(leaf(3), facts)).toBe("full");
    expect(componentLoadState(leaf(2), facts)).toBe("minimal");
    expect(componentLoadState(leaf(2, false), facts)).toBe("notLoaded");
    expect(componentLoadState({ doc: 9, loaded: true, children: [leaf(3), leaf(3)] }, facts)).toBe("full");
    expect(componentLoadState({ doc: 9, loaded: true, children: [leaf(2), leaf(2)] }, facts)).toBe("minimal");
    expect(componentLoadState({ doc: 9, loaded: true, children: [leaf(2), leaf(2, false)] }, facts)).toBe("partial");
    expect(componentLoadState({ doc: 9, loaded: true, children: [leaf(2, false)] }, facts)).toBe("partial");
    expect(componentLoadState({ doc: 7, loaded: true, children: [leaf(3), { doc: 9, loaded: true, children: [leaf(2), leaf(2, false)] }] }, facts)).toBe("partial");
    expect(componentLoadState({ doc: 9, loaded: true, children: [leaf(2), leaf(3)] }, facts)).toBe("partial");
    expect(partsOfComponent({ doc: 9, loaded: true, children: [leaf(2), leaf(2), leaf(3, false), { doc: 8, loaded: true, children: [leaf(3)] }] })).toEqual([2, 3]);
  });

  it("gathers the parts of several components once and offers the states that would change one", () => {
    expect(loadStateTargets([leaf(2), leaf(2), leaf(3)], facts)).toEqual({ docs: [2, 3], toExact: true, toLightweight: true });
    expect(loadStateTargets([leaf(2), { doc: 9, loaded: true, children: [leaf(2)] }], facts)).toEqual({ docs: [2], toExact: true, toLightweight: false });
    expect(loadStateTargets([leaf(3)], facts)).toEqual({ docs: [3], toExact: false, toLightweight: true });
    expect(loadStateTargets([leaf(2, false)], facts)).toEqual({ docs: [], toExact: false, toLightweight: false });
  });
});

describe("info marks", () => {
  it("shows Reference Only, then out of date over plain links", () => {
    const linked = { modified: false, links: 2, outOfDate: [] };
    expect(infoMarks({ referenceOnly: true }, linked).map((mark) => mark.kind)).toEqual(["referenceOnly", "links"]);
    expect(infoMarks({}, { ...linked, outOfDate: ["plate is not open"] })).toEqual([{ kind: "outOfDate", mark: "!", title: "Out of date: plate is not open" }]);
    expect(infoMarks({}, undefined)).toEqual([]);
  });
});

describe("columns", () => {
  it("counts every component under a subassembly, a piece part as one", () => {
    expect(componentCount(node(1, "pin"))).toBe(1);
    expect(componentCount(node(1, "sub", [node(2, "a", [node(3, "b"), node(4, "c")]), node(5, "d")]))).toBe(4);
    expect(componentCount({ ...node(1, "sub"), loaded: false })).toBeNull();
  });

  it("keeps the columns chosen and falls back to the default set", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    expect(storedColumns(storage)).toEqual(["info", "modified", "position"]);
    keepColumns(["count", "position"], storage);
    expect(storedColumns(storage)).toEqual(["count", "position"]);
    kept.set("monge3d.assemblyNavigatorColumns", "{not json");
    expect(storedColumns(storage)).toEqual(["info", "modified", "position"]);
    const refusing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(storedColumns(refusing)).toEqual(["info", "modified", "position"]);
    expect(() => keepColumns(["count"], refusing)).not.toThrow();
    kept.set("monge3d.assemblyNavigatorColumns", JSON.stringify(["gone"]));
    expect(storedColumns(storage)).toEqual(["info", "modified", "position"]);
    keepColumns([], storage);
    expect(storedColumns(storage)).toEqual([]);
  });

  it("moves a column one place and shows a new one last", () => {
    expect(movedColumn(["info", "position", "loadState"], "loadState", -1)).toEqual(["info", "loadState", "position"]);
    expect(movedColumn(["info", "position"], "info", -1)).toEqual(["info", "position"]);
    expect(movedColumn(["info", "position"], "position", 1)).toEqual(["info", "position"]);
    expect(toggledColumn(["position", "info"], "count")).toEqual(["position", "info", "count"]);
    expect(toggledColumn(["position", "info"], "position")).toEqual(["info"]);
  });

  it("keeps the sort and Include Constraints", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    expect(storedView(storage)).toEqual({ sort: null, includeConstraints: true, includeSuppressed: true });
    keepView({ sort: { column: "position", descending: true }, includeConstraints: false, includeSuppressed: false }, storage);
    expect(storedView(storage)).toEqual({ sort: { column: "position", descending: true }, includeConstraints: false, includeSuppressed: false });
    kept.set("monge3d.assemblyNavigatorView", JSON.stringify({ sort: { column: "gone" } }));
    expect(storedView(storage)).toEqual({ sort: null, includeConstraints: true, includeSuppressed: true });
    expect(storedView({ getItem: () => { throw new Error("blocked"); } })).toEqual({ sort: null, includeConstraints: true, includeSuppressed: true });
  });
});

describe("sorting", () => {
  const tree = [node(1, "washer"), node(2, "Bracket", [node(4, "pin10"), node(5, "pin9")]), node(3, "axle")];
  const names = (rows: ReturnType<typeof sortedRows>) => rows.map((row) => `${"-".repeat(row.depth)}${row.component.name}`);

  it("keeps the order of creation without a sort", () => {
    expect(names(sortedRows(tree, null, (component) => component.name))).toEqual(["washer", "Bracket", "-pin10", "-pin9", "axle"]);
  });

  it("sorts the siblings of each level, without regard to case and with numbers as numbers", () => {
    expect(names(sortedRows(tree, { column: "name", descending: false }, (component) => component.name))).toEqual(["axle", "Bracket", "-pin9", "-pin10", "washer"]);
    expect(names(sortedRows(tree, { column: "name", descending: true }, (component) => component.name))).toEqual(["washer", "Bracket", "-pin10", "-pin9", "axle"]);
  });

  it("sorts numbers as numbers and ties in the order of creation", () => {
    expect(names(sortedRows(tree, { column: "count", descending: true }, (component) => componentCount(component) ?? 0))).toEqual(["Bracket", "-pin10", "-pin9", "washer", "axle"]);
  });

  describe("by Count with packed groups", () => {
    const screw = (id: number): AssemblyComponent => ({ ...node(id, "screw"), part: "screw" });
    const sub = (id: number, name: string, count: number): AssemblyComponent =>
      node(id, name, Array.from({ length: count }, (_, index) => ({ ...node(id * 100 + index, `${name}${index}`), part: `${name}${index}` })));
    const key: SortKey = (component, members) => (members ? members.reduce((sum, each) => sum + (componentCount(each) ?? 0), 0) : componentCount(component));
    const packing = (packed: boolean) => ({ key: (component: AssemblyComponent) => component.part, packed: () => packed });
    const level = [...Array.from({ length: 10 }, (_, index) => screw(index + 1)), node(20, "lone"), sub(30, "block", 4)];
    const shown = (rows: ReturnType<typeof sortedRows>, packed: boolean) => rows.filter((row) => row.depth === 0 && (!packed || row.component.part !== "screw" || row.component.id === 1)).map((row) => row.component.name);

    it("orders a packed group by the sum it shows", () => {
      expect(shown(sortedRows(level, { column: "count", descending: false }, key, 0, packing(true)), true)).toEqual(["lone", "block", "screw"]);
      expect(shown(sortedRows(level, { column: "count", descending: true }, key, 0, packing(true)), true)).toEqual(["screw", "block", "lone"]);
    });

    it("orders the occurrences of an unpacked group one by one", () => {
      expect(shown(sortedRows(level, { column: "count", descending: true }, key, 0, packing(false)), false).slice(0, 3)).toEqual(["block", "screw", "screw"]);
    });

    it("sorts every level, a packed group included", () => {
      const nested = [node(1, "top", [sub(2, "big", 3), screw(3), screw(4), node(5, "one")]), sub(6, "other", 2)];
      const names = sortedRows(nested, { column: "count", descending: true }, key, 0, packing(true)).map((row) => `${row.depth}${row.component.name}`);
      expect(names.indexOf("0top")).toBeLessThan(names.indexOf("0other"));
      expect(names.slice(0, names.indexOf("0other")).filter((name) => name.startsWith("1"))).toEqual(["1big", "1screw", "1screw", "1one"]);
    });

    it("puts rows with no value last in both directions", () => {
      const unloaded = { ...node(40, "gone"), loaded: false };
      const rows = [unloaded, node(41, "a"), sub(42, "b", 2)];
      expect(sortedRows(rows, { column: "count", descending: false }, key).map((row) => row.component.name).filter((name) => name.length === 1 || name === "gone")).toEqual(["a", "b", "gone"]);
      expect(sortedRows(rows, { column: "count", descending: true }, key).map((row) => row.component.name).filter((name) => name.length === 1 || name === "gone")).toEqual(["b", "a", "gone"]);
    });
  });

  it("sorts by Info out of date first, then linked, then Reference Only, unmarked last", () => {
    const facts = new Map([
      [1, { modified: false, links: 0, outOfDate: [] }],
      [2, { modified: false, links: 1, outOfDate: [] }],
      [3, { modified: false, links: 1, outOfDate: ["plate is not open"] }],
    ]);
    const parts = [node(1, "plain"), { ...node(4, "reference"), referenceOnly: true }, node(2, "linked"), node(3, "stale")];
    const key = (component: AssemblyComponent) => infoRank(component, facts.get(component.doc));
    expect(names(sortedRows(parts, { column: "info", descending: false }, key))).toEqual(["stale", "linked", "reference", "plain"]);
  });

  it("keeps a frozen order, rows added since coming last", () => {
    const order = frozenOrder(sortedRows(tree, { column: "name", descending: true }, (component) => component.name));
    const grown = [...tree, node(6, "added")];
    expect(names(sortedRows(grown, { column: "name", descending: false }, frozenKey(order)))).toEqual(["washer", "Bracket", "-pin10", "-pin9", "axle", "added"]);
  });

  it("cycles a header through ascending, descending and the order of creation", () => {
    const first = nextSort(null, "count");
    expect(first).toEqual({ column: "count", descending: false });
    const second = nextSort(first, "count");
    expect(second).toEqual({ column: "count", descending: true });
    expect(nextSort(second, "count")).toBeNull();
    expect(nextSort(second, "name")).toEqual({ column: "name", descending: false });
  });
});
