// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { heldLabels } from "./heldLabels";

describe("heldLabels", () => {
  it("leaves distinct names alone", () => {
    expect(heldLabels(["Face of Body (1)", "Edge of Body (1)"])).toEqual(["Face of Body (1)", "Edge of Body (1)"]);
  });

  it("numbers the names that repeat, in pick order", () => {
    expect(heldLabels(["Face of Body (1)", "Edge of Body (1)", "Face of Body (1)"])).toEqual(["Face of Body (1) 1", "Edge of Body (1)", "Face of Body (1) 2"]);
  });
});
