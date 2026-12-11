// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { FieldRange, ResultField, StaticSummary } from "../engine/types";
import { automaticSizeText, lowestYield, newStudy, typedUnits, withItem } from "./simulationModel";
import { studyReport } from "./simulationReport";
import { readEntry } from "../commands/formula";

const range = (min: number, max: number): FieldRange => ({ unit: "mm", min, max, minAt: { body: "1", point: [0, 0, 0] }, maxAt: { body: "1", point: [120, 20, 10] } });

describe("The report of a study", () => {
  const study = withItem(withItem(newStudy("Study 1", []), { name: "Fixed(1)", type: "fixed", faces: ["box:1:xmin"] }, "constraint"), { name: "Bearing(1)", type: "bearing", faces: ["cylinder:4:wall"], direction: [1, 0, 0], force: 2000, suppressed: true }, "load");
  const fields = Object.fromEntries((["displacement", "displacementX", "displacementY", "displacementZ", "vonMises", "principal1", "principal2", "principal3"] as ResultField[]).map((field) => [field, range(0, 0.05)])) as StaticSummary["fields"];
  fields.vonMises = range(1e6, 320.5e6);
  const summary: StaticSummary & { current: boolean } = {
    type: "linearStatics",
    fields,
    reactions: [{ constraint: "Fixed(1)", force: [-2000, 0, 0] }],
    reactionTotal: [-2000, 0, 0],
    applied: [2000, 0, 0],
    torqueAxes: [],
    materials: [{ body: "1", material: "Steel S235JR", yieldStrength: 235e6 }],
    unknowns: 1000,
    method: "cholmod",
    iterations: 0,
    residual: 0,
    threads: 1,
    seconds: 1,
    current: false,
  };
  const html = studyReport({ part: "bracket", study, materials: [{ body: "1", label: "Solid Body 1", material: "" }], mesh: null, summary, units: "mm", images: [{ title: "Von Mises", source: "data:image/png;base64,AA==" }], date: new Date("2026-12-09T10:00:00Z") });

  it("names the part, the study, the materials, the conditions and the results, and says when the results are out of date", () => {
    expect(html).toContain("<h1>bracket: Study 1</h1>");
    expect(html).toContain("Steel S235JR (Default)");
    expect(html).toContain("<td>235 MPa</td>");
    expect(html).toContain("<td>Bearing</td><td>2000 N, 1 face</td><td>Suppressed</td>");
    expect(html).toContain("out of date");
    expect(html).toContain("Von Mises peak 320.5 MPa, above the yield of Steel S235JR, 235 MPa.");
    expect(html).toContain('<img alt="Von Mises" src="data:image/png;base64,AA==">');
    expect(html).not.toMatch(/\u2014/);
  });
});

describe("Values typed with their unit", () => {
  it("read in the field's own unit, kN into N, N·m into N·mm, bar into MPa, and an unknown unit refused", () => {
    expect(readEntry("1 kN", {}, undefined, typedUnits("force", "mm"))).toEqual({ stored: 1000, value: 1000 });
    expect(readEntry("2,5kN", {}, undefined, typedUnits("force", "mm"))).toEqual({ stored: 2500, value: 2500 });
    expect((readEntry("10 N·m", {}, undefined, typedUnits("torque", "mm")) as { value: number }).value).toBeCloseTo(10000, 9);
    expect((readEntry("5 bar", {}, undefined, typedUnits("pressure", "mm")) as { value: number }).value).toBeCloseTo(0.5, 12);
    expect((readEntry("1 g", {}, undefined, typedUnits("acceleration", "mm")) as { value: number }).value).toBeCloseTo(9806.65, 9);
    expect((readEntry("1 kN", {}, undefined, typedUnits("force", "in")) as { value: number }).value).toBeCloseTo(224.8089431, 6);
    expect("error" in readEntry("1 kg", {}, undefined, typedUnits("force", "mm"))).toBe(true);
    expect(readEntry("2*500", {}, undefined, typedUnits("force", "mm"))).toMatchObject({ value: 1000 });
  });
});

describe("The yield marker and the automatic size", () => {
  it("takes the lowest yield of the materials that have one", () => {
    expect(lowestYield([{ material: "PA6" }, { material: "S355", yieldStrength: 355e6 }, { material: "S235", yieldStrength: 235e6 }])).toEqual({ material: "S235", yieldStrength: 235e6 });
    expect(lowestYield([{ material: "Glass" }])).toBeNull();
  });

  it("says the size a thin body takes beside the study's", () => {
    expect(automaticSizeText(6.343, [3.415])).toBe("Default (6.34 mm, 3.42 mm on thin bodies)");
    expect(automaticSizeText(6.343, [6.343, 6.343])).toBe("Default (6.34 mm)");
    expect(automaticSizeText(null, [])).toBe("Default");
  });
});
