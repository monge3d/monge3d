// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { actedOn, constraintsHiddenAfter } from "./menuTargets";
import { pickRow } from "./rangeSelect";

describe("actedOn", () => {
  it("is the whole selection when the clicked row is among several", () => {
    expect(actedOn(2, [1, 2, 3])).toEqual([1, 2, 3]);
  });
  it("is the clicked row alone outside the selection or with a single one", () => {
    expect(actedOn(4, [1, 2, 3])).toEqual([4]);
    expect(actedOn(2, [2])).toEqual([2]);
    expect(actedOn(2, [])).toEqual([2]);
  });
});

describe("Hide in the Constraint Navigator after a Shift range", () => {
  const rows = ["1", "2", "3", "4", "5"];
  it("hides every constraint of the range, then shows them again", () => {
    pickRow("constraint", rows, "2", { shift: false, toggle: false });
    const range = pickRow("constraint", rows, "4", { shift: true, toggle: false }).keys.map(Number);
    expect(range).toEqual([2, 3, 4]);
    const group = actedOn(3, range);
    const hidden = constraintsHiddenAfter([5], group, false);
    expect(hidden).toEqual([5, 2, 3, 4]);
    expect(constraintsHiddenAfter(hidden, group, true)).toEqual([5]);
  });
});
