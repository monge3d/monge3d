// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { currentAfterDrop, rowAbove } from "./rollback";

// Four rows 20 pixels high from y = 100: their middles.
const middles = [110, 130, 150, 170];
const ids = [1, 2, 5, 7];

describe("rollback bar", () => {
  it("lands under the last row whose middle is above the pointer", () => {
    expect(rowAbove(middles, 125)).toBe(0);
    expect(rowAbove(middles, 131)).toBe(1);
    expect(rowAbove(middles, 160)).toBe(2);
    expect(rowAbove(middles, 400)).toBe(3);
  });

  it("stays under the first row when dragged above it, and finds nothing in an empty history", () => {
    expect(rowAbove(middles, 0)).toBe(0);
    expect(rowAbove(middles, 110)).toBe(0);
    expect(rowAbove([], 50)).toBe(-1);
  });

  it("makes the feature just above the bar current", () => {
    expect(currentAfterDrop(ids, middles, 145, 7)).toBe(2);
    expect(currentAfterDrop(ids, middles, 180, 2)).toBe(7);
    expect(currentAfterDrop(ids, middles, -20, 5)).toBe(1);
  });

  it("asks nothing when the bar is dropped where it was", () => {
    expect(currentAfterDrop(ids, middles, 165, 5)).toBeNull();
    expect(currentAfterDrop(ids, middles, 500, 7)).toBeNull();
    expect(currentAfterDrop([], [], 100, 0)).toBeNull();
  });
});
