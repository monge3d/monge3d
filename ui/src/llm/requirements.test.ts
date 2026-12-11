// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { compileRequirements, REQUIREMENT_FORMS, verdictLine, verdictText } from "./requirements";

describe("requirements", () => {
  it("compile each form the topic shows, the assembly's ones marked", () => {
    const compiled = compileRequirements([{ solids: 1 }, { box: [100, 80, null] }, { volume: { value: 76000, tolerance: "1%" } }, { mass: 0.6 }, { material: "Steel" }, { holes: { count: 4, diameter: [6.4, 7] } }, { round: { edges: "thickness", radius: 5 } }, { follows: { N: 12, expect: { solids: 1 } } }, { solved: true }, { dof: 0 }]);
    if (typeof compiled === "string") throw new Error(compiled);
    expect(compiled.map((each) => `${each.key}${each.assembly ? " (assembly)" : ""}: ${each.check.name}`)).toEqual([
      "solids: 1 solid",
      "box: box 100 x 80 x any",
      "volume: volume 76000 within 1%",
      "mass: mass 0.6 kg within 0.5%",
      "material: every solid of a material Steel",
      "holes: 4 holes",
      "round: four corners rounded 5 along the thickness",
      "follows: N = 12 is followed",
      "solved (assembly): every constraint solved",
      "dof (assembly): 0 degrees of freedom left",
    ]);
    expect(compiled.find((each) => each.key === "follows")?.check.mutates).toBe(true);
    expect(REQUIREMENT_FORMS).toHaveLength(15);
  });

  it("refuse a wrong value with the form expected", () => {
    expect(compileRequirements([{ volume: { value: 1, tolerance: "a lot" } }])).toBe('checks[0]: tolerance is "1%" or a number in the unit of the value; expected { volume: 76000 } or { volume: { value: 76000, tolerance: "1%" } } in mm3, 0.5% by default');
    expect(compileRequirements([{ holes: { thread: "M6" } }])).toMatch(/^checks\[0\]: holes needs count or at; expected/);
    expect(compileRequirements([{ box: [100, 80] }])).toMatch(/^checks\[0\]: box is \[x, y, z\], each a size or null; expected/);
    expect(compileRequirements([{ placed: { component: "axe", at: [1, 2] } }])).toMatch(/^checks\[0\]: placed.at is \[x, y, z\]/);
    expect(compileRequirements([])).toMatch(/^checks is a list of requirements/);
  });

  it("say in one line how many pass and why the others fail", () => {
    const results = [{ key: "solids", name: "1 solid", pass: true }, { key: "holes", name: "4 M6 tapped holes", pass: false, detail: "4 found but plain, wanted 4 M6 tapped" }];
    expect(verdictLine(results)).toBe("requirements: 1/2 pass; holes: 4 found but plain, wanted 4 M6 tapped");
    expect(verdictText(results).split("\n")).toEqual([verdictLine(results), "pass solids: 1 solid", "FAIL holes: 4 M6 tapped holes -> 4 found but plain, wanted 4 M6 tapped"]);
  });
});
