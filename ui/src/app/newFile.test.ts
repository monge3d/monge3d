// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { defaultFileName, defaultTemplate, drawableParts, freeFileName, NEW_FILE_TEMPLATES, templatesOf, validFileName } from "./newFile";

describe("New dialog templates", () => {
  it("offers Model and Assembly on the Model tab, the ISO sizes on the Drawing tab", () => {
    expect(templatesOf("model").map((each) => each.name)).toEqual(["Model", "Assembly", "Sheet Metal"]);
    expect(templatesOf("drawing").map((each) => each.sheet?.size)).toEqual(["A0", "A1", "A2", "A3", "A4"]);
    expect(NEW_FILE_TEMPLATES.find((each) => each.id === "A4")?.sheet?.orientation).toBe("portrait");
    expect(NEW_FILE_TEMPLATES.find((each) => each.id === "A3")?.sheet?.orientation).toBe("landscape");
  });

  it("selects Model and A3 by default", () => {
    expect(defaultTemplate("model").id).toBe("model");
    expect(defaultTemplate("drawing").id).toBe("A3");
  });
});

describe("default file names", () => {
  it("numbers from 1, skipping the names of the session", () => {
    expect(freeFileName("model", [])).toBe("model1");
    expect(freeFileName("model", ["model1", "model2", "model4"])).toBe("model3");
  });

  it("names a drawing after its part", () => {
    expect(defaultFileName(defaultTemplate("drawing"), "bracket", ["bracket", "bracket_dwg1"])).toBe("bracket_dwg2");
    expect(defaultFileName(defaultTemplate("drawing"), null, [])).toBe("drawing_dwg1");
    expect(defaultFileName(templatesOf("model")[1]!, null, ["assembly1"])).toBe("assembly2");
    expect(defaultFileName(defaultTemplate("model"), "bracket", ["model1"])).toBe("model2");
  });

  it("refuses an empty name and the characters of a path", () => {
    expect(validFileName("part 1")).toBe(true);
    expect(validFileName("  ")).toBe(false);
    expect(validFileName("a/b")).toBe(false);
    expect(validFileName("a:b")).toBe(false);
  });
});

describe("parts a drawing can show", () => {
  const parts = [
    { doc: 1, name: "model1" },
    { doc: 2, name: "model1_dwg1" },
    { doc: 3, name: "model2" },
  ];
  const isDrawing = (doc: number) => doc === 2;

  it("leaves the drawings out and puts the displayed part first", () => {
    expect(drawableParts(parts, isDrawing, 3).map((each) => each.doc)).toEqual([3, 1]);
    expect(drawableParts(parts, isDrawing, 1).map((each) => each.doc)).toEqual([1, 3]);
  });

  it("keeps the order of the session when a drawing is displayed", () => {
    expect(drawableParts(parts, isDrawing, 2).map((each) => each.doc)).toEqual([1, 3]);
  });
});
