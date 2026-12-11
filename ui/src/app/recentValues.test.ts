// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from "vitest";
import { forgetRecentValues, recentValues, recordValues } from "./recentValues";

const numeric = (text: string) => !Number.isNaN(Number(text));

describe("recent values of a field", () => {
  afterEach(forgetRecentValues);

  it("lists the latest first, without repeats, five at most", () => {
    for (const value of ["1", "2", "3", "2", "4", "5", "6"]) recordValues("chamfer", { distance: value }, numeric);
    expect(recentValues("chamfer", "distance")).toEqual(["6", "5", "4", "2", "3"]);
  });

  it("shares them between the sets of a dialog and keeps dialogs apart", () => {
    recordValues("edgeBlend", { "radius.0": "3", "radius.1": "2" }, numeric);
    expect(recentValues("edgeBlend", "radius.4")).toEqual(["2", "3"]);
    expect(recentValues("chamfer", "radius")).toEqual([]);
  });

  it("leaves out choices and empty fields", () => {
    recordValues("chamfer", { crossSection: "symmetric", distance: " ", angle: "45" }, numeric);
    expect(recentValues("chamfer", "crossSection")).toEqual([]);
    expect(recentValues("chamfer", "distance")).toEqual([]);
    expect(recentValues("chamfer", "angle")).toEqual(["45"]);
  });
});
