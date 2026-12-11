// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Expression } from "../engine/types";
import { isAutomaticName, listedExpressions, parameterExpression } from "./expressionList";

const expression = (name: string, formula: string, more: Partial<Expression> = {}): Expression => ({
  name,
  formula,
  unit: "length",
  value: 0,
  error: "",
  usedBy: { expressions: [], features: [] },
  ...more,
});

describe("listed expressions", () => {
  const table = [
    expression("len", "40", { usedBy: { expressions: ["p0"], features: [2] } }),
    expression("p0", "len", { owner: 2, parameter: "dx" }),
    expression("P12", "10", { owner: 2, parameter: "dy", usedBy: { expressions: [], features: [3] } }),
    expression("height", "p0 / 2", { owner: 3, parameter: "end.value" }),
  ];
  const names = (list: Expression[]) => list.map((each) => each.name);

  it("tells the names the engine gave from those of the user", () => {
    expect(isAutomaticName("p0")).toBe(true);
    expect(isAutomaticName("P12")).toBe(true);
    expect(isAutomaticName("p")).toBe(false);
    expect(isAutomaticName("p1a")).toBe(false);
    expect(isAutomaticName("height")).toBe(false);
  });

  it("keeps all, the named, those used in formulas or the unused, in the order given", () => {
    expect(names(listedExpressions(table, "all", ""))).toEqual(["len", "p0", "P12", "height"]);
    expect(names(listedExpressions(table, "named", ""))).toEqual(["len", "height"]);
    expect(names(listedExpressions(table, "used", ""))).toEqual(["len", "P12"]);
    expect(names(listedExpressions(table, "unused", ""))).toEqual(["p0", "height"]);
  });

  it("filters by the text in the name or the formula, case and spaces aside", () => {
    expect(names(listedExpressions(table, "all", " LEN "))).toEqual(["len", "p0"]);
    expect(names(listedExpressions(table, "named", "p0"))).toEqual(["height"]);
    expect(listedExpressions(table, "used", "nothing")).toEqual([]);
  });
});

describe("the expression of a parameter", () => {
  const table = [
    expression("w", "10"),
    expression("p0", "20", { owner: 2, parameter: "dx" }),
    expression("depth", "5", { owner: 3, parameter: "end.value" }),
    expression("p7", "15", { owner: 1, dimension: 7 }),
  ];

  it("is found by the path of the parameter, the object holding the value, or the dimension of a sketch", () => {
    expect(parameterExpression(table, 2, "dx")?.name).toBe("p0");
    expect(parameterExpression(table, 3, "end")?.name).toBe("depth");
    expect(parameterExpression(table, 3, "end.value")?.name).toBe("depth");
    expect(parameterExpression(table, 1, "constraint.7")?.name).toBe("p7");
  });

  it("is none for another feature or a parameter without a name", () => {
    expect(parameterExpression(table, 3, "dx")).toBeUndefined();
    expect(parameterExpression(table, 2, "dy")).toBeUndefined();
    expect(parameterExpression(table, 1, "constraint.8")).toBeUndefined();
  });
});
