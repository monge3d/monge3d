// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, measure, more, okAndWait, settled, sketchOn, tab, typeDimension, viewportBox } from "./helpers.js";

/**
 * A part in inches: File > New with Units set to Inches; a Block typed in inches, one size typed
 * with its unit in millimetres; its volume in cubic inches; Measure of an edge in inches; a
 * sketch dimension typed and shown in inches.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function inchpart(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "File");
  await button(page, "New").click();
  const dialog = page.getByRole("dialog", { name: "New" });
  await dialog.getByLabel("Units").selectOption("in");
  await dialog.getByRole("textbox", { name: "Name" }).fill("plate");
  await shot("new-inches");
  await dialog.getByRole("button", { name: "OK" }).click();
  await dialog.waitFor({ state: "detached" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // The fields of a length say in, and a size may be typed with its own unit.
  await more(page, "Block");
  const block = page.getByRole("dialog", { name: "Block" });
  check((await block.getByText("in", { exact: true }).count()) >= 3, "the sizes of a block of a part in inches should read in inches");
  check((await block.getByText("mm", { exact: true }).count()) === 0, "no field of a part in inches should read in millimetres");
  await field(page, "Length (XC)", "2");
  await field(page, "Width (YC)", "3");
  await field(page, "Height (ZC)", "25.4 mm");
  await shot("block-inches");
  await okAndWait(page, "Block (1)");
  await navigator.getByTestId("volume").getByText("6 in³").waitFor();

  const measured = await measure(page, [/^edge/], / in$/m);
  check(/\b(2|3|1) in\b/.test(measured), `an edge of the block should measure 1, 2 or 3 in, not ${measured}`);
  check(!measured.includes("mm"), "Measure of a part in inches should not read in millimetres");
  await shot("measure-inches");

  // A sketch dimension typed in inches reads in inches.
  await sketchOn(page, /zmax/);
  const { cx, cy } = await viewportBox(page);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, cx + x, cy - y);
  await button(page, "Rectangle").click();
  await click(-120, -60);
  await click(60, 50);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("d");
  await page.getByRole("dialog", { name: "Quick Dimension" }).waitFor();
  await click(-30, -60);
  await click(-30, -130);
  await typeDimension(page, "1.5");
  const dimension = page.getByRole("button", { name: "Dimension 1.5", exact: true });
  await dimension.waitFor();
  check((await dimension.innerText()).includes("1.5"), "the dimension should show 1.5 in its label");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await settled(page);
  await dimension.dblclick();
  check((await page.getByLabel("Dimension value").inputValue()) === "1.5", "the value box should hold 1.5 inches");
  check((await page.getByLabel("Dimension value").locator("xpath=..").innerText()).includes("in"), "the value box should say in");
  await shot("sketch-dimension-inches");
  await page.keyboard.press("Escape");
}
