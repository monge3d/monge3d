// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { steppedAssembly, steppedFeature } from "./undoName";

const body = { id: 1, type: "importStep", params: { file: "a.step" }, suppressed: false };
const move = { id: 2, type: "moveFace", params: { faces: ["imported:1#4"], motion: { distance: 3 } }, suppressed: false };

describe("the feature an undo or a redo names", () => {
  it("is the one removed by an undo or added back by a redo", () => {
    expect(steppedFeature([body, move], [body])).toBe(move);
    expect(steppedFeature([body], [body, move])).toBe(move);
  });

  it("is the one whose parameters or suppression changed", () => {
    const edited = { ...move, params: { ...move.params, motion: { distance: 5 } } };
    expect(steppedFeature([body, move], [body, edited])).toBe(edited);
    expect(steppedFeature([body, move], [body, { ...move, suppressed: true }])?.id).toBe(2);
  });

  it("is none when no feature changed", () => {
    expect(steppedFeature([body, move], [body, { ...move }])).toBeNull();
  });
});

describe("the command of an assembly step an undo or a redo names", () => {
  const at = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
  const plate = { id: 1, name: "plate", matrix: at(0) };
  const pin = { id: 2, name: "pin", matrix: at(150) };
  const fix = { id: 7 };

  it("names the component added, moved or suppressed", () => {
    expect(steppedAssembly({ components: [plate, pin], constraints: [] }, { components: [plate], constraints: [] })).toBe("Add Component (pin)");
    expect(steppedAssembly({ components: [plate], constraints: [] }, { components: [plate, pin], constraints: [] })).toBe("Remove Component (pin)");
    expect(steppedAssembly({ components: [plate, pin], constraints: [] }, { components: [plate, { ...pin, matrix: at(0) }], constraints: [] })).toBe("Move Component (pin)");
    expect(steppedAssembly({ components: [plate, { ...pin, suppressed: true }], constraints: [] }, { components: [plate, pin], constraints: [] })).toBe("Suppress (pin)");
  });

  it("names a constraint made or deleted before a move it caused", () => {
    expect(steppedAssembly({ components: [plate, pin], constraints: [fix] }, { components: [plate, { ...pin, matrix: at(0) }], constraints: [] })).toBe("Assembly Constraints");
    expect(steppedAssembly({ components: [plate], constraints: [] }, { components: [plate], constraints: [fix] })).toBe("Delete Constraint");
  });

  it("names nothing when the assembly is as it was, or not shown", () => {
    expect(steppedAssembly({ components: [plate], constraints: [fix] }, { components: [plate], constraints: [fix] })).toBeNull();
    expect(steppedAssembly(null, { components: [plate], constraints: [] })).toBeNull();
  });
});
