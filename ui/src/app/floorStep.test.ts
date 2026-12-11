// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { PickKind } from "../viewport/picking";
import { floorStepKinds, floorStepTakes } from "./floorStep";

const ALL: PickKind[] = ["face", "edge", "datum", "sketch", "handle", "vertex", "curve", "axis"];
const taken = (step: "face" | "vector") => ALL.filter((kind) => floorStepTakes(step, { kind, id: 7 }));

describe("the floor's selection step", () => {
  it("takes a face or a datum plane for Face or Plane", () => {
    expect(taken("face")).toEqual(["face", "datum"]);
  });

  it("takes a face or an edge for Vector", () => {
    expect(taken("vector")).toEqual(["face", "edge"]);
  });

  it("refuses a click on nothing", () => {
    expect(floorStepTakes("face", null)).toBe(false);
    expect(floorStepTakes("vector", null)).toBe(false);
  });

  it("lets the cursor designate what it takes, and nothing else", () => {
    for (const step of ["face", "vector"] as const) expect(floorStepKinds(step)).toEqual(taken(step));
  });
});
