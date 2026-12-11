// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { AssemblyConstraint, AssemblyOccurrence } from "../engine/types";
import { constraintGlyph, constraintSymbols, convertChoices, edgePoint, facePoint, freedomMarks, freedomStatus, meshBox, symbolTone } from "./constraintSymbols";

const translate = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const occurrence = (path: number[], doc: number, matrix: number[]): AssemblyOccurrence => ({ path, part: `p${doc}`, doc, matrix, visible: true, referenceSet: "model", faceBase: 0, edgeBase: 0, vertexBase: 0, faceCount: 1, edgeCount: 1, vertexCount: 0 }) as AssemblyOccurrence;
// One square face 1 (z = 0, from 0 to 2) and one edge 1 along x.
const mesh = {
  faceRanges: new Uint32Array([1, 0, 6]),
  edgeRanges: new Uint32Array([1, 0, 3]),
  positions: new Float32Array([0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  edgePositions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]),
};
const names = { faces: ["top"], edges: ["front"], vertices: [] };
const constraint = (patch: Partial<AssemblyConstraint>): AssemblyConstraint => ({ id: 1, type: "touchAlign", a: { occurrence: [1], ref: { type: "face", name: "top" } }, b: { occurrence: [2], ref: { type: "edge", id: 1 } }, suppressed: false, status: "solved", message: "", ...patch }) as AssemblyConstraint;

describe("symbols of constraints", () => {
  it("colours by status, suppressed and inactive grey", () => {
    expect(symbolTone("solved", false)).toBe("solved");
    expect(symbolTone("redundant", false)).toBe("redundant");
    expect(symbolTone("conflicting", false)).toBe("conflicting");
    expect(symbolTone("lost", false)).toBe("conflicting");
    expect(symbolTone("notConverged", false)).toBe("conflicting");
    expect(symbolTone("inactive", false)).toBe("inactive");
    expect(symbolTone("solved", true)).toBe("inactive");
  });

  it("names a Touch Align by the solution it holds", () => {
    expect(constraintGlyph({ type: "touchAlign" })).toBe("T");
    expect(constraintGlyph({ type: "touchAlign", aligned: true })).toBe("A");
    expect(constraintGlyph({ type: "touchAlign", orientation: "align" })).toBe("A");
    expect(constraintGlyph({ type: "touchAlign", orientation: "inferCenterAxis" })).toBe("◎");
    expect(constraintGlyph({ type: "parallel" })).toBe("∥");
  });

  it("finds faces and edges in their part", () => {
    expect(facePoint(mesh, 1)).toEqual([1, 1, 0]);
    expect(facePoint(mesh, 2)).toBeNull();
    expect(edgePoint(mesh, 1)).toEqual([1, 0, 0]);
    expect(meshBox(mesh)).toEqual({ centre: [1, 1, 0], radius: Math.SQRT2 });
  });

  it("puts a symbol half-way between its objects where the components are", () => {
    const occurrences = [occurrence([1], 10, translate(0, 0, 5)), occurrence([2], 10, translate(10, 0, 0))];
    const symbols = constraintSymbols([constraint({}), constraint({ id: 2, type: "fix", a: { occurrence: [2] }, b: undefined, status: "conflicting" })], occurrences, () => names, () => mesh, new Set());
    expect(symbols).toHaveLength(2);
    expect(symbols[0]).toMatchObject({ id: 1, glyph: "T", tone: "solved", ends: [[1, 1, 5], [11, 0, 0]], at: [6, 0.5, 2.5] });
    expect(symbols[1]).toMatchObject({ id: 2, glyph: "F", tone: "conflicting", at: [11, 1, 0] });
  });

  it("leaves out hidden constraints and those with nothing to stand on", () => {
    const occurrences = [occurrence([1], 10, translate(0, 0, 0))];
    expect(constraintSymbols([constraint({})], occurrences, () => names, () => mesh, new Set([1]))).toHaveLength(0);
    expect(constraintSymbols([constraint({ a: { occurrence: [3] }, b: { occurrence: [4] } })], occurrences, () => names, () => mesh, new Set())).toHaveLength(0);
  });
});

describe("degrees of freedom", () => {
  it("draws a double arrow for each free translation and an arc for each free rotation", () => {
    const marks = freedomMarks({ count: 2, translations: [[0, 0, 2]], rotations: [{ axis: [0, 0, 1], point: [5, 5, 0] }] }, [5, 5, 3], 10);
    expect(marks.translations).toEqual([[[5, 5, -7], [5, 5, 13]]]);
    expect(marks.rotations).toHaveLength(1);
    const arc = marks.rotations[0]!;
    expect(arc).toHaveLength(25);
    for (const p of arc) {
      expect(p[2]).toBeCloseTo(3);
      expect(Math.hypot(p[0] - 5, p[1] - 5)).toBeCloseTo(7);
    }
  });

  it("says when nothing is left", () => {
    expect(freedomStatus({ name: "pin", partName: "pin", position: "fullyConstrained", dof: { count: 0, translations: [], rotations: [] } })).toBe("pin: there are no degrees of freedom");
    expect(freedomStatus({ name: "", partName: "plate", position: "fixed" })).toBe("plate is fixed: there are no degrees of freedom");
    expect(freedomStatus({ name: "pin", partName: "pin", position: "partiallyConstrained", dof: { count: 3, translations: [[1, 0, 0], [0, 1, 0]], rotations: [{ axis: [0, 0, 1], point: [0, 0, 0] }] } })).toBe("pin: 3 degrees of freedom, 2 translations and 1 rotation");
    expect(freedomStatus({ name: "pin", partName: "pin" })).toBe("pin: the degrees of freedom were not worked out");
  });
});

describe("Convert To", () => {
  it("offers the other types of geometry, a Touch the Align and not itself", () => {
    const labels = convertChoices({ type: "touchAlign", orientation: "touch" }).map((choice) => choice.label);
    expect(labels).toContain("Align");
    expect(labels).not.toContain("Touch");
    expect(labels).toContain("Distance");
    expect(convertChoices({ type: "distance" }).map((choice) => choice.label)).not.toContain("Distance");
    expect(convertChoices({ type: "distance" }).find((choice) => choice.label === "Angle")?.needsValue).toBe(true);
  });

  it("converts nothing that takes components", () => {
    expect(convertChoices({ type: "fix" })).toEqual([]);
    expect(convertChoices({ type: "bond" })).toEqual([]);
  });
});
