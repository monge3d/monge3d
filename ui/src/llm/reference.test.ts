// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import types from "virtual:monge3d-journal-types";
import { describe, expect, it } from "vitest";

import { CONNECTING_ROD, FEATURE_EXAMPLES, PROFILE_BRACKET, PROFILE_PLATE } from "./examples";
import { featureReference, profilesReference, recipesReference } from "./reference";

const size = (text: string) => new TextEncoder().encode(text).length;

describe("the reference of one feature type", () => {
  it("expands the types its parameters use, down to the plane of a sketch and its kinds", () => {
    const sketch = featureReference("sketch", types);
    expect(sketch).toMatch(/^parameters of addFeature\("sketch", \{\.\.\.\}\):\n- constraints: SketchConstraint\[\]\n- entities: SketchEntity\[\]\n- internal\?: boolean\. [^\n]+\n- plane: SketchPlaneRef\n/);
    expect(sketch).toContain("- SketchPlaneRef");
    expect(sketch).toMatch(/\n {2}\{ type: "datum"; name: DatumName \}\n/);
    expect(sketch).toMatch(/\n {2}each also: \{ [^\n]*reverse\?: boolean[^\n]*orientation\?: SketchOrientation[^\n]*\}\n/);
    expect(sketch).toContain('- DatumName: "XY" | "XZ" | "YZ"');
    expect(sketch).toMatch(/- SketchEntity[^\n]*\n {2}\{ id: number; type: "point" \| [^;]*"spline"[^;]*; x\?: number;/);
    expect(sketch).toMatch(/- DatumPlaneParams: the parameters of feature datumPlane/);
    expect(sketch).toContain("Point 0 is the fixed origin");
    expect(sketch).toContain("Lengths in mm, angles in degrees");
    expect(featureReference("cylinder", types)).toContain("- point?: PointRef\n");
    expect(featureReference("cylinder", types)).toContain("These names are the ones the part keeps; a name another feature gives the same thing (origin for point, body for target, direction for axis) is read as the one listed here.");
    expect(sketch.split("\n").filter((line) => line.startsWith("- SketchPlaneRef"))).toHaveLength(1);
  });

  it("marks optional parameters and lists the values of an enumeration", () => {
    const hole = featureReference("hole", types);
    expect(hole).toMatch(/\n- depthLimit\?: [^\n]*"throughBody"/);
    expect(hole).toMatch(/\n- diameter\??: Value/);
    expect(hole).toMatch(/\n- Value[^\n]*: (number \| string|string \| number)\n/);
  });

  it("ends with the working examples of the feature, and stays a few kilobytes", () => {
    for (const feature of new Set(FEATURE_EXAMPLES.map((each) => each.feature))) {
      const text = featureReference(feature, types);
      for (const example of FEATURE_EXAMPLES.filter((each) => each.feature === feature)) expect(text).toContain(`example, ${example.title}:\n\`\`\`js\n${example.code}\n\`\`\``);
      expect(size(text), feature).toBeLessThan(12_000);
    }
    expect(featureReference("extrude", types)).toBe(featureReference("extrude", types));
  });

  it("refuses an unknown type, the nearest first, then all of them", () => {
    expect(() => featureReference("extru", types)).toThrow(/^no feature type extru; nearest: extrude, [^;]*; all types: .*\bextrude\b/);
  });

  it("answers another program's name with the real feature's reference, saying what it is called here", () => {
    expect(featureReference("Boss-Extrude", types)).toMatch(/^Boss-Extrude is called extrude here\.\nparameters of addFeature\("extrude", \{\.\.\.\}\):\n/);
    expect(featureReference("hollow", types)).toMatch(/^hollow is called shell here\.\nparameters of addFeature\("shell"/);
    expect(featureReference("Pocket-Extrude", types)).toMatch(/^Pocket-Extrude is called extrude with boolean: "subtract" here\.\n/);
    expect(featureReference("Lathe", types)).toMatch(/^Lathe is called revolve here\.\n/);
    expect(featureReference("fillets", types)).toMatch(/^fillets is called edgeBlend here\.\n/);
    expect(featureReference("extrude", types)).toMatch(/^parameters of addFeature\("extrude"/);
  });

  it("points a type other programs name otherwise at what they mean by it", () => {
    expect(featureReference("pad", types)).toMatch(/^pad here is a form feature placed on a face; a sketch extruded, as other programs mean a pad, is extrude\.\nparameters of addFeature\("pad"/);
    expect(featureReference("pocket", types)).toMatch(/^pocket here [^\n]* is extrude with boolean: "subtract"\.\n/);
  });
});

describe("the recipes", () => {
  it("give the connecting rod whole and point at the single examples", () => {
    const text = recipesReference();
    expect(text).toContain(CONNECTING_ROD);
    for (const name of ["L", "D1", "D2", "B1", "B2", "T"]) expect(CONNECTING_ROD).toContain(`part.addExpression("${name}"`);
    expect(text).toMatch(/api_reference\(\{feature\}\) for sketch, extrude, revolve, hole, edgeBlend, chamfer, pattern, mirrorFeature, shell\.$/);
  });
});

describe("the profiles topic", () => {
  it("gives addProfileSketch with its types expanded, what holds each shape and the plate", () => {
    const text = profilesReference(types);
    expect(text).toMatch(/^part\.addProfileSketch\(profile: ProfileSketch\): Promise<number>: Adds a sketch/);
    expect(text).toMatch(/\n- ProfileSketch[^\n]*:\n {2}\{ plane: SketchPlaneRef; shapes: ProfileShape\[\] \}\n/);
    expect(text).toMatch(/\n- ProfileShape[^\n]*: one of\n/);
    for (const type of ["rectangle", "circle", "slot", "polygon", "circles", "points"]) expect(text).toContain(`{ type: "${type}"; `);
    expect(text).toContain('- DatumName: "XY" | "XZ" | "YZ"');
    expect(text).toContain(`\`\`\`js\n${PROFILE_PLATE}\n\`\`\``);
    expect(text).toContain(`\`\`\`js\n${PROFILE_BRACKET}\n\`\`\``);
    expect(text).toContain("the n-th shape (1 for the first) has the curves 100n + 1");
    expect(text).toContain("Shapes must not cross or touch");
    expect(size(text)).toBeLessThan(12_000);
    expect(featureReference("sketch", types)).toContain('api_reference({topic: "profiles"})');
  });
});
