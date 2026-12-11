// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, expectVolume, finishSketch, settled, sketchOn, typeDimension, viewportBox } from "./helpers.js";

/**
 * Expressions of a sketch: a dimension is an expression of the part only when it is given one, by
 * a value starting with "=" or by Convert to Expression; those expressions are listed and edited in
 * the Expressions dialog and in the Details of the sketch, and drive the sketch and the model.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchexpressions(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const tab = (/** @type {string} */ name) => page.getByRole("tab", { name }).click();
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  const dimension = (/** @type {string} */ value) => page.getByRole("button", { name: `Dimension ${value}`, exact: true });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await settled(page);

  // An expression of the part, made in the dialog.
  await tab("Tools");
  await button(page, "Expressions").click();
  await expressions.getByLabel("New expression name").fill("len");
  await expressions.getByLabel("New expression formula").fill("80");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByLabel("Value of len").getByText("80").waitFor();
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await tab("Home");

  // A rectangle from the origin, its right side given "=len/2" and its bottom a plain 60.
  await sketchOn(page, /^datum:XY/);
  const box = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, box.cx + 3, box.cy - 2);
  await clickAt(page, box.cx + 200, box.cy - 120);
  await button(page, "Quick Dimension").click();
  await clickAt(page, box.cx + 200, box.cy - 60);
  await clickAt(page, box.cx + 270, box.cy - 60);
  await typeDimension(page, "=len/2");
  await clickAt(page, box.cx + 100, box.cy);
  await clickAt(page, box.cx + 100, box.cy + 60);
  await typeDimension(page, "60");
  await expectStatus(page, "Sketch is fully constrained");
  check(/^p\d+=len\/2$/.test(await dimension("40").innerText()), "a value starting with = should make the dimension an expression");
  check((await dimension("60").innerText()) === "60", "a dimension given a plain value should not be an expression");
  await button(page, "Fit").click();
  await settled(page);
  await shot("one-dimension-an-expression");

  // Convert to Expression, and back: the dimension keeps its value.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await dimension("60").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Convert to Expression" }).click();
  check(/^p\d+=60$/.test(await dimension("60").innerText()), "Convert to Expression should name the dimension");
  await dimension("60").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Remove Expression" }).click();
  check((await dimension("60").innerText()) === "60", "Remove Expression should leave the value alone");
  await dimension("60").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Convert to Expression" }).click();
  await shot("both-dimensions-expressions");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);

  await navigator.getByText("Sketch (1)", { exact: true }).click();
  await button(page, "Extrude").click();
  await page.getByText("Select Curve (1)").waitFor();
  await page.getByLabel("End Distance").fill("10");
  await page.waitForTimeout(400);
  await button(page, "OK").click();
  await expectVolume(page, 40 * 60 * 10);

  // The Expressions dialog lists the expressions of the sketch beside the part's; editing len drives them.
  await tab("Tools");
  await button(page, "Expressions").click();
  check((await expressions.locator('tr[title^="Dimension of"]').count()) === 2, "the Expressions dialog should list the two expressions of the sketch");
  check((await expressions.locator('tr[title*="of Extrude (2)"]').count()) >= 1, "the Expressions dialog should list the expression of the extrusion's distance");
  await expressions.getByLabel("Formula of len").dblclick();
  await expressions.getByLabel("Formula of len").fill("100");
  await expressions.getByLabel("Formula of len").press("Enter");
  await expectVolume(page, 50 * 60 * 10);
  await shot("expressions-dialog");
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await tab("Home");

  // The Details of the selected sketch list its expressions; a formula edited there drives the model.
  await navigator.getByText("Sketch (1)", { exact: true }).click();
  const details = navigator.getByLabel("Details");
  const table = details.getByRole("table", { name: "Sketch expressions" });
  await table.waitFor();
  const label = await table.getByRole("row").filter({ hasText: /^p\d+60/ }).getByLabel(/^Formula of p\d+$/).getAttribute("aria-label");
  const bottom = table.getByLabel(label ?? "", { exact: true });
  await bottom.dblclick();
  await table.getByRole("textbox").fill("len - 20");
  await table.getByRole("textbox").press("Enter");
  await expectVolume(page, 50 * 80 * 10);
  await table.getByText("len - 20").waitFor();
  await shot("details-sketch-expression-edited");
  await bottom.dblclick();
  await table.getByRole("textbox").fill("nothing * 2");
  await table.getByRole("textbox").press("Enter");
  await details.getByRole("alert").waitFor();
  await expectVolume(page, 50 * 80 * 10);
  await shot("details-formula-refused");

  // One edit is one undo step.
  await button(page, "Undo").click();
  await expectVolume(page, 50 * 60 * 10);
  await settled(page);
  await shot("undone");
}
