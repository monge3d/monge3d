// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { DxfSketch } from "../engine/types";
import { DXF_UNIT_CHOICES, DXF_UNIT_LENGTHS, dxfDefaultUnits, dxfStatus, renumbered } from "./dxfImport";

const read: DxfSketch = {
  entities: [
    { id: 1, type: "point", x: 0, y: 0 },
    { id: 2, type: "point", x: 10, y: 0 },
    { id: 3, type: "line", p1: 1, p2: 2 },
    { id: 4, type: "point", x: 5, y: 5 },
    { id: 5, type: "arc", center: 4, p1: 2, p2: 1 },
    { id: 6, type: "point", x: 0, y: 9 },
    { id: 7, type: "point", x: 3, y: 9 },
    { id: 8, type: "spline", points: [6, 7] },
  ],
  layers: [{ name: "0", curves: 3 }],
  units: "in",
  unitLength: 25.4,
  loops: 1,
  openEnds: 2,
  skipped: { TEXT: 2, HATCH: 1 },
  approximated: 1,
};

describe("DXF import into a sketch", () => {
  it("renumbers the entities from the sketch's counter, keeping which points each curve uses", () => {
    const { entities, nextId } = renumbered(read.entities, 40);
    expect(nextId).toBe(48);
    expect(entities.map((each) => each.id)).toEqual([40, 41, 42, 43, 44, 45, 46, 47]);
    expect(entities[2]).toMatchObject({ type: "line", p1: 40, p2: 41 });
    expect(entities[4]).toMatchObject({ type: "arc", center: 43, p1: 41, p2: 40 });
    expect(entities[7]!.points).toEqual([45, 46]);
    expect(read.entities[2]).toMatchObject({ p1: 1, p2: 2 });
  });

  it("says what was imported and left out", () => {
    expect(dxfStatus("plate.dxf", read)).toBe("3 curves imported from plate.dxf; 1 closed loop; 2 open ends; 3 left out (HATCH, TEXT); 1 spline fitted through points");
    expect(dxfDefaultUnits(read)).toBe("in");
    expect(dxfDefaultUnits({ units: "unitless" })).toBe("mm");
    // Every unit the engine names is offered, with its length.
    for (const units of ["in", "ft", "mi", "mm", "cm", "m", "km", "uin", "mil", "yd", "A", "nm", "um", "dm"]) {
      expect(dxfDefaultUnits({ units })).toBe(units);
      expect(DXF_UNIT_CHOICES.some(([key]) => key === units)).toBe(true);
    }
    expect(DXF_UNIT_LENGTHS.dm).toBe(100);
  });
});
