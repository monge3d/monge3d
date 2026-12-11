// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { defaultValues, journalText, readDialog, selectionRefs, valuesFromText } from "./dialog";
import { scriptRefusal } from "./sandbox";

const BLOCK = `// Holes
export const dialog = {
  title: "Hole Row",
  fields: [
    { name: "count", label: "Count", type: "number", default: 4 },
    { name: "depth", label: "Depth", type: "length", default: 12.5 },
    { name: "tilt", type: "angle", default: -15 },
    { name: "style", label: "Style", type: "select", options: ["Simple", "Counterbored"], default: "Counterbored" },
    { name: "faces", label: "Faces", type: "selection" },
    { "name": "axis", label: \`Axis\`, type: "vector", default: [1, 0, 0] },
  ],
};
print(params.count, params.style);
`;

const refusal = (source: string) => {
  const read = readDialog(source);
  return "error" in read ? read : null;
};

describe("the dialog a journal declares", () => {
  it("is read from the first statement without running it, with its fields and defaults", () => {
    const read = readDialog(BLOCK);
    expect("dialog" in read && read.dialog?.title).toBe("Hole Row");
    if (!("dialog" in read) || !read.dialog) throw new Error("no dialog");
    expect(read.dialog.fields.map((field) => [field.name, field.label, field.type])).toEqual([
      ["count", "Count", "number"],
      ["depth", "Depth", "length"],
      ["tilt", "tilt", "angle"],
      ["style", "Style", "select"],
      ["faces", "Faces", "selection"],
      ["axis", "Axis", "vector"],
    ]);
    expect(defaultValues(read.dialog)).toEqual({ count: 4, depth: 12.5, tilt: -15, style: "Counterbored", faces: [], axis: [1, 0, 0] });
  });

  it("is absent from a journal that does not begin with it", () => {
    expect(readDialog("print(1);\nexport const dialog = { title: 'x', fields: [] };")).toEqual({ dialog: null });
    expect(readDialog("const dialog = { title: 'x' };")).toEqual({ dialog: null });
    expect(readDialog("export let dialog = { title: 'x' };")).toEqual({ dialog: null });
    expect(readDialog("print(")).toEqual({ dialog: null });
  });

  it("refuses anything but literals, at the line of the offending value", () => {
    const head = (value: string) => `export const dialog = {\n  title: "T",\n  fields: [{ name: "a", type: "number", default: ${value} }],\n};`;
    for (const value of ["alert(1)", "globalThis", "1 + 1", "(() => 1)()", "`${x}`", "/a/", "10n", "new Date()", "-'1'", "[...x]", "x?.y", "await part.save()", "import('x')"]) {
      expect(refusal(head(value)), value).toEqual({ error: "dialog: a dialog holds literal values only", line: 3 });
    }
    for (const property of ["get title() { return 1; }", "[name]: 1", "title() {}", "...other", "title"]) {
      expect(refusal(`export const dialog = { ${property}, fields: [] };`)?.error, property).toBe("dialog: a dialog holds literal values only");
    }
    expect(refusal(`export const dialog = { __proto__: { title: "x" }, fields: [] };`)?.error).toBe('dialog: a dialog cannot use the key "__proto__"');
    expect(refusal(`export const dialog = { "__proto__": 1 };`)?.error).toBe('dialog: a dialog cannot use the key "__proto__"');
  });

  it("refuses a dialog of the wrong shape", () => {
    const cases: [string, string][] = [
      [`{ title: "T", fields: [], extra: 1 }`, "a dialog has no extra"],
      [`{ title: "", fields: [{ name: "a", type: "number" }] }`, "a dialog's title is a short text"],
      [`{ title: "T", fields: [] }`, "a dialog has 1 to 30 fields"],
      [`{ title: "T", fields: [{ name: "a b", type: "number" }] }`, "a field's name is an identifier"],
      [`{ title: "T", fields: [{ name: "constructor", type: "number" }] }`, "a dialog cannot use the key \"constructor\""],
      [`{ title: "T", fields: [{ name: "a", type: "number" }, { name: "a", type: "angle" }] }`, "the field a is given twice"],
      [`{ title: "T", fields: [{ name: "a", type: "code" }] }`, "the type of a is number, length, angle, select, selection, vector"],
      [`{ title: "T", fields: [{ name: "a", type: "select", options: [] }] }`, "the options of a are distinct short texts"],
      [`{ title: "T", fields: [{ name: "a", type: "select", options: ["x"], default: "y" }] }`, "the default of a is one of its options"],
      [`{ title: "T", fields: [{ name: "a", type: "number", options: ["x"] }] }`, "only a select field has options"],
      [`{ title: "T", fields: [{ name: "a", type: "selection", default: [] }] }`, "a selection field has no default"],
      [`{ title: "T", fields: [{ name: "a", type: "vector", default: [0, 0, 0] }] }`, "the default of a is three numbers, not all zero"],
      [`{ title: "T", fields: [{ name: "a", type: "length", default: "10" }] }`, "the default of a is a number"],
      [`{ title: "T", fields: [{ name: "a", type: "number", onClick: 1 }] }`, "a field has no onClick"],
    ];
    for (const [value, message] of cases) {
      const given = value.includes('"constructor"') ? value.replace('name: "constructor"', '"constructor": 1, name: "c"') : value;
      expect(refusal(`export const dialog = ${given};`)?.error, value).toBe(`dialog: ${message}`);
    }
  });

  it("runs as `params`, frozen, on the lines the block took, the rest of the journal where it was", () => {
    const read = readDialog(BLOCK);
    if (!("dialog" in read) || !read.dialog) throw new Error("no dialog");
    const prepared = journalText(BLOCK, { ...defaultValues(read.dialog), style: 'x");fetch("y' });
    if (!("text" in prepared)) throw new Error("refused");
    const lines = prepared.text.split("\n");
    expect(lines.length).toBe(BLOCK.split("\n").length);
    expect(lines[1]).toBe(`const params = Object.freeze({"count":4,"depth":12.5,"tilt":-15,"style":"x\\");fetch(\\"y","faces":[],"axis":[1,0,0]});`);
    expect(lines[12]).toBe("print(params.count, params.style);");
    expect(scriptRefusal(prepared.text)).toBeNull();
    expect(journalText("print(1);", {})).toEqual({ text: "print(1);" });
    expect(journalText("export const dialog = { title: f() };", {})).toEqual({ error: "dialog: a dialog holds literal values only", line: 1 });
  });

  it("takes the values a batch run gives by name, checked against the fields", () => {
    const read = readDialog(BLOCK);
    if (!("dialog" in read) || !read.dialog) throw new Error("no dialog");
    expect(valuesFromText(read.dialog, { count: "6", depth: "2*5", style: "Simple", axis: "0, 0, -1" })).toEqual({
      values: { count: 6, depth: 10, tilt: -15, style: "Simple", faces: [], axis: [0, 0, -1] },
    });
    expect(valuesFromText(read.dialog, { width: "1" })).toEqual({ error: "the journal has no parameter width" });
    expect(valuesFromText(read.dialog, { style: "Tapped" })).toEqual({ error: "style is one of Simple, Counterbored" });
    expect(valuesFromText(read.dialog, { axis: "0,0" })).toEqual({ error: "axis is three numbers, not all zero, as 0,0,1" });
    expect(valuesFromText(read.dialog, { faces: "F1" })).toEqual({ error: "faces is a selection, which a batch run has none of" });
    expect(valuesFromText(read.dialog, { count: "many" })).toEqual({ error: "count is a number" });
    expect(valuesFromText(null, {})).toEqual({ values: {} });
    expect(valuesFromText(null, { a: "1" })).toEqual({ error: "the journal has no parameter a" });
  });

  it("names the faces, edges and vertices selected, each with its body when the part has several", () => {
    const names = {
      faces: ["F1", "F2", "F3"],
      edges: ["E1", "E2"],
      vertices: ["V1"],
      bodies: [
        { name: "A", feature: 1, firstFace: 1, faceCount: 2, firstEdge: 1, edgeCount: 1, firstVertex: 1, vertexCount: 1 },
        { name: "B", feature: 2, firstFace: 3, faceCount: 1, firstEdge: 2, edgeCount: 1, firstVertex: 2, vertexCount: 0 },
      ],
    } as never;
    expect(selectionRefs([{ kind: "face", id: 3 }, { kind: "edge", id: 1 }, { kind: "feature", id: 1 }, { kind: "face", id: 9 }, { kind: "vertex", id: 1 }], names)).toEqual([
      { type: "face", name: "F3", body: "B" },
      { type: "edge", name: "E1", body: "A" },
      { type: "vertex", name: "V1", body: "A" },
    ]);
  });
});
