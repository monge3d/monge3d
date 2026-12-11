// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, frames, persistentRelations, settled, sketchOn, typeDimension, viewportBox } from "./helpers.js";

/**
 * Dimensions: Rapid Dimension inferring its type, the Linear, Radial and Angular commands and
 * their methods, reference dimensions, the three ways of writing a dimension, moving and editing
 * one, refused values, and what the Status line says of redundant and of conflicting constraints.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function dimensions(page, shot) {
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, cx + x, cy - y);
  const leave = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };
  const dimension = (/** @type {string} */ value) => page.getByRole("button", { name: `Dimension ${value}`, exact: true });

  await button(page, "Rectangle").click();
  await click(-250, -100);
  await click(-50, 20);
  await button(page, "Circle").click();
  await click(150, 0);
  await click(200, 0);
  await button(page, "Line").click();
  await click(100, -160);
  await click(250, -100);
  await leave();
  await expectStatus(page, "Sketch needs 10 constraints");

  // Redundant constraints are over constrained geometry, not a conflict: the sketch is still solved.
  await click(-150, -100);
  await click(-250, -40);
  await page.getByRole("toolbar", { name: "Shortcut toolbar" }).getByRole("button", { name: "Perpendicular" }).click();
  await expectStatus(page, "Sketch contains over constrained geometry");
  await shot("over-constrained");
  await page.keyboard.press("Control+z");
  await expectStatus(page, "Sketch needs 10 constraints");
  await page.keyboard.press("Escape");

  // A reference dimension shows a measure and drives nothing.
  await page.keyboard.press("d");
  const reference = page.getByRole("dialog", { name: "Quick Dimension" });
  await reference.getByLabel("Reference").check();
  await click(-50, -40);
  await click(10, -40);
  await page.getByRole("button", { name: /^Reference Dimension/ }).waitFor();
  await expectStatus(page, "Sketch needs 10 constraints");
  await reference.getByLabel("Reference").uncheck();

  // Rapid Dimension: a line dimensioned from below gets its horizontal extent.
  await click(-150, -100);
  await page.mouse.move(cx - 150, cy + 160);
  await frames(page);
  await shot("rapid-dimension-preview");
  await click(-150, -160);
  // The value measured is kept: a new value for the first dimension would scale the whole sketch away from the clicks below.
  const measured = await page.getByLabel("Dimension value").inputValue();
  await typeDimension(page, measured);
  const width = (await page.getByRole("button", { name: /^Dimension [\d.]+$/ }).first().getAttribute("aria-label"))?.replace("Dimension ", "") ?? "";
  await dimension(width).waitFor();
  await expectStatus(page, "Sketch needs 9 constraints");

  // The same width asked twice is held already: it becomes a reference dimension, which one undo takes back.
  await click(-150, 20);
  await click(-150, 80);
  await expectStatus(page, "The sketch already holds this measure: the dimension is a reference dimension");
  await page.getByRole("button", { name: `Reference Dimension ${width}`, exact: true }).waitFor();
  await shot("repeated-made-reference");
  await page.keyboard.press("Control+z");
  await expectStatus(page, "Sketch needs 9 constraints");

  // Radial Dimension: a circle gets its diameter.
  await button(page, "Radial Dimension").click();
  await page.getByRole("dialog", { name: "Radial Dimension" }).waitFor();
  await click(200, 0);
  // The command's dialog opens in the top right corner, clear of the sketch's points: the text goes left of it.
  await click(240, 40);
  await typeDimension(page, "12");
  check((await dimension("12").innerText()).includes("Ø12"), "the dimension of a circle should be written as a diameter");

  // Angular Dimension between the bottom of the rectangle and the slanted line.
  await button(page, "Angular Dimension").click();
  await click(-150, -100);
  await click(175, -130);
  await click(60, -125);
  await typeDimension(page, "20");
  check((await dimension("20").innerText()).includes("20°"), "an angular dimension should be written in degrees");

  // Linear Dimension with the Vertical method, between a corner and the centre of the circle.
  await button(page, "Linear Dimension").click();
  await page.getByRole("dialog", { name: "Linear Dimension" }).getByLabel("Method").selectOption("vertical");
  await click(-250, 20);
  await click(150, 0);
  await click(280, -150);
  await typeDimension(page, "5");
  await dimension("5").waitFor();
  await expectStatus(page, "Sketch needs 6 constraints");

  await button(page, "Quick Dimension").click();
  const rapid = page.getByRole("dialog", { name: "Quick Dimension" });
  await button(page, "Fit").click();
  await settled(page);
  await shot("dimensions-of-every-kind");

  // A dimension is no expression until asked: Convert to Expression names it, and Dimension Label
  // (Expression, Name or Value) then writes it as its expression by default.
  check((await dimension(width).innerText()) === width, "a new dimension should not be an expression");
  await leave();
  await dimension(width).click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Convert to Expression" }).click();
  await button(page, "Quick Dimension").click();
  check(new RegExp(`^p\\d+=${width}$`).test(await dimension(width).innerText()), "a dimension made an expression should be written as its expression by default");
  await rapid.getByLabel("Dimension Label").selectOption("value");
  check((await dimension(width).innerText()) === width, "Dimension Label: Value should show the value alone");
  await rapid.getByLabel("Dimension Label").selectOption("name");
  check(/^p\d+$/.test(await dimension(width).innerText()), "Dimension Label: Name should show the name alone");
  await rapid.getByLabel("Dimension Label").selectOption("expression");
  await leave();

  // Drag a dimension to move its text; double-click it to edit; a refused value says why.
  const text = dimension(width);
  const before = await text.boundingBox();
  if (!before) throw new Error("the dimension is not shown");
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 30, before.y + before.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  await frames(page);
  const after = await text.boundingBox();
  check(after !== null && after.y > before.y + 30, "dragging a dimension did not move its text");
  await text.dblclick();
  const input = page.getByLabel("Dimension value");
  await input.fill("0x10");
  await input.press("Enter");
  await expectStatus(page, '"0x10" is not a number');
  await input.fill("-5");
  await input.press("Enter");
  await expectStatus(page, "A dimension must be greater than 0");
  await shot("refused-value");
  await typeDimension(page, "45,5");
  await dimension("45.5").waitFor();

  await page.keyboard.press("Escape");
  await shot("edited");
}
