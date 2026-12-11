// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { enabledRelations, finderDefaults, finderRule, foundFaces, relationsOf, tabsOf, switchLabel } from "./faceFinder";

const WCS = { origin: [5, 0, 0] as [number, number, number], x: [1, 0, 0] as [number, number, number], y: [0, 1, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };

describe("Face Finder", () => {
  it("offers the related faces in Move Face and Offset Region, the clones in Delete Face and Resize Blend", () => {
    expect(relationsOf("related").map(([, label]) => label)).toEqual(["Coaxial", "Tangent", "Coplanar", "Coplanar Axes", "Equal Radius", "Symmetric", "Offset"]);
    expect(relationsOf("clone").map(([, label]) => label)).toEqual(["Exact Match", "Loose Match"]);
    expect(tabsOf("related")).toEqual(["Found", "Settings", "Reference"]);
    expect(tabsOf("results")).toEqual(["Results", "Settings", "Reference"]);
    expect(tabsOf("clone")).toEqual(["Found"]);
    expect([switchLabel("related"), switchLabel("results"), switchLabel("clone")]).toEqual(["Find Related Face", "Use Face Finder", "Find Clone"]);
  });

  it("is on by default in Offset Region only, with no relation checked", () => {
    expect(enabledRelations({ ...finderDefaults("results"), "finder.coplanar": "true" }, "results")).toEqual(["coplanar"]);
    expect(enabledRelations({ ...finderDefaults("related"), "finder.coplanar": "true" }, "related")).toEqual([]);
    expect(finderRule(finderDefaults("results"), "results", ["a"], null)).toBeNull();
  });

  it("stores the WCS as the reference of Symmetric when chosen, never for clones", () => {
    const values = { "finder.use": "true", "finder.symmetric": "true", "finder.exactMatch": "true", "finder.reference": "wcs" };
    expect(finderRule(values, "related", ["a", { occurrence: [1] }], WCS)).toEqual({ type: "rule", rule: "relatedFaces", seeds: ["a"], relations: ["symmetric"], reference: WCS });
    expect(finderRule(values, "related", ["a"], null)).toEqual({ type: "rule", rule: "relatedFaces", seeds: ["a"], relations: ["symmetric"] });
    expect(finderRule(values, "clone", ["a"], WCS)).toEqual({ type: "rule", rule: "relatedFaces", seeds: ["a"], relations: ["exactMatch"] });
  });

  it("highlights the faces of the relations checked, without those picked", () => {
    const groups = [
      { relation: "coplanar" as const, ids: [4, 2] },
      { relation: "offset" as const, ids: [7, 1] },
      { relation: "symmetric" as const, ids: [9] },
    ];
    expect(foundFaces(groups, ["coplanar", "offset"], [1])).toEqual([2, 4, 7]);
    expect(foundFaces(groups, [], [1])).toEqual([]);
  });
});
