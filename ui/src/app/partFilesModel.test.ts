// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";

import type { AssemblyComponent } from "../engine/types";
import { aboveWorkFolder, boxEdges, exportPaths, inLibraryFolder, libraryDuplicates, libraryPath, differsFromFile, filesToWrite, partNameProblem, renamedPath, knownAfter, knownOpened, missingSummary, modifiedFiles, openElsewhere, placeholderBoxes, rootIdentity, savedStatus, stillMissing, type SavedPartFiles, type UnresolvedPart } from "./partFilesModel";

const A = "a".repeat(32);
const B = "b".repeat(32);
const C = "c".repeat(32);
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const moved = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

function component(id: number, part: string, change: Partial<AssemblyComponent> & { placeholder?: unknown } = {}): AssemblyComponent {
  return { id, path: [id], part, partName: part.slice(0, 4), name: `c${id}`, doc: 1, loaded: true, matrix: IDENTITY, suppressed: false, visible: true, children: [], ...change } as unknown as AssemblyComponent;
}

const saved: SavedPartFiles = {
  files: [
    { part: A, doc: 1, name: "assembly", file: "assembly.mprt", key: "k1", changed: true, why: "components", content: "{a}" },
    { part: B, doc: 2, name: "bolt", file: "lib/bolt.mprt", key: "k2", changed: false },
    { part: C, doc: 3, name: "plate", file: "plate.mprt", key: "k3", changed: true, why: "new", content: "{c}" },
  ],
  missing: [],
};

describe("part files", () => {
  it("reads the identity a file opens: the root of a packed assembly, else the part", () => {
    expect(rootIdentity(JSON.stringify({ format: "monge3d-part", version: 4, id: A }))).toBe(A);
    expect(rootIdentity(JSON.stringify({ format: "monge3d-assembly", version: 2, root: B, parts: [] }))).toBe(B);
    expect(rootIdentity("not json")).toBeNull();
    expect(rootIdentity(JSON.stringify({ format: "monge3d-part" }))).toBeNull();
  });

  it("writes only the files that changed, each with the part the file on disk must hold", () => {
    expect(filesToWrite(saved)).toEqual([
      { path: "assembly.mprt", content: "{a}", part: A },
      { path: "plate.mprt", content: "{c}", part: C },
    ]);
  });

  it("keeps the key of every file the folder holds after a save", () => {
    expect(knownAfter({ [B]: "old", x: "kept" }, saved)).toEqual({ [A]: "k1", [B]: "k2", [C]: "k3", x: "kept" });
  });

  it("forgets the key of a changed file the disk refused", () => {
    expect(knownAfter({ [A]: "a0", [C]: "c0" }, saved, new Set(["plate.mprt"]))).toEqual({ [B]: "k2", [C]: "k3" });
  });

  it("finds the parts a save would write above the work folder", () => {
    const above = { ...saved, files: [...saved.files, { part: B, doc: 2, name: "bolt", file: "../lib/bolt.mprt", key: "k", changed: true, why: "content" as const, content: "{b}" }] };
    expect(aboveWorkFolder(above).map((each) => each.name)).toEqual(["bolt"]);
    expect(aboveWorkFolder(saved)).toEqual([]);
  });

  it("refuses a Save As name with a folder, a forbidden character or a reserved name", () => {
    expect(partNameProblem("bracket v2")).toBeNull();
    expect(partNameProblem("../x")).not.toBeNull();
    expect(partNameProblem("a/b")).not.toBeNull();
    expect(partNameProblem("a:b")).not.toBeNull();
    expect(partNameProblem("CON")).not.toBeNull();
    expect(partNameProblem(" ")).not.toBeNull();
  });

  it("keeps a renamed part in the folder of its file", () => {
    expect(renamedPath("lib/bolt.mprt", "screw")).toBe("lib/screw.mprt");
    expect(renamedPath(undefined, "screw")).toBe("screw.mprt");
  });

  it("says what a save wrote and left", () => {
    expect(savedStatus(saved, "/w")).toBe("Saved to /w: 2 files written, 1 file unchanged");
    expect(savedStatus({ files: [saved.files[0]!], missing: [B] }, "/w")).toBe("Saved to /w: 1 file written; 1 part was not found and kept as linked");
  });

  it("keeps the key known of a file left out of a save", () => {
    const partly: SavedPartFiles = { files: [{ ...saved.files[0]!, skipped: true, content: undefined }, saved.files[2]!], missing: [] };
    expect(knownAfter({ [A]: "a0" }, partly, new Set(["plate.mprt"]))).toEqual({ [A]: "a0", [C]: "k3" });
    expect(filesToWrite(partly)).toEqual([{ path: "plate.mprt", content: "{c}", part: C }]);
    expect(savedStatus(partly, "/w")).toBe("Saved to /w: 1 file written, 1 file with changes left unsaved");
  });

  it("lists each changed file once, new or modified, and a file the disk refused", () => {
    const again: SavedPartFiles = { files: [{ ...saved.files[2]!, doc: 3 }, { part: B, doc: 2, name: "bolt", file: "lib/bolt.mprt", key: "k2", changed: false }], missing: [] };
    expect(modifiedFiles([saved, again])).toEqual([
      { doc: 1, part: A, name: "assembly", file: "assembly.mprt", state: "modified" },
      { doc: 3, part: C, name: "plate", file: "plate.mprt", state: "new" },
    ]);
    expect(modifiedFiles([saved], new Set([2])).map((each) => each.name)).toEqual(["assembly", "bolt", "plate"]);
  });

  it("lists a file the engine counts as saved only when what it shows of its components or its place changed", () => {
    const opened: SavedPartFiles = {
      files: [
        { part: A, doc: 1, name: "assembly", file: "assembly.mprt", key: "k1", changed: true, why: "new", saved: true },
        { part: B, doc: 2, name: "bolt", file: "bolt.mprt", key: "k2", changed: true, why: "path", saved: true },
        { part: C, doc: 3, name: "plate", file: "plate.mprt", key: "k3", changed: true, why: "new", saved: false },
      ],
      missing: [],
    };
    expect(modifiedFiles([opened]).map((each) => each.name)).toEqual(["bolt", "plate"]);
    expect(modifiedFiles([{ ...opened, files: [{ ...opened.files[0]!, why: "components" }] }]).map((each) => each.name)).toEqual(["assembly"]);
    expect(modifiedFiles([opened], new Set([1])).map((each) => each.name)).toEqual(["assembly", "bolt", "plate"]);
    expect(differsFromFile({ ...opened.files[0]!, why: "components", skipped: true })).toBe(true);
    expect(differsFromFile({ part: A, doc: 1, name: "assembly", file: "assembly.mprt", key: "k1", changed: false, saved: true, skipped: true })).toBe(false);
  });

  it("knows the key of each file opened that the engine counts as saved, at the place it was read from", () => {
    const opened: SavedPartFiles = {
      files: [
        { part: A, doc: 1, name: "assembly", file: "assembly.mprt", key: "k1", changed: true, why: "new", saved: true, skipped: true },
        { part: B, doc: 2, name: "bolt", file: "bolt.mprt", key: "k2", changed: true, why: "new", saved: true, skipped: true },
        { part: C, doc: 3, name: "plate", file: "plate.mprt", key: "k3", changed: true, why: "new", saved: false, skipped: true },
      ],
      missing: [],
    };
    // The bolt's file is elsewhere than where the engine would write it: never read from there.
    expect(knownOpened({ x: "kept" }, opened, { [A]: "assembly.mprt", [B]: "lib/bolt.mprt", [C]: "plate.mprt" })).toEqual({ x: "kept", [A]: "k1" });
    expect(knownOpened({ [A]: "k0" }, opened, { [A]: "assembly.mprt" })).toEqual({ [A]: "k0" });
  });

  it("names each missing part once", () => {
    const bolt: UnresolvedPart = { part: B, name: "bolt", file: "lib/bolt.mprt", box: null, assemblies: [1] };
    const missing = stillMissing([bolt, { ...bolt, assemblies: [2] }, { ...bolt, part: C, name: "nut" }]);
    expect(missing.map((each) => each.name)).toEqual(["bolt", "nut"]);
    expect(missingSummary(missing.slice(0, 1))).toBe("bolt was not found: it is drawn as its box");
    expect(missingSummary(missing)).toBe("2 parts were not found, bolt among them: they are drawn as their boxes");
    expect(missingSummary([])).toBe("");
  });

  it("draws a box only for a missing part, shown and placed through its parents", () => {
    const box = [[0, 0, 0], [10, 20, 30]];
    const tree = [
      component(1, A, {
        matrix: moved(100, 0, 0),
        children: [component(2, B, { path: [1, 2], loaded: false, doc: 0, matrix: moved(0, 5, 0), placeholder: { file: "bolt.mprt", box } })],
      }),
      component(3, B, { loaded: false, doc: 0, placeholder: { file: "bolt.mprt", box }, visible: false }),
      component(4, C, { loaded: false, doc: 0, placeholder: { file: "nut.mprt", box } }),
      component(5, B, { loaded: false, doc: 0, placeholder: { file: null, box: null } }),
    ];
    const boxes = placeholderBoxes(tree, new Set([B]));
    expect(boxes.map((each) => each.path)).toEqual([[1, 2]]);
    expect(boxes[0]!.matrix.slice(12, 15)).toEqual([100, 5, 0]);
    const edges = boxEdges(boxes[0]!);
    expect(edges).toHaveLength(24);
    const xs = edges.map((each) => each[0]);
    const zs = edges.map((each) => each[2]);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]).toEqual([100, 110, 0, 30]);
    // Each of the twelve edges is parallel to one axis and as long as the box is along it.
    const lengths = Array.from({ length: 12 }, (_, k) => Math.hypot(...[0, 1, 2].map((axis) => edges[2 * k]![axis]! - edges[2 * k + 1]![axis]!))).sort((a, b) => a - b);
    expect(lengths).toEqual([10, 10, 10, 10, 20, 20, 20, 20, 30, 30, 30, 30]);
  });
});

describe("the standard parts folder and Export Assembly", () => {
  const T = "t".repeat(32);
  const D = "d".repeat(32);
  const LIBRARY = "../Documents/Monge3D/Standard Parts";
  const file = (part: string, path: string, template?: string) => ({ part, doc: 1, name: part, file: path, key: "k", changed: false, ...(template ? { template } : {}) });
  const files = [
    file(A, "sub/frame.mprt"),
    file(B, "plate.mprt"),
    file(C, `${LIBRARY}/ISO 4762 M6x20.mprt`, T),
    file(D, "Standard Parts/ISO 4032 M6.mprt", T),
    file(T, "../shared/plate.mprt"),
  ];

  it("writes a library member to the standard parts folder, to the work folder's own when none is in reach", () => {
    expect(libraryPath("Standard Parts/ISO 4762 M6x20.mprt", LIBRARY)).toBe(`${LIBRARY}/ISO 4762 M6x20.mprt`);
    expect(libraryPath("Standard Parts/ISO 4762 M6x20.mprt", null)).toBe("Standard Parts/ISO 4762 M6x20.mprt");
    expect(libraryPath("x/ISO 7089 6.mprt", "")).toBe("ISO 7089 6.mprt");
    expect(inLibraryFolder(`${LIBRARY.toUpperCase()}/a.mprt`, LIBRARY)).toBe(true);
    expect(inLibraryFolder("Standard Parts/a.mprt", LIBRARY)).toBe(false);
    expect(inLibraryFolder("a.mprt", null)).toBe(false);
    expect(aboveWorkFolder({ files: files.map((each) => ({ ...each, changed: true })), missing: [] }, LIBRARY).map((each) => each.part)).toEqual([T]);
  });

  it("finds the library members whose file is a copy outside the standard parts folder", () => {
    expect(libraryDuplicates(files, LIBRARY, new Set([T])).map((each) => each.file)).toEqual(["Standard Parts/ISO 4032 M6.mprt"]);
    expect(libraryDuplicates(files, null, new Set([T]))).toEqual([]);
  });

  it("keeps the paths of the work folder and puts members and files above it under Standard Parts", () => {
    expect(exportPaths(files, LIBRARY, new Set([T]))).toEqual({
      [A]: "sub/frame.mprt",
      [B]: "plate.mprt",
      [C]: "Standard Parts/ISO 4762 M6x20.mprt",
      [D]: "Standard Parts/ISO 4032 M6.mprt",
      [T]: "Standard Parts/plate.mprt",
    });
    const clash = [file(A, "frame.mprt"), file(B, "../a/bolt.mprt"), file(C, "../b/Bolt.mprt")];
    expect(exportPaths(clash, null, new Set())).toEqual({ [A]: "frame.mprt", [B]: "Standard Parts/bolt.mprt", [C]: "Standard Parts/Bolt-2.mprt" });
  });
});

describe("openElsewhere", () => {
  const open = [
    { doc: 1, parts: [] },
    { doc: 2, parts: [] },
    { doc: 3, parts: [1, 4] },
  ];
  it("is false when only the parts that close hold the part", () => {
    expect(openElsewhere([2], new Set([2]), open)).toBe(false);
    expect(openElsewhere([1, 4], new Set([1, 3]), open)).toBe(false);
  });
  it("is true when an assembly left open shows the part", () => {
    expect(openElsewhere([1], new Set([1]), open)).toBe(true);
    expect(openElsewhere([2, 4], new Set([2]), open)).toBe(true);
  });
  it("is true when the part is open in a tab left open", () => {
    expect(openElsewhere([1], new Set([3]), open)).toBe(true);
  });
  it("is false with no part listed", () => {
    expect(openElsewhere([], new Set(), open)).toBe(false);
  });
});
