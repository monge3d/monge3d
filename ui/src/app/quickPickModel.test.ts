// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { assemblyCandidates, componentChain, csysPieceName, geometryInComponentLabel, inCategory, nestedComponentLabel, quickPickCategory, type ComponentHit } from "./quickPickModel";
import type { Target } from "./store";

const names: Record<string, string> = { "1": "Sub-assembly A", "1/2": "Bracket", "1/3": "Pin", "4": "Plate" };
const name = (path: readonly number[]) => names[path.join("/")] ?? "?";

// A face and an edge of the bracket nested in the sub-assembly, and a face of the plate behind it.
const hits: ComponentHit[] = [
  { target: { kind: "face", id: 40 }, path: [1, 2] },
  { target: { kind: "edge", id: 70 }, path: [1, 2] },
  { target: { kind: "face", id: 12 }, path: [4] },
];
const all = { components: "all" as const, geometry: () => true, work: [] as number[], scope: "entire" as const };
const label = (target: Target) => (target.kind === "component" ? `component ${target.path.join("/")}` : `${target.kind} ${target.id}`);

describe("componentChain", () => {
  it("climbs from the piece part to the top-level component in the whole assembly", () => {
    expect(componentChain([1, 2, 5], [], "entire")).toEqual([[1, 2, 5], [1, 2], [1]]);
  });
  it("keeps to the direct children of the work part Within Work Part Only", () => {
    expect(componentChain([1, 2, 5], [], "workPart")).toEqual([[1]]);
    expect(componentChain([1, 2, 5], [1], "workPart")).toEqual([[1, 2]]);
    expect(componentChain([4], [1], "workPart")).toEqual([]);
    expect(componentChain([1], [1], "workPart")).toEqual([]);
  });
  it("reaches every level under the work part Within Work Part and Components", () => {
    expect(componentChain([1, 2, 5], [1], "workPartAndComponents")).toEqual([[1, 2, 5], [1, 2]]);
    expect(componentChain([4], [1], "workPartAndComponents")).toEqual([]);
  });
});

describe("assemblyCandidates", () => {
  it("lists the components of every level first, then vertices, edges and faces, each once", () => {
    expect(assemblyCandidates(hits, all).map(label)).toEqual(["component 1/2", "component 1", "component 4", "edge 70", "face 40", "face 12"]);
  });
  it("tells nested components apart from top-level ones of the same id by their path", () => {
    const same: ComponentHit[] = [{ target: { kind: "face", id: 3 }, path: [2, 1] }, { target: { kind: "face", id: 9 }, path: [1] }];
    expect(assemblyCandidates(same, { ...all, geometry: () => false }).map(label)).toEqual(["component 2/1", "component 2", "component 1"]);
  });
  it("offers only what the step accepts", () => {
    expect(assemblyCandidates(hits, { ...all, components: null, geometry: (target) => target.kind === "face" }).map(label)).toEqual(["face 40", "face 12"]);
    expect(assemblyCandidates(hits, { ...all, components: "top", geometry: () => false }).map(label)).toEqual(["component 1", "component 4"]);
    expect(assemblyCandidates(hits, { ...all, scope: "workPart", work: [1] }).map(label)).toEqual(["component 1/2", "edge 70", "face 40", "face 12"]);
  });
  it("is empty with nothing under the cursor in a component", () => {
    expect(assemblyCandidates([], all)).toEqual([]);
  });
});

describe("labels", () => {
  it("names a nested component with its parent", () => {
    expect(nestedComponentLabel([1, 2], name)).toBe("Bracket (component of Sub-assembly A)");
    expect(nestedComponentLabel([4], name)).toBe("Plate");
  });
  it("names geometry with its feature and its owner", () => {
    expect(geometryInComponentLabel("face", "Extrude (3)", "Bracket (component of Sub-assembly A)")).toBe("Face of Extrude (3) in Bracket (component of Sub-assembly A)");
    expect(geometryInComponentLabel("edge", null, "Plate")).toBe("Edge in Plate");
  });
});

describe("categories", () => {
  it("sorts each kind of candidate under its button", () => {
    expect(quickPickCategory({ kind: "component", id: 1, path: [1] })).toBe("component");
    expect(quickPickCategory({ kind: "feature", id: 2 })).toBe("feature");
    expect(quickPickCategory({ kind: "edge", id: 2 })).toBe("body");
    expect(quickPickCategory({ kind: "datum", id: 2 })).toBe("construction");
    expect(inCategory({ kind: "face", id: 1 }, "all")).toBe(true);
    expect(inCategory({ kind: "face", id: 1 }, "component")).toBe(false);
  });
});

describe("csysPieceName", () => {
  it("names each axis, plane and the origin of a datum coordinate system after it", () => {
    expect(csysPieceName("XY", "DCS (2)")).toBe("XY Plane of DCS (2)");
    expect(csysPieceName("YZ", "DCS (0)")).toBe("YZ Plane of DCS (0)");
    expect(csysPieceName("Z", "DCS (2)")).toBe("Z Axis of DCS (2)");
    expect(csysPieceName(undefined, "DCS (2)")).toBe("Origin of DCS (2)");
  });
});
