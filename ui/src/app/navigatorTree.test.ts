// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it } from "vitest";

import type { AssemblyComponent } from "../engine/types";
import { navigatorRows } from "./assemblyModel";
import { adoptIdentity, dcsComponentsShown, attachStorage, collapseAll, expandAll, isPacked, KEPT_DOCUMENTS, keyMove, openAncestors, openPaths, packAll, packKey, packRows, revealSelection, selectionWithGroup, setOpen, setPacked, subscribeTree, treeVersion, unpackedByDefault, visibleRows } from "./navigatorTree";

const node = (path: number[], children: AssemblyComponent[] = []): AssemblyComponent => ({ id: path[path.length - 1]!, path, children }) as unknown as AssemblyComponent;

// 1 (leaf), 2 { 20 { 200, 201 }, 21 }, 3 (leaf)
const tree = [node([1]), node([2], [node([2, 20], [node([2, 20, 200]), node([2, 20, 201])]), node([2, 21])]), node([3])];
const rows = navigatorRows(tree);
const paths = (set: ReadonlySet<string>) => visibleRows(rows, set).map((row) => row.component.path.join("/"));

beforeEach(() => collapseAll(7));

describe("navigator tree state", () => {
  it("opens with the displayed assembly's components and every subassembly closed", () => {
    expect(paths(openPaths(7))).toEqual(["1", "2", "3"]);
  });

  it("renders no row below a closed subassembly, and the rows of an opened one", () => {
    setOpen(7, [2], true);
    expect(paths(openPaths(7))).toEqual(["1", "2", "2/20", "2/21", "3"]);
    setOpen(7, [2, 20], true);
    expect(paths(openPaths(7))).toEqual(["1", "2", "2/20", "2/20/200", "2/20/201", "2/21", "3"]);
    setOpen(7, [2], false);
    expect(paths(openPaths(7))).toEqual(["1", "2", "3"]);
  });

  it("keeps the state of each document and tells listeners", () => {
    let calls = 0;
    const stop = subscribeTree(() => calls++);
    const before = treeVersion();
    setOpen(7, [2], true);
    expect(calls).toBe(1);
    expect(treeVersion()).toBe(before + 1);
    expect(openPaths(8).size).toBe(0);
    setOpen(7, [2], true);
    expect(calls).toBe(1);
    stop();
  });

  it("expands and collapses everything", () => {
    expandAll(7, tree);
    expect(paths(openPaths(7))).toHaveLength(7);
    collapseAll(7);
    expect(paths(openPaths(7))).toHaveLength(3);
  });

  it("opens the path to a component and says whether it changed anything", () => {
    expect(openAncestors(7, [2, 20, 201])).toBe(true);
    expect(paths(openPaths(7))).toContain("2/20/201");
    expect(openAncestors(7, [2, 20, 201])).toBe(false);
    expect(openAncestors(7, [1])).toBe(false);
  });

  it("moves with Left and Right as in a tree", () => {
    const at = (path: string) => rows.findIndex((row) => row.component.path.join("/") === path);
    const closed = new Set<string>();
    expect(keyMove("ArrowRight", rows, at("2"), closed)).toEqual({ kind: "open", path: [2] });
    expect(keyMove("ArrowRight", rows, at("2"), new Set(["2"]))).toEqual({ kind: "select", path: [2, 20] });
    expect(keyMove("ArrowRight", rows, at("1"), closed)).toBeNull();
    expect(keyMove("ArrowLeft", rows, at("2"), new Set(["2"]))).toEqual({ kind: "close", path: [2] });
    expect(keyMove("ArrowLeft", rows, at("2/20"), closed)).toEqual({ kind: "select", path: [2] });
    expect(keyMove("ArrowLeft", rows, at("2"), closed)).toBeNull();
  });
});

describe("packed rows", () => {
  const part = (path: number[], partId: string, children: AssemblyComponent[] = [], referenceSet = "model"): AssemblyComponent =>
    ({ id: path[path.length - 1]!, path, part: partId, partName: partId, referenceSet, children }) as unknown as AssemblyComponent;
  // plate 1; bolts 2, 3, 4 (4 with another reference set); frame 5 and 6 each holding nuts 50, 51 and 60, 61.
  const frame = (id: number) => part([id], "frame", [part([id, id * 10], "nut"), part([id, id * 10 + 1], "nut")]);
  const packTree = [part([1], "plate"), part([2], "bolt"), part([3], "bolt"), part([4], "bolt", [], "entire"), frame(5), frame(6)];
  const packRowsOf = (doc: string) => packRows(visibleRows(navigatorRows(packTree), openPaths(doc)), (key) => isPacked(doc, key));
  const shown = (doc: string) => packRowsOf(doc).map((row) => `${row.component.path.join("/")}${row.members ? ` x${row.members.length}` : ""}`);

  beforeEach(() => attachStorage(null));

  it("packs identical siblings by default: same part, same parent, same reference set", () => {
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5 x2"]);
    expect(packRowsOf("A")[1]!.members!.map((each) => each.id)).toEqual([2, 3]);
  });

  it("unpacks one group, and Pack All and Unpack All set every group of the assembly they act on", () => {
    setPacked("A", packKey(packTree[1]!), false);
    expect(shown("A")).toEqual(["1", "2", "3", "4", "5 x2"]);
    packAll("A", false);
    expect(unpackedByDefault("A")).toBe(true);
    expect(shown("A")).toEqual(["1", "2", "3", "4", "5", "6"]);
    setPacked("A", packKey(packTree[4]!), true);
    expect(shown("A")).toEqual(["1", "2", "3", "4", "5 x2"]);
    packAll("A", true);
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5 x2"]);
  });

  it("leaves the other assemblies alone: the mode and the hand-made changes of each are its own", () => {
    setPacked("B", packKey(packTree[1]!), false);
    packAll("A", false);
    expect(unpackedByDefault("B")).toBe(false);
    expect(shown("B")).toEqual(["1", "2", "3", "4", "5 x2"]);
    expect(shown("A")).toEqual(["1", "2", "3", "4", "5", "6"]);
    packAll("B", true);
    expect(shown("A")).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("shows no row below a packed subassembly, and packs the rows of an open one", () => {
    packAll("A", false);
    setOpen("A", [5], true);
    packAll("A", true);
    setPacked("A", packKey(packTree[4]!), false);
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5", "5/50 x2", "6"]);
  });

  it("lists the siblings of every row of a group, packed or not, in the order shown", () => {
    setPacked("A", packKey(packTree[1]!), false);
    const rows = packRowsOf("A");
    expect(rows.find((row) => row.component.id === 3)!.siblings!.map((each) => each.id)).toEqual([2, 3]);
    expect(rows.find((row) => row.component.id === 3)!.members).toBeUndefined();
    expect(rows.find((row) => row.component.id === 1)!.siblings).toBeUndefined();
  });

  it("packs the rows of a sorted level by the order shown", () => {
    const sorted = navigatorRows([...packTree].reverse());
    const reversed = packRows(visibleRows(sorted, openPaths("A")), (key) => isPacked("A", key));
    expect(reversed.map((row) => `${row.component.id}${row.members ? ` x${row.members.length}` : ""}`)).toEqual(["6 x2", "4", "3 x2", "1"]);
    expect(reversed[2]!.members!.map((each) => each.id)).toEqual([3, 2]);
  });

  it("does work linear in the rows: a flat level of 1500 reads each component's key a constant number of times", () => {
    let reads = 0;
    const many = Array.from({ length: 1500 }, (_, index) => {
      const component = part([index + 1], `part${index % 3}`);
      return Object.defineProperty(component, "part", { get: () => (reads++, `part${index % 3}`) });
    });
    const flat = navigatorRows(many);
    const packedRows = packRows(flat, () => true);
    expect(packedRows).toHaveLength(3);
    expect(packedRows[0]!.members).toHaveLength(500);
    expect(reads).toBeLessThanOrEqual(2 * 1500);
    reads = 0;
    expect(packRows(flat, () => false)).toHaveLength(1500);
    expect(reads).toBeLessThanOrEqual(2 * 1500);
  });

  it("unpacks the groups above a selected component only while it stays selected, and stores nothing", () => {
    const kept = new Map<string, string>();
    attachStorage({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    expect(revealSelection("A", packTree, [[6, 61]])).toBe(true);
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5", "6"]);
    expect(revealSelection("A", packTree, [[6, 61]])).toBe(false);
    expect(kept.size).toBe(0);
    expect(revealSelection("A", packTree, [[6]])).toBe(false);
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5", "6"]);
    expect(revealSelection("A", packTree, [[1]])).toBe(true);
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5 x2"]);
    expect(revealSelection("A", packTree, [])).toBe(false);
  });

  it("does not unpack for the selection of a whole packed row, nor for a group that is not packed", () => {
    expect(revealSelection("A", packTree, [[2], [3]])).toBe(false);
    setPacked("A", packKey(packTree[4]!), false);
    expect(revealSelection("A", packTree, [[5, 50]])).toBe(false);
  });

  it("packs a group by hand while the selection shows it, without turning it into a stored change", () => {
    revealSelection("A", packTree, [[5, 50]]);
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5", "6"]);
    setPacked("A", packKey(packTree[4]!), true);
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5 x2"]);
  });

  it("selects a packed row's components as one change: all of them, added with Ctrl, or taken out when all are held", () => {
    const at = (path: number[]) => ({ kind: "component" as const, id: path[path.length - 1]!, path });
    const group = [[2], [3]];
    expect(selectionWithGroup([at([1])], group, false).map((each) => each.id)).toEqual([2, 3]);
    expect(selectionWithGroup([at([1])], group, true).map((each) => each.id)).toEqual([1, 2, 3]);
    expect(selectionWithGroup([at([1]), at([2])], group, true).map((each) => each.id)).toEqual([1, 2, 3]);
    expect(selectionWithGroup([at([1]), at([2]), at([3])], group, true).map((each) => each.id)).toEqual([1]);
    expect(selectionWithGroup([], group, true).map((each) => each.id)).toEqual([2, 3]);
  });

  it("keeps the open and packed state of each part in storage, and survives storage that fails", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    attachStorage(storage);
    setOpen("A", [5], true);
    setPacked("A", packKey(packTree[4]!), false);
    setOpen(3, [5], true);
    attachStorage(storage);
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5", "5/50 x2", "6"]);
    expect(openPaths(3).size).toBe(0);
    attachStorage({ getItem: () => "{not json", setItem: () => { throw new Error("full"); } });
    expect(shown("A")).toEqual(["1", "2 x2", "4", "5 x2"]);
    setOpen("A", [5], true);
    expect(openPaths("A").has("5")).toBe(true);
  });
  it("moves the state of a document known by its number to the identity its part gets", () => {
    setOpen(9, [5], true);
    packAll(9, false);
    adoptIdentity(9, "P");
    expect(openPaths("P").has("5")).toBe(true);
    expect(unpackedByDefault("P")).toBe(true);
    expect(openPaths(9).size).toBe(0);
    setOpen(10, [6], true);
    adoptIdentity(10, "P");
    expect(openPaths("P").has("6")).toBe(false);
  });

  it("keeps the fifty parts last changed: the oldest is dropped from storage and from memory", () => {
    const kept = new Map<string, string>();
    attachStorage({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    for (let index = 0; index <= KEPT_DOCUMENTS; index++) setOpen(`p${index}`, [5], true);
    const documents = Object.keys(JSON.parse(kept.get("monge3d.assemblyNavigatorTree")!).documents);
    expect(documents).toHaveLength(KEPT_DOCUMENTS);
    expect(documents).not.toContain("part:p0");
    expect(documents).toContain(`part:p${KEPT_DOCUMENTS}`);
    expect(openPaths("p0").size).toBe(0);
    setOpen("p1", [6], true);
    expect(Object.keys(JSON.parse(kept.get("monge3d.assemblyNavigatorTree")!).documents).at(-1)).toBe("part:p1");
  });

  it("writes only the parts this page changed, so that another tab's parts are not lost", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    attachStorage(storage);
    setOpen("A", [5], true);
    const other = JSON.parse(kept.get("monge3d.assemblyNavigatorTree")!);
    other.documents["part:B"] = { open: ["7"], toggled: [], unpacked: true };
    kept.set("monge3d.assemblyNavigatorTree", JSON.stringify(other));
    setOpen("A", [6], true);
    attachStorage(storage);
    expect([...openPaths("A")].sort()).toEqual(["5", "6"]);
    expect(unpackedByDefault("B")).toBe(true);
    expect(openPaths("B").has("7")).toBe(true);
  });
});

describe("packKey", () => {
  it("packs deformed components only with those that give the same values", () => {
    const plain = { path: [1], part: "plate", referenceSet: "model" };
    const longer = { ...plain, path: [2], deform: [{ name: "len", formula: "40" }] };
    expect(packKey(plain)).toBe(packKey({ ...plain, path: [3] }));
    expect(packKey(longer)).not.toBe(packKey(plain));
    expect(packKey(longer)).toBe(packKey({ ...longer, path: [4] }));
    expect(packKey(longer)).not.toBe(packKey({ ...longer, deform: [{ name: "len", formula: "50" }] }));
  });
});

describe("dcsComponentsShown", () => {
  it("folds the components of the DCS unless it is selected", () => {
    expect(dcsComponentsShown(null, false)).toBe(false);
    expect(dcsComponentsShown(null, true)).toBe(true);
  });
  it("follows the arrow of the user over the selection", () => {
    expect(dcsComponentsShown(true, false)).toBe(true);
    expect(dcsComponentsShown(false, true)).toBe(false);
  });
});
