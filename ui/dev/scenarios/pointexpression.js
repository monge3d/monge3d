// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, measure, okAndWait, settled, tab } from "./helpers.js";

/**
 * Point and vector expressions. A Point By Expression asks for an expression the part does not have
 * yet: Create Expression opens the Expressions dialog with the Point type, where corner = point(10,
 * side, 5) is made, side being a number expression. The point takes it; side changed, the point
 * follows. A vector expression lists with its type and components.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pointexpression(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  const pointDialog = page.getByRole("dialog", { name: "Point", exact: true });
  const openExpressions = async () => {
    await tab(page, "Tools");
    await button(page, "Expressions").click();
    await expressions.waitFor();
  };
  const closeExpressions = async () => {
    await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
    await expressions.waitFor({ state: "detached" });
  };
  const create = async (/** @type {string} */ name, /** @type {string} */ formula) => {
    await expressions.getByLabel("New expression name").fill(name);
    await expressions.getByLabel("New expression formula").fill(formula);
    await expressions.getByRole("button", { name: "Create", exact: true }).click();
    await expressions.getByLabel(`Value of ${name}`).waitFor();
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await openExpressions();
  await create("side", "20");
  await closeExpressions();

  // Point By Expression, the expression created from the dialog.
  await tab(page, "Curve");
  await button(page, "Point").click();
  await pointDialog.getByLabel("Specify Point Type").selectOption("expression");
  check((await pointDialog.getByLabel("Expression", { exact: true }).count()) === 0, "no point expression yet, the Expression list should be absent");
  await pointDialog.getByRole("button", { name: "Create Expression" }).click();
  await expressions.waitFor();
  check((await expressions.getByLabel("Type", { exact: true }).inputValue()) === "point", "Create Expression should open the Expressions dialog with the Point type");
  check((await expressions.getByLabel("Dimensionality").count()) === 0, "a point expression has no Dimensionality to choose");
  await create("corner", "point(10, side, 5)");
  await expressions.getByLabel("Value of corner").getByText("(10, 20, 5)").waitFor();
  check((await expressions.getByLabel("Type of corner").innerText()) === "Point", "corner should be listed as a Point");
  await shot("point-expression-created");
  await closeExpressions();
  await pointDialog.getByLabel("Expression", { exact: true }).waitFor();
  check((await pointDialog.getByLabel("Expression", { exact: true }).inputValue()) === "corner", "the Point dialog should take the point expression just made");
  await shot("point-by-expression");
  await okAndWait(page, "Point (1)");
  await measure(page, ["Point (1)"], "10, 20, 5");

  // The point follows its expression.
  await openExpressions();
  await expressions.getByRole("button", { name: "Formula of side" }).dblclick();
  await expressions.getByRole("textbox", { name: "Formula of side" }).fill("35");
  await expressions.getByRole("textbox", { name: "Formula of side" }).press("Enter");
  await expressions.getByLabel("Value of corner").getByText("(10, 35, 5)").waitFor();
  await expressions.getByLabel("Type", { exact: true }).selectOption("vector");
  await create("upward", "vector(0, 0, 1)");
  await expressions.getByLabel("Value of upward").getByText("(0, 0, 1)").waitFor();
  check((await expressions.getByLabel("Type of upward").innerText()) === "Vector", "upward should be listed as a Vector");
  await shot("point-vector-expressions");
  await closeExpressions();
  await measure(page, ["Point (1)"], "10, 35, 5");
}
