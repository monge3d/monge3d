// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { journalApi, type JournalEngine, type JournalHost } from "./api";

const at = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** An assembly, document 4, of a base (part 7) and a top (part 8) holding a nested component. */
function assembly() {
  const sent: unknown[][] = [];
  const keep = (name: string, answer: unknown = undefined) => async (...args: unknown[]) => (sent.push([name, ...args]), answer);
  const nested = { id: 3, path: [2, 3], name: "pin", partName: "pin", doc: 9, loaded: true, matrix: at(0, 0, 1), children: [], suppressed: false };
  const fake = {
    assemblyState: async () => ({
      components: [
        { id: 1, path: [1], name: "base", partName: "plate", doc: 7, loaded: true, matrix: at(0, 0, 0), children: [], suppressed: false, referenceSet: "model" },
        { id: 2, path: [2], name: "top", partName: "cover", doc: 8, loaded: true, matrix: at(10, 0, 5), children: [nested], suppressed: false, referenceSet: "entire", individuallyPositioned: true },
      ],
      constraints: [],
      solved: true,
      dof: 0,
    }),
    assemblyStateInContext: async () => ({ workPart: { occurrence: [], doc: 4 }, explosions: [{ id: 5, name: "Exploded", offsets: 0, tracelines: 0 }], patterns: [] }),
    arrangementsAndSets: async () => ({
      arrangements: [{ id: 1, name: "Arrangement 1", active: true, default: true }],
      activeArrangement: 1,
      defaultArrangement: 1,
      referenceSets: [{ id: 3, name: "base only", bodies: ["block:1"], features: [], components: [], autoComponents: false }],
      currentReferenceSet: null,
      modelSet: { bodiesOut: [], componentsOut: [] },
    }),
    entityNames: async () => ({ faces: [], edges: [], vertices: [], bodies: [{ name: "block:1" }] }),
    documentState: async () => ({ features: [{ id: 6 }] }),
    updateComponent: keep("component.update"),
    createComponent: keep("component.create", { id: 9, doc: 12, part: "bracket", features: [], deleted: 0 }),
    explosionState: async () => ({ id: 5, name: "Exploded", offsets: [], occurrences: [], tracelines: [{ id: 8, occurrence: [1], points: [[0, 0, 0], [0, 0, 1]] }] }),
    removeTraceline: keep("explosion.removeTraceline", { id: 5, tracelines: [] }),
    interpartLinks: async () => [{ kind: "geometry", doc: 4, feature: 6, state: "upToDate", source: "plate", part: "cover" }],
    updateReferenceSet: keep("referenceSet.update"),
    createReferenceSet: keep("referenceSet.create", 4),
    copyComponents: keep("component.copy", { assembly: "a", components: [{ source: 1 }], constraints: [] }),
    pasteComponents: keep("component.paste", { components: [{ source: 1, id: 20 }], constraints: [], dropped: [] }),
    useArrangement: keep("arrangement.use", []),
  };
  return { sent, fake: fake as unknown as JournalEngine };
}

const host: JournalHost = { name: "bench", save: async () => undefined, createPart: async () => 9, show: async () => undefined };

describe("the journal API of components, reference sets, arrangements and links", () => {
  it("sets the properties of a component, its reference set found in its part by name", async () => {
    const { sent, fake } = assembly();
    const api = journalApi(fake, 4, host);
    const read = await api.setComponentProperties(2, { referenceSet: "base only", individuallyPositioned: false });
    expect(sent).toEqual([["component.update", 4, 2, { referenceSet: 3, individuallyPositioned: false }]]);
    expect(read).toMatchObject({ id: 2, referenceSet: "entire", individuallyPositioned: true });
  });

  it("refuses what it does not know and says what there is", async () => {
    const { sent, fake } = assembly();
    const api = journalApi(fake, 4, host);
    await expect(api.setComponentProperties(7, { referenceSet: "model" })).rejects.toThrow(/no component 7; components: 1 "base", 2 "top"/);
    await expect(api.setComponentProperties(1, { referenceSet: "other" })).rejects.toThrow(/has no reference set "other"; its sets: 3 "base only", or model, entire, empty/);
    await expect(api.setComponentProperties(1, { arrangement: "closed" })).rejects.toThrow(/no arrangement "closed"; arrangements: 1 "Arrangement 1"/);
    await expect(api.setComponentProperties(1, { colour: "red" } as never)).rejects.toThrow(/takes referenceSet, individuallyPositioned, arrangement, referenceOnly, nonSectioned; not colour/);
    await expect(api.setComponentProperties(1, {})).rejects.toThrow(/give at least one of/);
    await expect(api.setComponentProperties([2, 3], { referenceOnly: true })).rejects.toThrow(/nested: part.usePart\(doc\) of its assembly/);
    await expect(api.editReferenceSet("none", { name: "x" })).rejects.toThrow(/no reference set "none"; reference sets: 3 "base only" or "model"/);
    await expect(api.editReferenceSet("model", { name: "x" })).rejects.toThrow(/Model is edited by add and remove/);
    await expect(api.createReferenceSet({ bodies: ["ghost"] })).rejects.toThrow(/has no body ghost; bodies: block:1/);
    await expect(api.createReferenceSet({ components: [9] })).rejects.toThrow(/has no component 9; components: 1, 2/);
    await expect(api.newComponent({ bodies: ["ghost"] })).rejects.toThrow(/has no body ghost; bodies of the assembly: block:1/);
    await expect(api.newComponent({ origin: "here" as never })).rejects.toThrow(/origin is "wcs"/);
    await expect(api.useArrangement(3)).rejects.toThrow(/no arrangement 3/);
    await expect(api.pasteComponents()).rejects.toThrow(/nothing is copied/);
    await expect(api.removeTraceline(5, 99)).rejects.toThrow(/has no trace line 99; its trace lines: 8/);
    await expect(api.createTraceline(9, 1)).rejects.toThrow(/no exploded view 9; exploded views: 5 "Exploded"/);
    await expect(api.breakInterpartLink({ feature: 99 })).rejects.toThrow(/no such link; its links: \{ feature: 6 \} from plate/);
    await expect(api.linkGeometry({ kind: "volume" as never, source: { occurrence: [1] } })).rejects.toThrow(/kind is body, mirrorBody/);
    await expect(api.linkGeometry({ kind: "mirrorBody", source: { occurrence: [1] } })).rejects.toThrow(/takes plane/);
    await expect(api.linkGeometry({ kind: "body", source: {} as never })).rejects.toThrow(/is the geometry of a component/);
    await expect(api.linkGeometry({ kind: "body", source: { occurrence: [8] } })).rejects.toThrow(/no component 8/);
    expect(sent).toEqual([]);
  });

  it("holds what a copy took for the paste of the run, offset as given", async () => {
    const { sent, fake } = assembly();
    const api = journalApi(fake, 4, host);
    expect(await api.copyComponents([1])).toEqual({ components: 1, constraints: 0 });
    expect(await api.pasteComponents([20, 0, 0])).toEqual({ components: [{ source: 1, id: 20 }], constraints: [], dropped: [] });
    expect(sent.map((each) => each[0])).toEqual(["component.copy", "component.paste"]);
    expect(sent[1]?.[3]).toEqual([20, 0, 0]);
  });

  it("makes a reference set after checking its bodies, and edits Model by add and remove", async () => {
    const { sent, fake } = assembly();
    const api = journalApi(fake, 4, host);
    expect(await api.createReferenceSet({ name: "block", bodies: ["block:1"], features: [6] })).toBe(4);
    await api.editReferenceSet("model", { add: { bodies: ["block:1"] }, remove: { components: [2] } });
    expect(sent).toEqual([
      ["referenceSet.create", 4, { name: "block", bodies: ["block:1"], features: [6] }],
      ["referenceSet.update", 4, "model", { add: { bodies: ["block:1"] }, remove: { components: [2] } }],
    ]);
  });
});
