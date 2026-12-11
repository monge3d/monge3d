// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DrawingViewComponents } from "../engine/types";
import { assemblyChanges, fieldsFrom, includesPath, listedPath, occurrenceOf, togglePath } from "./viewAssembly";

const listed: DrawingViewComponents = {
  components: [
    { path: [1, 1], name: "housing", depth: 1, nonSectionedByDefault: false, nonSectioned: false, hidden: true },
    { path: [1, 2], name: "shaft", depth: 1, nonSectionedByDefault: true, nonSectioned: true, hidden: false },
    { path: [1, 3], name: "rotor", depth: 1, nonSectionedByDefault: false, nonSectioned: false, hidden: false },
    { path: [1, 3, 1], name: "blade", depth: 2, nonSectionedByDefault: false, nonSectioned: false, hidden: false },
  ],
  explosions: [{ id: 1, name: "Explosion 1" }],
  arrangements: [],
  explosion: 1,
  arrangement: null,
};

describe("the assembly settings of a drawing view", () => {
  it("are read from what the engine lists", () => {
    expect(fieldsFrom(listed)).toEqual({ explosion: 1, arrangement: null, hidden: [[1, 1]], nonSectioned: [[1, 2]] });
  });

  it("toggle a component in and out of a list", () => {
    const once = togglePath([[1, 1]], [1, 2]);
    expect(once).toEqual([[1, 1], [1, 2]]);
    expect(includesPath(once, [1, 2])).toBe(true);
    expect(togglePath(once, [1, 1])).toEqual([[1, 2]]);
  });

  it("pick the deepest listed component a curve is seen through", () => {
    expect(listedPath(listed, [1, 3, 1])).toEqual([1, 3, 1]);
    expect(listedPath(listed, [1, 2, 4])).toEqual([1, 2]);
    expect(listedPath(listed, [2, 1])).toBeNull();
    expect(occurrenceOf({ occurrence: [1, 2], ref: {} })).toEqual([1, 2]);
    expect(occurrenceOf({ silhouette: { face: { occurrence: [1, 3], ref: {} } } })).toEqual([1, 3]);
    expect(occurrenceOf({ silhouette: { face: { type: "face", name: "f", body: "b" } } })).toBeNull();
    expect(occurrenceOf({ type: "edge", name: "e", body: "b" })).toBeNull();
    expect(occurrenceOf(null)).toBeNull();
  });

  it("send only what changed, Non-Sectioned for a section view only, whatever the order of a list", () => {
    const loaded = fieldsFrom(listed);
    expect(assemblyChanges(loaded, loaded, true)).toBeNull();
    expect(assemblyChanges({ ...loaded, hidden: [[1, 1]] }, loaded, true)).toBeNull();
    expect(assemblyChanges({ ...loaded, explosion: null }, loaded, false)).toEqual({ explosion: null });
    const more = { ...loaded, nonSectioned: [[1, 3], [1, 2]] };
    expect(assemblyChanges(more, loaded, true)).toEqual({ nonSectioned: [[1, 3], [1, 2]] });
    expect(assemblyChanges(more, loaded, false)).toBeNull();
    expect(assemblyChanges({ ...loaded, hidden: [], arrangement: 2 }, loaded, false)).toEqual({ hidden: [], arrangement: 2 });
  });
});
