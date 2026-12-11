// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyOccurrence, BodyRange } from "../engine/types";
import { bodyOfComponentFace, componentBodies, componentBodyFacesOf, partDrawsAbsoluteCsys, pickedComponentPath, stepFilterChoice } from "./assemblySelection";
import { placedMeshWithin } from "../viewport/viewtools";

const occurrence = (path: number[], doc: number, faceBase: number, faceCount: number) => ({ path, doc, faceBase, faceCount, edgeBase: 0, edgeCount: 0, vertexBase: 0, vertexCount: 0 }) as unknown as AssemblyOccurrence;
const range = (name: string, firstFace: number, faceCount: number) => ({ name, feature: 1, firstFace, faceCount, firstEdge: 1 }) as unknown as BodyRange;

// A disc (doc 10, one body of 3 faces) at [1]; a subassembly [2] holding a pin (doc 20, two bodies) and a cap (doc 30).
const occurrences = [occurrence([], 1, 0, 0), occurrence([1], 10, 0, 3), occurrence([2, 3], 20, 3, 5), occurrence([2, 4], 30, 8, 6)];
const bodies: Record<number, BodyRange[]> = { 10: [range("1", 1, 3)], 20: [range("1", 1, 3), range("2", 4, 2)], 30: [range("1", 1, 6)] };
const bodiesOf = (doc: number) => bodies[doc];

describe("pickedComponentPath", () => {
  it("designates the lowest component under the cursor", () => {
    expect(pickedComponentPath([2, 3], "entire", null)).toEqual([2, 3]);
    expect(pickedComponentPath([2, 3], "workPartAndComponents", [2])).toEqual([2, 3]);
  });
  it("stops at the first level under the work part within the work part only", () => {
    expect(pickedComponentPath([2, 3, 5], "workPart", null)).toEqual([2]);
    expect(pickedComponentPath([2, 3, 5], "workPart", [2])).toEqual([2, 3]);
  });
});

describe("bodyOfComponentFace", () => {
  it("finds the body of the part a face of an occurrence lies in", () => {
    expect(bodyOfComponentFace(occurrences, 2, bodiesOf)?.body).toBe("1");
    const second = bodyOfComponentFace(occurrences, 7, bodiesOf);
    expect([second?.occurrence.doc, second?.body]).toEqual([20, "2"]);
  });
  it("leaves faces outside the components", () => {
    expect(bodyOfComponentFace(occurrences, 15, bodiesOf)).toBeNull();
  });
  it("gives every face of that body, by its id in the assembly", () => {
    expect(componentBodyFacesOf(occurrences, 7, bodiesOf)).toEqual([7, 8]);
    expect(componentBodyFacesOf(occurrences, 15, bodiesOf)).toEqual([]);
  });
});

describe("componentBodies", () => {
  it("gives the body of a face, by part", () => {
    expect(componentBodies([{ kind: "face", id: 4 }, { kind: "face", id: 5 }], occurrences, bodiesOf)).toEqual([{ doc: 20, bodies: ["1"] }]);
  });
  it("gives every body of the parts under a component", () => {
    expect(componentBodies([{ kind: "component", id: 3, path: [2, 3] }], occurrences, bodiesOf)).toEqual([{ doc: 20, bodies: ["1", "2"] }]);
    expect(componentBodies([{ kind: "component", id: 2, path: [2] }], occurrences, bodiesOf)).toEqual([
      { doc: 20, bodies: ["1", "2"] },
      { doc: 30, bodies: ["1"] },
    ]);
  });
  it("leaves out what is not of a component", () => {
    expect(componentBodies([{ kind: "feature", id: 1 }, { kind: "body", id: 1 }, { kind: "face", id: 99 }], occurrences, bodiesOf)).toEqual([]);
  });
});

describe("stepFilterChoice", () => {
  it("keeps the filter in force when the step takes it", () => {
    expect(stepFilterChoice("component", ["component", "body"], "body")).toBe("component");
  });
  it("starts on the preferred type, else the first", () => {
    expect(stepFilterChoice("none", ["component", "body"], "body")).toBe("body");
    expect(stepFilterChoice("none", ["component", "body"])).toBe("component");
    expect(stepFilterChoice("face", ["body"])).toBe("body");
  });
});

describe("placedMeshWithin", () => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1];
  const square = [0, 0, 0, 1, 0, 0, 1, 1, 0];
  const inBox = ([x, y]: [number, number, number]) => x >= 0 && x <= 2 && y >= 0 && y <= 2;
  it("holds when every placed vertex is inside", () => {
    expect(placedMeshWithin(square, identity, inBox)).toBe(true);
  });
  it("fails when one is outside, or there is none", () => {
    expect(placedMeshWithin(square, moved, inBox)).toBe(false);
    expect(placedMeshWithin([], identity, inBox)).toBe(false);
  });
});

describe("partDrawsAbsoluteCsys", () => {
  it("leaves DCS (0) to the components while a component is the work part, never in the part's own window", () => {
    expect(partDrawsAbsoluteCsys(false, false)).toBe(true);
    expect(partDrawsAbsoluteCsys(true, false)).toBe(false);
    expect(partDrawsAbsoluteCsys(true, true)).toBe(true);
  });
});
