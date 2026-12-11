// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, hoverUntil, more, okAndWait, probe, settled, tab } from "./helpers.js";

/**
 * Layers: a feature moved to layer 5, which is then made invisible (nothing drawn, nothing
 * under the pointer), Visible Only (drawn, but nothing under the pointer) and selectable again.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function layers(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  const at = await hoverUntil(page, /^face:box:1/);
  const under = async () => {
    await page.mouse.move(at.x + 1, at.y);
    await page.mouse.move(at.x, at.y);
    await frames(page);
    return (await probe(page)) ?? "";
  };

  await navigator.getByText("Block (1)", { exact: true }).click();
  await tab(page, "View");
  await button(page, "Move to Layer").click();
  await dialog.getByText("Select Objects (1)").waitFor();
  await field(page, "Destination Layer", "5");
  await shot("move-to-layer");
  await button(page, "OK").click();
  await navigator.getByLabel("Layer of Block (1)").getByText("5", { exact: true }).waitFor();
  await settled(page);

  // The dialog is closed before looking under the pointer, as it may cover the block.
  const setStatus = async (/** @type {string} */ state) => {
    await button(page, "Layer Settings").click();
    await dialog.getByLabel("Status of layer 5").selectOption(state);
    await page.waitForTimeout(500);
    await button(page, "Close").first().click();
    await settled(page);
  };
  await page.keyboard.press("Escape");
  await button(page, "Layer Settings").click();
  await dialog.getByLabel("Objects on layer 5").getByText("1", { exact: true }).waitFor();
  check((await dialog.getByLabel("Layer of Sketches").inputValue()) === "21", "a new part puts sketches on layer 21");
  await button(page, "Close").first().click();

  await setStatus("invisible");
  check(!/^face:box/.test(await under()), "a body on an invisible layer is not under the pointer");
  await shot("layer-invisible");

  await setStatus("visibleOnly");
  check(!/^face:box/.test(await under()), "a body on a Visible Only layer cannot be designated");
  await shot("layer-visible-only");

  await setStatus("selectable");
  check(/^face:box/.test(await under()), "a body on a selectable layer is designated again");

  await button(page, "Layer Settings").click();
  await dialog.getByLabel("Work Layer", { exact: true }).fill("5");
  await dialog.getByLabel("Work Layer", { exact: true }).press("Enter");
  await page.waitForFunction(() => document.querySelector('tr[data-layer="5"] select')?.value === "work");
  await shot("layer-settings");
  await button(page, "Close").first().click();
}
