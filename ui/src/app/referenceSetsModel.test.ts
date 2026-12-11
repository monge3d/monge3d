// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Arrangement, Feature, Mesh, ReferenceSet } from "../engine/types";
import { AUTOMATIC_SETS, arrangementDeleteProblem, automaticSetLock, meshOfBodies, MODEL_HOLDS_BODIES, modelHolds, narrows, nextArrangementName, referenceFeatures, referenceSetEntries, referenceSetLabel, referenceSetNameProblem, toggled } from "./referenceSetsModel";

/** Two bodies: faces 1-2 and edges 1-3 for the first, face 3 and edges 4-5 for the second; one triangle per face. */
const mesh: Mesh = {
  faceRanges: Uint32Array.from([1, 0, 3, 2, 3, 3, 3, 6, 3]),
  edgeRanges: Uint32Array.from([1, 0, 2, 2, 2, 2, 3, 4, 2, 4, 6, 2, 5, 8, 2]),
  positions: new Float32Array(27),
  normals: new Float32Array(27),
  indices: Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]),
  edgePositions: new Float32Array(30),
  bodyRanges: Uint32Array.from([1, 2, 1, 3, 3, 1, 4, 2]),
};

const set = (id: number, name: string): ReferenceSet => ({ id, name, bodies: [], features: [], components: [], autoComponents: false });
const arrangement = (id: number, name: string, active = false): Arrangement => ({ id, name, active, default: id === 1 });

describe("meshOfBodies", () => {
  it("keeps the faces and edges of the bodies held, with their ids", () => {
    const second = meshOfBodies(mesh, [1]);
    expect([...second.faceRanges]).toEqual([3, 0, 3]);
    expect([...second.indices]).toEqual([6, 7, 8]);
    expect([...second.edgeRanges]).toEqual([4, 6, 2, 5, 8, 2]);
    expect([...second.bodyRanges]).toEqual([3, 1, 4, 2]);
    expect(second.positions).toBe(mesh.positions);
  });
  it("renumbers the first index of each face it keeps", () => {
    const first = meshOfBodies(mesh, [0]);
    expect([...first.faceRanges]).toEqual([1, 0, 3, 2, 3, 3]);
    expect([...first.indices]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(first.edgeRanges.length).toBe(9);
  });
  it("draws nothing for no body", () => {
    expect(meshOfBodies(mesh, []).indices.length).toBe(0);
  });
});

describe("narrows", () => {
  it("is true only when bodies are left out", () => {
    expect(narrows(undefined, 2)).toBe(false);
    expect(narrows([0, 1], 2)).toBe(false);
    expect(narrows([1], 2)).toBe(true);
    expect(narrows([], 2)).toBe(true);
  });
});

describe("referenceSetEntries", () => {
  it("lists Model, Entire Part, Empty, then the sets of the part, the one shown checked", () => {
    const entries = referenceSetEntries([set(4, "SIMPLE")], "SIMPLE", 4);
    expect(entries.map((each) => each.label)).toEqual(["Model", "Entire Part", "Empty", "SIMPLE"]);
    expect(entries.filter((each) => each.current).map((each) => each.choice)).toEqual([4]);
    expect(referenceSetEntries([], "model").find((each) => each.current)?.label).toBe("Model");
  });
  it("names the automatic sets", () => {
    expect(referenceSetLabel("entire")).toBe("Entire Part");
    expect(referenceSetLabel("SIMPLE")).toBe("SIMPLE");
  });
});

describe("referenceSetNameProblem", () => {
  const sets = [set(1, "Simple")];
  it("refuses an empty name, an automatic one and one taken whatever the case", () => {
    expect(referenceSetNameProblem(" ", sets, null)).not.toBe("");
    expect(referenceSetNameProblem("MODEL", sets, null)).not.toBe("");
    expect(referenceSetNameProblem("Entire Part", sets, null)).not.toBe("");
    expect(referenceSetNameProblem("SIMPLE", sets, null)).not.toBe("");
  });
  it("lets a set keep its own name and takes a new one", () => {
    expect(referenceSetNameProblem("SIMPLE", sets, 1)).toBe("");
    expect(referenceSetNameProblem("LIGHT", sets, null)).toBe("");
  });
});

describe("referenceFeatures", () => {
  it("keeps the features that make datums, points, curves and sketches", () => {
    const features = ["block", "datumPlane", "sketch", "point", "extrude", "helix"].map((type, index) => ({ id: index + 1, type }) as unknown as Feature);
    expect(referenceFeatures(features).map((each) => each.type)).toEqual(["datumPlane", "sketch", "point", "helix"]);
  });
});

describe("arrangements", () => {
  it("names a new arrangement with the first number not taken", () => {
    expect(nextArrangementName([arrangement(1, "Arrangement 1")])).toBe("Arrangement 2");
    expect(nextArrangementName([arrangement(1, "Arrangement 1"), arrangement(2, "arrangement 3")])).toBe("Arrangement 4");
    expect(nextArrangementName([], "Open copy")).toBe("Open copy 1");
  });
  it("keeps the last arrangement and the one in use", () => {
    expect(arrangementDeleteProblem([arrangement(1, "A", true)], 1)).not.toBe("");
    const two = [arrangement(1, "A", true), arrangement(2, "B")];
    expect(arrangementDeleteProblem(two, 1)).not.toBe("");
    expect(arrangementDeleteProblem(two, 2)).toBe("");
  });
  it("toggles an item in a list", () => {
    expect(toggled([1, 2], 2)).toEqual([1]);
    expect(toggled([1], 2)).toEqual([1, 2]);
  });
});

describe("the sets every part has", () => {
  it("lists Empty, Entire Part and Model, of which only Model can be edited", () => {
    expect(AUTOMATIC_SETS.map((each) => each.label)).toEqual(["Empty", "Entire Part", "Model"]);
    expect(automaticSetLock("model")).toBe("");
    expect(automaticSetLock("entire")).toBe("Entire Part cannot be edited");
    expect(automaticSetLock("empty")).toBe("Empty cannot be edited");
    expect(MODEL_HOLDS_BODIES).toMatch(/^Model holds bodies and components only/);
  });

  it("reads Model by what it leaves out, so that a body made later is in it", () => {
    const model = { bodiesOut: ["2"], componentsOut: [7] };
    expect(modelHolds(model, "bodies", "1")).toBe(true);
    expect(modelHolds(model, "bodies", "2")).toBe(false);
    expect(modelHolds(model, "bodies", "9")).toBe(true);
    expect(modelHolds(model, "components", 7)).toBe(false);
    expect(modelHolds(model, "components", 8)).toBe(true);
  });
});
