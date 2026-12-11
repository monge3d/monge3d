// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Feature } from "../engine/types";
import { commandFor } from "./features";
import { loadState, type Context } from "./model";

describe("a feature reopened for editing", () => {
  it("does not offer first an optional step left empty, the target body of a part of one body", () => {
    const pocket = { id: 2, type: "cylinder", params: { point: [30, 30, 0], direction: [0, 0, 1], diameter: 20, height: 20, boolean: "subtract" }, suppressed: false, error: "", info: { target: "box:1" }, inactive: false, dependsOn: [1] } as unknown as Feature;
    const context: Context = { features: [pocket], names: null, bodies: [], expressions: {}, hasSolid: true };
    const loaded = loadState(commandFor(pocket)!, pocket, context);
    expect(loaded.step).not.toBe("target");
  });
});
