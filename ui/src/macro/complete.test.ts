// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import types from "virtual:monge3d-journal-types";
import { describe, expect, it } from "vitest";

import { JOURNAL_METHODS } from "./api";
import { complete, hoverAt, signatureAt } from "./complete";

const at = (text: string, explicit = false) => {
  const caret = text.indexOf("|");
  const found = complete(text.replace("|", ""), caret, types, explicit);
  return found && { from: found.from, labels: found.items.map((item) => item.label), items: found.items };
};

describe("journal completion", () => {
  it("is read from the declarations: every method of the API with its signature, and the parameters of each feature type", () => {
    expect(types.methods.map((method) => method.name).sort()).toEqual([...JOURNAL_METHODS].sort());
    const add = types.methods.find((method) => method.name === "addFeature");
    expect(add?.params).toEqual(["type", "params"]);
    expect(add?.signature).toMatch(/^addFeature<T extends .+>\(type: T, params: .+\): Promise<number>$/);
    expect(add?.signature.length).toBeLessThan(200);
    expect(add?.doc).not.toBe("");
    expect(types.globals.map((each) => each.name).sort()).toEqual(["console", "part", "print"]);
    const block = types.features.block ?? [];
    expect(block.map((key) => key.name)).toEqual(["boolean", "dx", "dy", "dz", "height", "origin", "point2", "target", "type"]);
    expect(block.find((key) => key.name === "type")?.values.sort()).toEqual(["originAndEdgeLengths", "twoDiagonalPoints", "twoPointsAndHeight"]);
    expect(Object.keys(types.features)).toEqual(expect.arrayContaining(["block", "edgeBlend", "extrude", "hole", "pattern", "datumPlane"]));
  });

  it("offers the methods after part., the feature types in addFeature's first string, and the keys left of its parameters", () => {
    expect(at("await part.add|")).toMatchObject({ from: 11, labels: ["addAnnotation", "addBalloons", "addCenterlines", "addComponent", "addComponentPattern", "addConstraint", "addDimension", "addExpression", "addFeature", "addMeasuredExpression", "addPmi", "addProfileSketch", "addSheet", "addStudyConstraint", "addStudyLoad", "addView"] });
    expect(at("await part.addFeature(\"blo|")).toMatchObject({ from: 23, labels: ["block"] });
    const keys = at('await part.addFeature("block", { dx: "10", d|');
    expect(keys?.labels).toEqual(["dy", "dz"]);
    expect(keys?.items[0]).toMatchObject({ insert: "dy: " });
    expect(at('await part.addFeature("block", { type: "two|')?.labels).toEqual(["twoDiagonalPoints", "twoPointsAndHeight"]);
    const after = at('await part.addFeature("block", {\n  dx: "1", // a, b: c\n  |', true)?.labels ?? [];
    expect(after).toContain("dy");
    expect(after).not.toContain("dx");
  });

  it("offers nothing in a comment, after another object's dot, or for a word already whole", () => {
    expect(at("// part.|")).toBeNull();
    expect(at("const a = Math.|")).toBeNull();
    expect(at("part|")?.labels ?? []).toEqual([]);
    expect(at("pr|")?.labels).toEqual(["print"]);
    expect(at("|", true)?.labels).toEqual(["console", "part", "print"]);
  });

  it("gives the signature of the call the caret is in, its argument, and the documentation under the mouse", () => {
    const source = 'await part.addFeature("block", { dx: 1 });';
    expect(signatureAt(source, source.indexOf("{") + 2, types)).toMatchObject({ method: { name: "addFeature" }, argument: 1 });
    expect(signatureAt("await part.measureArea(", 23, types)).toMatchObject({ method: { name: "measureArea" }, argument: 0 });
    expect(signatureAt("print(", 6, types)).toBeNull();
    expect(hoverAt(source, source.indexOf("addFeature") + 3, types)?.signature).toMatch(/^addFeature/);
    expect(hoverAt(source, source.indexOf("dx"), types)?.signature).toMatch(/^dx: /);
    expect(hoverAt("print(1)", 2, types)?.signature).toMatch(/^print\(/);
  });

  it("completes Python from the same declarations: string keys, # comments, no console", () => {
    const py = (text: string, explicit = false) => {
      const caret = text.indexOf("|");
      const found = complete(text.replace("|", ""), caret, types, explicit, "python");
      return found && found.items.map((item) => item.insert);
    };
    expect(py('await part.addFeature("blo|')).toEqual(["block"]);
    expect(py('await part.addFeature("block", {"d|')).toEqual(['dx": ', 'dy": ', 'dz": ']);
    expect(py('await part.addFeature("block", {"dx": "1", d|')).toEqual(['"dy": ', '"dz": ']);
    expect(py('await part.addFeature("block", {"type": "two|')).toEqual(["twoDiagonalPoints", "twoPointsAndHeight"]);
    expect(py("# part.|")).toBeNull();
    expect(py("x = 7 // 2\npart.measureA|")).toEqual(["measureAngle", "measureArea", "measureAxis"]);
    expect(py('"""part.\n|', true)).toBeNull();
    expect(py("con|", true)).toEqual([]);
    const call = 'await part.addFeature("block", ';
    expect(signatureAt(call, call.length, types, "python")?.argument).toBe(1);
    const source = 'await part.addFeature("block", {"dx": "1"})';
    expect(hoverAt(source, source.indexOf("dx"), types, "python")?.signature).toMatch(/^dx: /);
    expect(hoverAt("console", 2, types, "python")).toBeNull();
  });
});
