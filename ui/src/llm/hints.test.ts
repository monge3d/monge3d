// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { bracketProblem, explained, failureHint, nearestNames, repeatedHint, resolveMethod, unknownMethodHint } from "./hints";

const context = { code: "", language: "javascript" as const, expressions: ["L", "W"], forgotten: new Set(["T"]) };

describe("the bracket matcher of a journal that does not parse", () => {
  it("says which bracket closes which and what is missing before it", () => {
    const code = "const s = await part.addProfileSketch({ plane: XY, shapes: [\n  { type: 'circle', diameter: 5 },\n]);";
    expect(bracketProblem(code)).toBe("line 3: `)` closes `{` opened line 1: `}` is missing before it");
    expect(bracketProblem("print(1);\nf(")).toBe("`(` opened line 2 is never closed: `)` is missing");
    expect(bracketProblem("print(1));")).toBe("line 1: `)` closes nothing: no `(` is open");
  });

  it("passes over brackets in strings, templates, comments and regular expressions", () => {
    expect(bracketProblem("print('(', \"[\");")).toBeNull();
    expect(bracketProblem("print(`a ${f({ b: [1] })} (`);")).toBeNull();
    expect(bracketProblem("// (\n/* { */ print(1);")).toBeNull();
    expect(bracketProblem("const ok = /\\(|[)]/.test(x);\nconst half = a / (b);")).toBeNull();
    expect(bracketProblem("print(`${a)`)")).toBe("line 1: `)` closes the `${` of a template opened line 1: `}` is missing before it");
  });

  it("is what follows a SyntaxError of a JavaScript journal", () => {
    const code = "part.addFeature('block', { dx: 1 );";
    expect(explained("SyntaxError: Unexpected token", { ...context, code })).toBe("SyntaxError: Unexpected token; line 1: `)` closes `{` opened line 1: `}` is missing before it");
    expect(failureHint("SyntaxError: invalid syntax", { ...context, code, language: "python" })).toBeNull();
  });
});

describe("a method part does not have", () => {
  it("is resolved from another API's name, a tool, or a feature to add", () => {
    expect(resolveMethod("updateExpression")).toEqual({ methods: ["setExpression"], line: "updateExpression is setExpression here" });
    expect(resolveMethod("getExpression")?.methods).toEqual(["expressions"]);
    expect(resolveMethod("deleteFeature")?.methods).toEqual(["removeFeature"]);
    expect(resolveMethod("describe")).toEqual({ methods: [], line: "describe is the tool describe_part, called beside run_journal, not a method of part" });
    expect(resolveMethod("addFillet")).toEqual({ methods: ["addFeature"], line: 'addFillet is part.addFeature("edgeBlend", {...}) here' });
    expect(resolveMethod("MeasureBody")?.methods).toEqual(["measureBody"]);
    expect(resolveMethod("frobnicate")).toBeNull();
  });

  it("is refused with the real name and the three nearest methods", () => {
    expect(unknownMethodHint("updateExpression")).toMatch(/^part has no method updateExpression: updateExpression is setExpression here; nearest: setExpression, [^,]+, [^;]+; api_reference\(\{feature: "part"\}\) lists them$/);
    expect(nearestNames("findEdge", ["findEdges", "findFaces", "names", "features"], 2)).toEqual(["findEdges", "findFaces"]);
    expect(failureHint("TypeError: part.body is not a function", context)).toMatch(/^part has no method body: body is measureBody, or findBodies here; /);
    expect(failureHint("AttributeError: 'types.SimpleNamespace' object has no attribute 'getBody'", { ...context, language: "python" })).toMatch(/^part has no method getBody: /);
    expect(failureHint("TypeError: part.features is not a function", context)).toBeNull();
    expect(failureHint("TypeError: baseDoc.addFeature is not a function", context)).toBe("baseDoc holds what a part.* call answered, not the part: write part.addFeature(...); after newPart or usePart, part.* acts on that part");
    expect(failureHint("TypeError: found.names.map is not a function", context)).toBeNull();
    expect(failureHint("[json.exception.out_of_range.403] key 'name' not found", context)).toMatch(/^an object passed lacks its "name" field: a face or edge reference/);
  });
});

describe("the hints after a failed run", () => {
  it("tell an expression from a variable, and what survives a run", () => {
    expect(failureHint("ReferenceError: l is not defined", context)).toBe('l is an expression of the part, not a variable: write it inside a formula string, "L" or "L / 2"');
    expect(failureHint("ReferenceError: T is not defined", context)).toBe('T was added by a run that failed and was not kept: add it again, and write it inside a formula string, "T"');
    expect(failureHint("ReferenceError: sketchId is not defined", context)).toMatch(/^variables do not survive from one run to the next; /);
  });

  it("point a result misused at await and at the id a call answers", () => {
    expect(failureHint("TypeError: faces is not iterable", context)).toMatch(/^a part\.\* call answers a promise: await it/);
    expect(failureHint("TypeError: Cannot read properties of undefined (reading 'toFixed')", context)).toMatch(/await every part\.\* call/);
    expect(failureHint("TypeError: Cannot read properties of undefined (reading 'id')", context)).toMatch(/^addFeature and addProfileSketch answer the id itself/);
    expect(failureHint("boom", context)).toBeNull();
  });
});

describe("the hint on features a loop repeated", () => {
  const spoke = (angle: number, boolean = "unite") => ({ type: "cylinder", params: { point: [0, 0, 5], axis: [Math.cos(angle), Math.sin(angle), 0], diameter: 2, height: "R", boolean } });

  it("names the type and the count of features that differ only by place, whatever their boolean", () => {
    const added = [spoke(0, "none"), ...[1, 2, 3].map((each) => spoke(each))];
    expect(repeatedHint(added)).toBe(
      'hint: 4 cylinder features differ only by place: one cylinder and a pattern feature (circular or linear, its count and pitch expressions) or a mirror keep them linked; api_reference({topic: "parametric"})',
    );
  });

  it("says nothing of fewer than three, of features that differ by a size, of sketches, nor of the same feature at the same place", () => {
    expect(repeatedHint([spoke(0), spoke(1)])).toBeNull();
    expect(repeatedHint([0, 1, 2].map((each) => ({ type: "cylinder", params: { point: [each, 0, 0], diameter: 2 + each, height: 5 } })))).toBeNull();
    expect(repeatedHint([0, 1, 2].map((each) => ({ type: "sketch", params: { plane: { type: "datum", name: "XY" }, entities: [{ id: 1, type: "point", x: each, y: 0 }] } })))).toBeNull();
    expect(repeatedHint([spoke(0), spoke(0), spoke(0)])).toBeNull();
  });
});
