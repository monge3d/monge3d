// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { journalApi, type JournalEngine, type JournalHost } from "./api";

const at = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** An assembly, document 4, of a fixed base (part 7) and a top (part 8) holding a nested component (part 9). */
function assembly() {
  const sent: unknown[][] = [];
  const keep = (name: string, answer: unknown = undefined) => async (...args: unknown[]) => (sent.push([name, ...args]), answer);
  const nested = { id: 3, path: [2, 3], name: "pin", partName: "pin", doc: 9, loaded: true, matrix: at(0, 0, 1), children: [], suppressed: false };
  const fake = {
    assemblyState: async () => ({
      components: [
        { id: 1, path: [1], name: "base", partName: "plate", doc: 7, loaded: true, matrix: at(0, 0, 0), children: [], suppressed: false, position: "fixed", dof: { count: 0, translations: [], rotations: [] } },
        { id: 2, path: [2], name: "top", partName: "cover", doc: 8, loaded: true, matrix: at(10, 0, 5), children: [nested], suppressed: false, position: "partiallyConstrained", dof: { count: 3, translations: [], rotations: [] } },
      ],
      constraints: [{ id: 4, type: "fix", a: { occurrence: [1] }, suppressed: false, status: "solved", message: "" }],
      solved: true,
      dof: 3,
    }),
    assemblyStateInContext: async () => ({
      workPart: { occurrence: [], doc: 4 },
      explosions: [{ id: 5, name: "Exploded", offsets: 0, tracelines: 0 }],
      patterns: [{ id: 6, layout: "circular", seed: 2, components: [10, 11], error: "" }],
    }),
    selectQuery: keep("select.query", { kind: "face", ids: [2], count: 1 }),
    entityNames: async (doc: number) => (doc === 4 ? { faces: [], edges: [], vertices: [], bodies: [] } : { faces: [`${doc}:a`, `${doc}:b`], edges: [], vertices: [], bodies: [] }),
    updateConstraint: keep("constraint.update", { id: 4, status: "solved", message: "" }),
    removeConstraint: keep("constraint.remove"),
    reverseConstraint: keep("constraint.reverse", { id: 4, status: "solved", message: "", constraint: {} }),
    updateComponents: keep("component.update"),
    addComponentPattern: keep("componentPattern.add", { id: 6, components: [10, 11, 12], assembly: 4 }),
    interference: keep("assembly.interference", { a: [1], b: [2], type: "soft", volume: 0, distance: 0.5, pointA: [0, 0, 0], pointB: [0.5, 0, 0], keptBodies: 0 }),
    clearance: keep("assembly.clearance", { pairs: [{ a: [1], b: [2], type: "hard", volume: 3, distance: 0, bodies: [0] }], checked: 1, apart: 0, candidates: 1, complete: true, unchecked: [], clearance: 0, keptBodies: 1 }),
    mirrorComponents: keep("assembly.mirror", []),
    fitFastener: keep("library.fit", { diameter: 6.6, thickness: 16, hole: "through", sizes: ["M6"], size: "M6", lengths: [25], length: 25, screws: ["ISO 4762"] }),
    insertFastener: keep("library.insert", { components: [20, 21, 22], constraints: [30], members: ["ISO 4762 M6x25"], files: [] }),
  };
  return { sent, fake: fake as unknown as JournalEngine };
}

const host: JournalHost = { name: "bench", save: async () => undefined, createPart: async () => 9, show: async () => undefined };

describe("the journal API of assemblies", () => {
  it("lists components with what their constraints leave them, the constraints and the assembly's freedom", async () => {
    const { fake } = assembly();
    const api = journalApi(fake, 4, host);
    expect((await api.components()).map(({ id, position, dof, suppressed }) => ({ id, position, dof, suppressed }))).toEqual([
      { id: 1, position: "fixed", dof: 0, suppressed: false },
      { id: 2, position: "partiallyConstrained", dof: 3, suppressed: false },
    ]);
    expect(await api.constraints()).toEqual([{ id: 4, type: "fix", a: { occurrence: [1] }, suppressed: false, status: "solved", message: "" }]);
    expect(await api.assemblyStatus()).toEqual({ solved: true, dof: 3 });
  });

  it("finds the faces of a component's part where the component lies, answered with the part's names", async () => {
    const { sent, fake } = assembly();
    const api = journalApi(fake, 4, host);
    expect(await api.findFaces({ component: [2, 3], normal: [0, 0, 1] })).toEqual({ ids: [2], names: ["9:b"] });
    expect(sent).toEqual([["select.query", { normal: [0, 0, 1], doc: 9, kind: "face", placement: at(10, 0, 6) }]]);
    await expect(api.findFaces({ normal: [0, 0, 1] })).rejects.toThrow('the current part is an assembly and has no face of its own: { component: id } finds those of a component\'s part; components: 1 "base", 2 "top"');
    await expect(api.findFaces({ component: 5 })).rejects.toThrow('the current part has no component 5; components: 1 "base", 2 "top"');
    await expect(api.findFaces({ component: [2, 7] })).rejects.toThrow('no component 2/7; components at the level of 7: 3 "pin"');
    await expect(api.findFaces({ component: "top" as never })).rejects.toThrow("a component is its id from components()");
  });

  it("edits, reverses and removes constraints by id, and refuses an id the assembly does not have with those it has", async () => {
    const { sent, fake } = assembly();
    const api = journalApi(fake, 4, host);
    expect(await api.editConstraint(4, { value: 3 })).toEqual({ id: 4, status: "solved", message: "" });
    expect(await api.reverseConstraint(4)).toEqual({ id: 4, status: "solved", message: "" });
    await expect(api.removeConstraint(9)).rejects.toThrow("no constraint 9; constraints: 4 fix");
    await api.suppressComponent([1, 2]);
    expect(sent).toEqual([
      ["constraint.update", 4, 4, { value: 3 }],
      ["constraint.reverse", 4, 4],
      ["component.update", 4, [1, 2], { suppressed: true }],
    ]);
  });

  it("makes a component pattern and refuses a layout without what it needs, saying the forms", async () => {
    const { sent, fake } = assembly();
    const api = journalApi(fake, 4, host);
    const ring = { seed: 2, layout: "circular" as const, axis: { point: [0, 0, 0] as [number, number, number], direction: [0, 0, 1] as [number, number, number] }, angular: { count: 4, span: 360, spacing: "countAndSpan" as const } };
    expect(await api.addComponentPattern(ring)).toEqual({ id: 6, components: [10, 11, 12] });
    expect(sent).toEqual([["componentPattern.add", 4, ring]]);
    await expect(api.addComponentPattern({ seed: 2, layout: "polar" as never })).rejects.toThrow('layout is linear, circular or reference: { seed, layout: "linear"');
    await expect(api.addComponentPattern({ seed: 2, layout: "circular" })).rejects.toThrow("a circular pattern takes axis { point, direction } and angular");
    await expect(api.addComponentPattern({ seed: 8, layout: "linear", direction1: { direction: [1, 0, 0], count: 2, pitch: 5 } })).rejects.toThrow("no component 8");
    expect(await api.componentPatterns()).toEqual([{ id: 6, layout: "circular", seed: 2, components: [10, 11], error: "" }]);
    await expect(api.removeComponentPattern(7)).rejects.toThrow("no component pattern 7; patterns: 6 circular");
  });

  it("answers interference and clearance without the solids the engine keeps for the view", async () => {
    const { fake } = assembly();
    const api = journalApi(fake, 4, host);
    expect(await api.interference(1, 2)).toEqual({ a: [1], b: [2], type: "soft", volume: 0, distance: 0.5, pointA: [0, 0, 0], pointB: [0.5, 0, 0] });
    expect(await api.clearance()).toEqual({ pairs: [{ a: [1], b: [2], type: "hard", volume: 3, distance: 0 }], checked: 1, complete: true, clearance: 0 });
    await expect(api.clearance({ components: 1 as never })).rejects.toThrow("components is a list of components");
  });

  it("mirrors about a plane given by a point and a normal, and inserts a fastener the size the hole takes", async () => {
    const { sent, fake } = assembly();
    const api = journalApi(fake, 4, host);
    await api.mirrorComponents(2, { point: [0, 0, 0], normal: [2, 0, 0] });
    const hole = { occurrence: [1], ref: { type: "face" as const, name: "hole:2:wall" } };
    expect(await api.insertFastener(hole)).toMatchObject({ components: [20, 21, 22], screw: "ISO 4762", size: "M6", length: 25 });
    expect(sent).toEqual([
      ["assembly.mirror", 4, [2], { type: "frame", frame: { origin: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], normal: [1, 0, 0] } }, {}],
      ["library.fit", 4, hole, { reverse: false }],
      ["library.insert", 4, hole, { screw: "ISO 4762", size: "M6", length: 25, washer: true, nut: true, reverse: false }],
    ]);
  });

  it("refuses an exploded view the assembly does not have, with those it has", async () => {
    const { fake } = assembly();
    const api = journalApi(fake, 4, host);
    expect(await api.explosions()).toEqual([{ id: 5, name: "Exploded", offsets: 0, tracelines: 0 }]);
    await expect(api.explode(9, [2], { type: "delta", delta: [0, 0, 10] })).rejects.toThrow('no exploded view 9; exploded views: 5 "Exploded"');
  });
});

describe("the placements a journal gives a component", () => {
  it("are sent as the rigid frame they stand for, by addComponent, placeComponent and a csysToCsys move", async () => {
    const sent: unknown[][] = [];
    const keep = (name: string, answer: unknown = undefined) => async (...args: unknown[]) => (sent.push([name, ...args]), answer);
    const engine = {
      addComponent: keep("component.add", { id: 11, doc: 9, part: "p" }),
      setComponentTransform: keep("component.setTransform", { id: 11 }),
      moveComponents: keep("component.move", []),
      assemblyState: async () => ({ components: [{ id: 11, path: [11], doc: 9, partName: "axle", loaded: true, children: [] }] }),
    } as unknown as JournalEngine;
    const api = journalApi(engine, 4, host);
    await api.addComponent(9, "axle", { origin: [1, 2, 3], zAxis: [0, 0, -1] });
    await api.placeComponent(11, { origin: [10, 0, 0], rotate: { axis: "Z", angle: 90 } });
    await api.moveComponent(11, { type: "csysToCsys", from: { origin: [0, 0, 0] }, to: { origin: [0, 0, 5], zAxis: [0, 1, 0] } as never });
    const rounded = (values: number[]) => values.map((each) => Math.round(each * 1e9) / 1e9 + 0);
    const [added, placed, moved] = sent as [unknown[], unknown[], unknown[]];
    const transform = (added[3] as { transform: Record<string, number[]> }).transform;
    expect([transform.x, transform.y, transform.z].map((each) => rounded(each ?? []))).toEqual([[1, 0, 0], [0, -1, 0], [0, 0, -1]]);
    expect(placed.slice(0, 3)).toEqual(["component.setTransform", 4, 11]);
    const turned = placed[3] as Record<string, number[]>;
    expect([turned.origin, turned.x, turned.y].map((each) => rounded(each ?? []))).toEqual([[10, 0, 0], [0, 1, 0], [-1, 0, 0]]);
    const motion = moved[3] as { to: Record<string, number[]> };
    expect(rounded(motion.to.z ?? [])).toEqual([0, 1, 0]);
    await expect(api.placeComponent(11, { origin: [0, 0, 0], x: [0, 0, 1], y: [0, 1, 0], z: [0, 0, 1] })).rejects.toThrow("x, y and z must be unit axes at right angles");
  });
});
