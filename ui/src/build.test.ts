// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { buildLabel } from "./build";

describe("buildLabel", () => {
  it("gives the number and the date of the build", () => {
    expect(buildLabel({ number: 506, commit: "99ecef2", dirty: false, date: "2026-11-03 16:05" })).toBe("Build 506 · 2026-11-03 16:05");
  });
  it("marks a build made from changes not committed", () => {
    expect(buildLabel({ number: 506, commit: "99ecef2", dirty: true, date: "2026-11-03 16:05" })).toBe("Build 506+ · 2026-11-03 16:05");
  });
  it("says so when the build has no number", () => {
    expect(buildLabel(null)).toBe("Build dev");
  });
});
