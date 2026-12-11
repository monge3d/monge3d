// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, cue, frames, persistentRelations, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * Associative Offset Curve and Pattern Curve. The offset of a line is held by one relation and adds
 * nothing for the sketch to need; dragging the end of the original carries the copy with it. The
 * Relations view of the Sketch Navigator lists the offset as one row; with that row selected, Offset
 * Curve reopens on its distance and OK changes it. A pattern of a circle is listed as one row too,
 * reopened from it to raise its count, and deleting the row lets the copies go free.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchoffsetassoc(page, shot) {
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };
  const needs = async () => {
    await settle();
    const found = /Sketch needs (\d+) constraint/.exec(await status(page));
    return found ? Number(found[1]) : 0;
  };
  const tree = page.getByRole("region", { name: "Sketch Navigator" }).getByRole("tree", { name: "Sketch Objects" });
  const row = (/** @type {RegExp} */ name) => tree.getByRole("treeitem", { name });
  const said = async (/** @type {RegExp} */ text) => text.test(`${await status(page)} ${await cue(page)}`);

  await button(page, "Line").click();
  await click(-220, -100);
  await click(-20, -60);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const free = await needs();

  await click(-120, -80);
  await button(page, "Offset Curve").click();
  const offset = page.getByRole("dialog", { name: "Offset Curve" });
  await offset.getByText("Select Curve (1)").waitFor();
  check((await offset.getByLabel("Associative").isChecked()) === true, "Offset Curve should be associative by default");
  await offset.getByLabel("Distance").fill("10");
  await frames(page);
  await shot("offset-preview");
  await offset.getByRole("button", { name: "OK", exact: true }).click();
  check((await needs()) === free, "the associative copy should be held entirely by its offset relation");

  await page.getByLabel("Top Level Node Objects").selectOption("constraints");
  await settle();
  check((await row(/^Offset 10: Line/).count()) === 1, "the Relations view should list the offset as one row");

  await page.mouse.move(...at(-20, -60));
  await page.mouse.down();
  await page.mouse.move(...at(40, 20), { steps: 8 });
  await page.mouse.up();
  await settle();
  await shot("offset-follows");

  await row(/^Offset 10: Line/).click();
  await button(page, "Offset Curve").click();
  await settle();
  check((await offset.getByLabel("Distance").inputValue()) === "10", "Offset Curve should reopen on the distance of the offset");
  check(await said(/Editing an associative offset/), "the dialog should say it edits the offset");
  await offset.getByLabel("Distance").fill("25");
  await offset.getByRole("button", { name: "OK", exact: true }).click();
  await settle();
  check((await row(/^Offset 25: Line/).count()) === 1, "OK should have changed the distance of the offset");
  await shot("offset-edited");

  await button(page, "Circle").click();
  await click(150, 60);
  await click(175, 60);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const circle = await needs();
  await click(175, 60);
  await button(page, "Pattern Curve").click();
  const pattern = page.getByRole("dialog", { name: "Pattern Curve" });
  await pattern.getByText("Select Curve (1)").waitFor();
  await pattern.getByLabel("Count").fill("3");
  await pattern.getByLabel("Pitch").fill("15");
  await pattern.getByRole("button", { name: "OK", exact: true }).click();
  check((await needs()) === circle, "the copies of the pattern should be held by its relations");
  check((await row(/^Pattern 3 × 15: Circle/).count()) === 1, "the Relations view should list the pattern as one row");

  await row(/^Pattern 3 × 15: Circle/).click();
  await button(page, "Pattern Curve").click();
  await settle();
  check((await pattern.getByLabel("Count").inputValue()) === "3", "Pattern Curve should reopen on the count of the pattern");
  await pattern.getByLabel("Count").fill("5");
  await pattern.getByRole("button", { name: "OK", exact: true }).click();
  await settle();
  check((await row(/^Pattern 5 × 15: Circle/).count()) === 1, "OK should have raised the count of the pattern");
  check((await needs()) === circle, "the added copies should be held too");
  await button(page, "Fit").click();
  await settle();
  await shot("pattern-edited");

  await row(/^Pattern 5 × 15: Circle/).click();
  await page.keyboard.press("Delete");
  await settle();
  check((await row(/^Pattern/).count()) === 0, "deleting the row should remove the whole pattern relation");
  check((await needs()) === circle + 12, "the copies should be left free, each needing its position and its radius");
  await shot("pattern-deleted");
}
