// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { applyAssemblyDelta } from "./assemblyDelta";

describe("applyAssemblyDelta", () => {
  const held = {
    solved: true,
    components: [
      { id: 1, position: "fullyConstrained", dof: { count: 0 } },
      { id: 2, position: "partiallyConstrained", dof: { count: 1 } },
      { id: 3, position: "fixed" },
    ],
  };

  it("patches object items by their keys and keeps the untouched items", () => {
    const next = applyAssemblyDelta(held, {
      base: 1,
      set: { solved: false },
      items: {
        components: {
          length: 3,
          changed: [[2, { id: 3, position: "suppressed" }]],
          patched: [
            [0, { position: "notAnalysed" }, ["dof"]],
            [1, { position: "notAnalysed" }, ["dof"]],
          ],
        },
      },
      removed: [],
    });
    expect(next.solved).toBe(false);
    expect(next.components).toEqual([
      { id: 1, position: "notAnalysed" },
      { id: 2, position: "notAnalysed" },
      { id: 3, position: "suppressed" },
    ]);
    expect(held.components[0]).toEqual({ id: 1, position: "fullyConstrained", dof: { count: 0 } });
  });

  it("reads a delta without patches", () => {
    const next = applyAssemblyDelta(held, { base: 1, set: {}, items: { components: { length: 2, changed: [] } }, removed: [] });
    expect(next.components).toEqual(held.components.slice(0, 2));
    expect(next.components[0]).toBe(held.components[0]);
  });
});
