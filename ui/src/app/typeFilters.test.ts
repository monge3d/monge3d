// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { chosenFilters, filtersInStep, filtersOf, firstAccepted, narrowKinds, partSelection, SELECTION_DEFAULTS, uniqueBy } from "./typeFilters";

describe("type filters", () => {
  it("reads one filter or several", () => {
    expect(filtersOf({ typeFilter: "face", typeFilters: null })).toEqual(["face"]);
    expect(filtersOf({ typeFilter: "edge", typeFilters: ["edge", "face"] })).toEqual(["edge", "face"]);
  });

  it("takes the first filter that designates something", () => {
    const answers: Record<string, string | null | undefined> = { edge: null, face: "face 3", body: "body 1" };
    expect(firstAccepted(["edge", "face", "body"], (filter) => answers[filter])).toBe("face 3");
    expect(firstAccepted(["body", "face"], (filter) => answers[filter])).toBe("body 1");
  });

  it("leaves a pick to the displayed part rather than refuse it", () => {
    expect(firstAccepted(["edge", "component"], (filter) => (filter === "edge" ? null : undefined))).toBeUndefined();
    expect(firstAccepted(["edge", "face"], () => null)).toBeNull();
  });

  it("stores one ticked type as the plain filter", () => {
    expect(chosenFilters([])).toEqual({ typeFilter: "none", typeFilters: null });
    expect(chosenFilters(["face"])).toEqual({ typeFilter: "face", typeFilters: null });
    expect(chosenFilters(["edge", "face", "edge"])).toEqual({ typeFilter: "edge", typeFilters: ["edge", "face"] });
  });

  it("keeps each object once", () => {
    expect(uniqueBy([1, 2, 1, 3], (a, b) => a === b)).toEqual([1, 2, 3]);
  });

  it("lets Create Sketch take a datum plane or a face under the Solid Body filter", () => {
    const filters = filtersInStep(["body"], ["face", "datum"], false);
    expect(filters).toEqual(["none"]);
    expect(narrowKinds(filters, ["face", "datum"])).toEqual(new Set(["face", "datum"]));
  });

  it("lets a step taking edges take edges under the Solid Body filter", () => {
    const filters = filtersInStep(["body"], ["handle", "edge"], false);
    expect(narrowKinds(filters, ["handle", "edge"])).toEqual(new Set(["handle", "edge"]));
  });

  it("keeps a filter the step can use, and only the usable types of several", () => {
    expect(filtersInStep(["body"], ["handle", "face"], true)).toEqual(["body"]);
    expect(filtersInStep(["face", "body"], ["face", "datum"], false)).toEqual(["face"]);
    expect(narrowKinds(filtersInStep(["datumPlane"], ["face", "datum"], false), ["face", "datum"])).toEqual(new Set(["datum"]));
  });

  it("leaves only bodies to the Solid Body filter outside commands", () => {
    expect(narrowKinds(["body"], ["face", "edge", "vertex", "datum", "axis", "sketch"])).toEqual(new Set(["face"]));
  });

  it("keeps for a part the filter chosen by the user, not the one of a dialog step", () => {
    const state = { ...SELECTION_DEFAULTS, typeFilter: "body" as const, selectionPriority: "face" as const, stepFilters: null };
    expect(partSelection(state, null)).toEqual({ typeFilter: "body", typeFilters: null, selectionScope: "entire", selectionPriority: "face" });
    const inStep = { ...state, typeFilter: "component" as const, stepFilters: ["component" as const] };
    expect(partSelection(inStep, { typeFilter: "body", typeFilters: null }).typeFilter).toBe("body");
  });

  it("starts a part on no selection filter", () => {
    expect(SELECTION_DEFAULTS.typeFilter).toBe("none");
    expect(SELECTION_DEFAULTS.typeFilters).toBeNull();
  });
});
