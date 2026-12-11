// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { PMI_PREFERENCE_DEFAULTS, readPmiPreferences } from "./pmiPreferences";

describe("PMI Preferences", () => {
  it("reads what was saved, each value checked, the defaults for anything missing or unreadable", () => {
    expect(readPmiPreferences(undefined)).toEqual(PMI_PREFERENCE_DEFAULTS);
    expect(readPmiPreferences({ planeDisplay: "active", precision: 3, tolerance: "bilateral", upper: 0.2, lower: -0.05, datumStart: "D", showEdgeOn: true })).toEqual({
      planeDisplay: "active",
      precision: 3,
      tolerance: "bilateral",
      upper: 0.2,
      lower: -0.05,
      datumStart: "D",
      showEdgeOn: true,
    });
    // I, O and Q are no datum letters; decimals run from 0 to 6.
    expect(readPmiPreferences({ planeDisplay: "some", precision: 9, tolerance: "loose", upper: "x", datumStart: "I", showEdgeOn: 1 })).toEqual(PMI_PREFERENCE_DEFAULTS);
  });
});
