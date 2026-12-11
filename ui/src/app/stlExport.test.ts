// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyComponent, AssemblyOccurrence } from "../engine/types";
import { assemblyStlFiles, ownPlacement, partStlBodies } from "./stlExport";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const moved = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];

const component = (id: number, name: string, bodies: number, children: AssemblyComponent[] = [], parent: number[] = []): AssemblyComponent =>
  ({ id, path: [...parent, id], name, bodies, children }) as unknown as AssemblyComponent;
const occurrence = (path: number[], doc: number, matrix: number[], extra: Partial<AssemblyOccurrence> = {}): AssemblyOccurrence =>
  ({ path, doc, matrix, visible: true, referenceSet: "model", ...extra }) as unknown as AssemblyOccurrence;

// A plate, a pair holding two bolts of one part, and a hidden spacer.
const assembly = {
  components: [component(1, "plate", 1), component(2, "pair", 0, [component(3, "bolt", 1, [], [2]), component(4, "bolt", 1, [], [2])]), component(5, "spacer", 1)],
  occurrences: [
    occurrence([], 10, IDENTITY),
    occurrence([1], 11, IDENTITY),
    occurrence([2], 12, moved(50)),
    occurrence([2, 3], 13, moved(60)),
    occurrence([2, 4], 13, moved(70), { bodies: [0] }),
    occurrence([5], 14, moved(80), { visible: false }),
  ],
};

describe("assemblyStlFiles", () => {
  it("puts every shown component with bodies in one file where the assembly places it", () => {
    const files = assemblyStlFiles(assembly, "rig", "one", "assembly", 0);
    expect(files.map((each) => each.name)).toEqual(["rig.stl"]);
    expect(files[0]!.placed).toEqual([
      { doc: 11, matrix: IDENTITY, bodies: null },
      { doc: 13, matrix: moved(60), bodies: null },
      { doc: 13, matrix: moved(70), bodies: [0] },
    ]);
  });

  it("writes one file per component, named after it, a repeated name numbered", () => {
    const files = assemblyStlFiles(assembly, "rig", "perComponent", "assembly", 0);
    expect(files.map((each) => each.name)).toEqual(["rig-plate.stl", "rig-bolt.stl", "rig-bolt-2.stl"]);
    expect(files[2]!.placed[0]!.matrix).toEqual(moved(70));
  });

  it("writes each component in the coordinates of its part when asked, the assembly's own bodies under its name", () => {
    const files = assemblyStlFiles(assembly, "rig", "perComponent", "part", 2);
    expect(files.map((each) => each.name)).toEqual(["rig.stl", "rig-plate.stl", "rig-bolt.stl", "rig-bolt-2.stl"]);
    expect(files.every((each) => each.placed[0]!.matrix.every((value, k) => value === IDENTITY[k]))).toBe(true);
  });

  it("writes only the components selected, a subassembly with what it holds", () => {
    expect(assemblyStlFiles(assembly, "rig", "perComponent", "assembly", 2, [[2]]).map((each) => each.name)).toEqual(["rig-bolt.stl", "rig-bolt-2.stl"]);
    expect(assemblyStlFiles(assembly, "rig", "one", "assembly", 2, [[1], [2, 4]])[0]!.placed.map((each) => each.doc)).toEqual([11, 13]);
    expect(assemblyStlFiles(assembly, "rig", "one", "assembly", 2, [[5]])).toEqual([]);
  });

  it("writes the bodies of a part selected, in the order of the part, or all of them", () => {
    const bodies = [{ name: "1" }, { name: "2" }, { name: "3" }];
    expect(partStlBodies(bodies, [])).toEqual([0, 1, 2]);
    expect(partStlBodies(bodies, ["3", "1"])).toEqual([0, 2]);
    expect(ownPlacement(7, [0, 2])).toEqual({ doc: 7, matrix: IDENTITY, bodies: [0, 2] });
  });

  it("writes nothing when no component shows a body", () => {
    expect(assemblyStlFiles({ components: [], occurrences: [occurrence([], 10, IDENTITY)] }, "rig", "one", "assembly", 0)).toEqual([]);
  });
});
