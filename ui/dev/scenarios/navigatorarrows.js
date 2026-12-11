// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, field, more, okAndWait, settled } from "./helpers.js";

/**
 * Up and Down in the Part Navigator select the previous and next row, the DCS row included, the tree
 * keeping the focus; Shift extends the range. The Assembly Navigator is not opened here: its keys
 * are the same function. The components of the DCS show only while it is selected.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function navigatorarrows(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  for (const length of ["40", "30"]) {
    await more(page, "Block");
    await field(page, "Length (XC)", length);
    await field(page, "Width (YC)", "20");
    await field(page, "Height (ZC)", "10");
    await okAndWait(page, length === "40" ? "Block (1)" : "Block (2)");
  }
  const selected = async () => (await navigator.locator('li[aria-selected="true"]').allInnerTexts()).map((text) => text.trim().split("\n")[0]);
  const axes = () => navigator.getByRole("button", { name: /Datum Axis/ }).count();

  await navigator.getByRole("button", { name: "Block (2)" }).click();
  check((await axes()) === 0, "the components of the DCS should be folded while it is not selected");
  await page.keyboard.press("ArrowUp");
  check((await selected()).join() === "Block (1)", `Up selected ${(await selected()).join()}`);
  await page.keyboard.press("ArrowDown");
  check((await selected()).join() === "Block (2)", `Down selected ${(await selected()).join()}`);
  await page.keyboard.press("ArrowDown");
  check((await selected()).join() === "Block (2)", "Down at the last row should stay on it");

  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.getByLabel("Show DCS").waitFor();
  check((await navigator.locator('li[data-dcs][aria-selected="true"]').count()) === 1, "Up from the first feature should select the DCS");
  check((await axes()) === 3, "the components of the DCS should show while it is selected");
  await shot("dcs-selected-by-keys");

  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  check((await navigator.locator('li[aria-selected="true"]').count()) === 3, "Shift+Down twice should select three rows");
  await shot("arrows-range");
  await page.keyboard.press("ArrowUp");
  check((await selected()).join() === "Block (1)", `Up after a range selected ${(await selected()).join()}`);
  check((await axes()) === 0, "the components of the DCS should fold again once it is not selected");
}
