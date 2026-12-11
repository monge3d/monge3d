// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { evaluate, namedEntry, readEntry } from "./formula";

const expressions = { width: 40, angle: 30 };
const value = (formula: string) => {
  const result = evaluate(formula, expressions);
  return "value" in result ? result.value : result.error;
};

describe("formulas", () => {
  it("says how a unit is written when it is glued to the number", () => {
    expect(evaluate("4in", {})).toEqual({ error: '"4in" cannot be read as a formula: a unit is written in brackets after the number, 4[in]' });
    expect((evaluate("4[in]", {}) as { value: number }).value).toBeCloseTo(101.6);
  });

  it("evaluates as the engine does: degrees, power above a leading minus and to the right", () => {
    expect(value("width/2 + 1")).toBe(21);
    expect(value("sin(angle)")).toBeCloseTo(0.5);
    expect(value("-2^2")).toBe(-4);
    expect(value("2^3^2")).toBe(512);
    expect(value("max(1, width, 3) * pi()")).toBeCloseTo(40 * Math.PI);
    expect(value("atan2(1, 1)")).toBeCloseTo(45);
    expect(value("if (width == 40) 2 else 3")).toBe(2);
    expect(value("1 + (if (width < 10) 2 else if (width >= 40) 5 else 7)")).toBe(6);
  });

  it("says what is wrong with a formula", () => {
    expect(value("height*2")).toBe('there is no expression named "height"');
    expect(value("abc")).toBe('"abc" is neither a number nor an expression of the part');
    expect(value("(1+2")).toBe('"(1+2" misses a closing parenthesis');
    expect(value("foo(2)")).toBe('"foo" is not a function');
    expect(value("1/0")).toBe('"1/0" has no value');
  });

  it("stores a plain number as a number and anything else as the formula typed", () => {
    expect(readEntry("12,5", expressions)).toEqual({ stored: 12.5, value: 12.5 });
    expect(readEntry(" width / 4 ", expressions)).toEqual({ stored: "width / 4", value: 10 });
    expect(readEntry("", expressions)).toEqual({ error: "enter a value" });
    expect(readEntry("0x10", expressions)).toEqual({ error: '"0x10" is not a number' });
  });

  it("reads name=formula as an expression to create", () => {
    expect(namedEntry("depth = width/2")).toEqual({ name: "depth", formula: "width/2" });
    expect(namedEntry("width/2")).toBeNull();
  });
});
