// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { dialogCorner } from "./dialogCorner";

describe("the first place of a sketch command dialog", () => {
  const view = { width: 1000, height: 700 };
  const size = { width: 290, height: 400 };

  it("stays at the top left when nothing is drawn there", () => {
    expect(dialogCorner([[600, 400], [700, 500]], view, size)).toEqual({ left: 12, top: 12 });
  });

  it("moves to the corner that hides the fewest points of the sketch", () => {
    const sketch: [number, number][] = [[100, 100], [250, 200], [150, 450], [800, 100]];
    expect(dialogCorner(sketch, view, size)).toEqual({ left: 698, top: 288 });
  });
});
