// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { evaluate, readEntry } from "../commands/formula";
import { formatLength, lengthText, storedFormula, typedFormula, withTypedUnit } from "./units";
import { draggedLength } from "../viewport/handles";

describe("units of a part", () => {
  it("write lengths, areas and volumes in the units of the part", () => {
    expect(formatLength(50.8, "in")).toBe("2 in");
    expect(formatLength(50.8, "mm")).toBe("50.8 mm");
    expect(formatLength(25.4 * 25.4 * 6, "in", 2)).toBe("6 in²");
    expect(formatLength(24 * Math.pow(25.4, 3), "in", 3)).toBe("24 in³");
    expect(formatLength(10, "in")).toBe("0.3937 in");
    expect(formatLength(-0.00001, "mm")).toBe("0 mm");
  });

  it("read a number followed by a unit as millimetres", () => {
    expect(withTypedUnit("2 in")).toBe(50.8);
    expect(withTypedUnit('2"')).toBe(50.8);
    expect(withTypedUnit("2,5in")).toBeCloseTo(63.5, 12);
    expect(withTypedUnit("10 mm")).toBe(10);
    expect(withTypedUnit("1 ft")).toBe(304.8);
    expect(withTypedUnit("2 yd")).toBeNull();
    expect(withTypedUnit("a in")).toBeNull();
  });

  it("wrap a formula of a part in inches so that its numbers read in inches, and show it as typed", () => {
    expect(storedFormula(" a*2 ", "in")).toBe("(a*2)[in]");
    expect(storedFormula(" a*2 ", "mm")).toBe("a*2");
    expect(typedFormula("(a*2)[in]", "in")).toBe("a*2");
    expect(typedFormula("a*2", "in")).toBe("(a*2)[mm]");
    expect(lengthText(50.8, "in")).toBe("2");
    expect(lengthText(50.8, "mm")).toBe("50.8");
    expect(lengthText("(w + 1)[in]", "in")).toBe("w + 1");
  });

  it("make the fields of a length store millimetres", () => {
    expect(readEntry("2", {}, "in")).toEqual({ stored: 50.8, value: 50.8 });
    expect(readEntry("10 mm", {}, "in")).toEqual({ stored: 10, value: 10 });
    expect(readEntry("1 in", {}, "mm")).toEqual({ stored: 25.4, value: 25.4 });
    expect(readEntry("2*3", {}, "in")).toEqual({ stored: "(2*3)[in]", value: 6 * 25.4 });
    expect(readEntry("2*3", {}, "mm")).toEqual({ stored: "2*3", value: 6 });
    // An angle field, or a field read without units, as before.
    expect(readEntry("2", {})).toEqual({ stored: 2, value: 2 });
    expect(readEntry("2 in", {})).toHaveProperty("error");
  });

  it("evaluate units in brackets as the engine does", () => {
    expect(evaluate("25[mm] + 1[in]", {})).toEqual({ value: 50.4 });
    expect(evaluate("(2)[in]", {})).toEqual({ value: 50.8 });
    expect(evaluate("2[yd]", {})).toEqual({ error: '"yd" is not a unit: mm, cm, m, in or ft' });
  });
});

describe("formulas of a part in inches", () => {
  const values = { a: { value: 50.8, length: 1 }, dia: { value: 6.35, length: 1 }, n: 3, turn: 30 };
  const value = (formula: string) => {
    const result = evaluate(formula, values);
    return "value" in result ? result.value : result.error;
  };

  it("read a plain number met by a length in the unit around it, and keep a length as it is", () => {
    expect(value("(a + 1)[in]")).toBeCloseTo(76.2, 9);
    expect(value("(dia)[in]")).toBeCloseTo(6.35, 9);
    expect(value("(3 - a)[in]")).toBeCloseTo(25.4, 9);
    expect(value("(n * 2)[in]")).toBeCloseTo(152.4, 9);
    expect(value("(a * 2)[in]")).toBeCloseTo(101.6, 9);
    expect(value("a + 1")).toBeCloseTo(51.8, 9);
    expect(value("(sqrt(a*a + 1))[in]")).toBeCloseTo(25.4 * Math.sqrt(5), 9);
    expect(value("(a * atan2(a, 1) / 45)[in]")).toBeCloseTo((50.8 * (Math.atan2(2, 1) * 180)) / Math.PI / 45, 9);
    expect(value("(sin(turn) * a)[in]")).toBeCloseTo(25.4, 9);
  });

  it("round a length in the unit around it", () => {
    const rounded = { a: { value: 1.37 * 25.4, length: 1 } };
    const of = (formula: string) => ("value" in evaluate(formula, rounded) ? (evaluate(formula, rounded) as { value: number }).value : NaN);
    expect(of("(round(a))[in]")).toBeCloseTo(25.4, 9);
    expect(of("(ceiling(a))[in]")).toBeCloseTo(50.8, 9);
    expect(of("(floor(a))[in]")).toBeCloseTo(25.4, 9);
    expect(of("round(a)")).toBe(35);
  });

  it("show a formula stored without the wrapper so that confirming it again keeps its value", () => {
    expect(typedFormula("w + 1", "in")).toBe("(w + 1)[mm]");
    expect(storedFormula(typedFormula("w + 1", "in"), "in")).toBe("((w + 1)[mm])[in]");
    const w = { w: { value: 10, length: 1 } };
    expect(evaluate(storedFormula(typedFormula("w + 1", "in"), "in"), w)).toEqual({ value: 11 });
    expect(evaluate("w + 1", w)).toEqual({ value: 11 });
    expect(typedFormula("(1)[in] + (2)[in]", "in")).toBe("((1)[in] + (2)[in])[mm]");
    expect(typedFormula("((a))[in]", "in")).toBe("(a)");
    expect(typedFormula("w + 1", "mm")).toBe("w + 1");
    expect(lengthText(10, "in")).toBe("0.393700787");
    expect(readEntry(lengthText(10, "in"), {}, "in")).toEqual({ stored: 10, value: 10 });
  });

  it("do not read a bare m after a number, which is on its way to mm", () => {
    expect(withTypedUnit("25.4 m")).toBeNull();
    expect(readEntry("25.4 m", {}, "mm")).toHaveProperty("error");
    expect(evaluate("25.4[m]", {})).toEqual({ value: 25400 });
    expect(withTypedUnit("2 IN")).toBe(50.8);
  });

  it("drag a length handle in the units of the part", () => {
    expect(draggedLength(25.4, 10, "in")).toBe(1.3937);
    expect(draggedLength(25.4, 10, "mm")).toBe(35);
    expect(draggedLength(10, 0.4, "mm")).toBe(10);
  });
});
