// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Expression } from "../engine/types";

/** Which expressions a list shows, as the Listed Expressions of the Expressions dialog. */
export type ExpressionShow = "all" | "named" | "used" | "unused";

export const EXPRESSION_SHOW: [ExpressionShow, string][] = [
  ["all", "All Expressions"],
  ["named", "Named Expressions"],
  ["used", "Used in Formulas"],
  ["unused", "Unused Expressions"],
];

/** A name the engine gave, `p` and a number: the expression was never named by its user. */
export const isAutomaticName = (name: string): boolean => /^p\d+$/i.test(name);

/** Read by a formula of another expression or of a feature. */
export const isUsed = (expression: Pick<Expression, "usedBy">): boolean => expression.usedBy.expressions.length + expression.usedBy.features.length > 0;

type Listed = Pick<Expression, "name" | "formula" | "usedBy">;

/** The expressions a choice of Show keeps, whose name or formula holds the text typed, case aside. */
export function listedExpressions<T extends Listed>(expressions: readonly T[], show: ExpressionShow, filter: string): T[] {
  const typed = filter.trim().toLowerCase();
  return expressions.filter((expression) => {
    const kept = show === "all" || (show === "named" ? !isAutomaticName(expression.name) : show === "used" ? isUsed(expression) : !isUsed(expression));
    return kept && `${expression.name} ${expression.formula}`.toLowerCase().includes(typed);
  });
}

/**
 * The expression of a parameter of a feature, the key being as the Details list it: the path of the
 * parameter, the path of an object holding the value (`end` for `end.value`), or `constraint.<id>` for a
 * dimension of a sketch.
 */
export function parameterExpression(expressions: readonly Expression[], featureId: number, key: string): Expression | undefined {
  const own = expressions.filter((expression) => expression.owner === featureId);
  if (key.startsWith("constraint.")) return own.find((expression) => expression.dimension === Number(key.slice(11)));
  return own.find((expression) => expression.parameter === key) ?? own.find((expression) => expression.parameter === `${key}.value`);
}
