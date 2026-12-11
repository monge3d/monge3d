// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, tab } from "./helpers.js";

/**
 * What a part holds besides its history, as a user sets it: a body put on a layer and coloured with
 * Edit Object Display, hidden and shown again by its layer in Show and Hide; a feature renamed with
 * F2 and by its menu, shown after its system name; features gathered in a Feature Group, a group made inside it and one
 * around it, then the middle one ungrouped.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function partdata(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const history = navigator.getByRole("list", { name: "Model History" });
  const row = (/** @type {string} */ name) => history.getByText(name, { exact: true });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await okAndWait(page, "Cylinder (2)");

  // Edit Object Display: the block on layer 5, in red.
  await row("Block (1)").click();
  await tab(page, "View");
  await button(page, "Edit Object Display").click();
  const display = page.getByRole("dialog", { name: "Edit Object Display" });
  await display.getByLabel("Layer").fill("5");
  await display.getByLabel("Red", { exact: true }).click();
  await page.waitForTimeout(800);
  await shot("object-display");
  await display.getByRole("button", { name: "Close" }).last().click();

  // Show and Hide by type: the solid bodies go, then come back.
  await button(page, "Show and Hide").click();
  const showHide = page.getByRole("dialog", { name: "Show and Hide" });
  await showHide.waitFor();
  check((await showHide.getByText("By layer").count()) === 0 && (await showHide.getByText("By color").count()) === 0, "Show and Hide still sorts by layer or color");
  await showHide.getByRole("button", { name: "Hide Solid Bodies" }).click();
  await showHide.getByRole("button", { name: "Show Solid Bodies" }).waitFor({ state: "visible" });
  await navigator.getByLabel("Timestamp Order").uncheck();
  await navigator.getByRole("button", { name: /^Show Solid Body "Block \(1\)"/ }).waitFor();
  await navigator.getByLabel("Timestamp Order").check();
  await shot("bodies-hidden");
  await showHide.getByRole("button", { name: "Show Solid Bodies" }).click();
  await showHide.getByRole("button", { name: "Hide Solid Bodies" }).waitFor();
  await showHide.getByRole("button", { name: "Close" }).last().click();
  await tab(page, "Home");

  // Rename: F2 on the selected feature, then by its menu; the name given follows the system name in quotes.
  await row("Block (1)").click();
  await page.keyboard.press("F2");
  await navigator.getByLabel("Feature name").fill("Base Plate");
  await navigator.getByLabel("Feature name").press("Enter");
  await row('Block (1) "Base Plate"').waitFor();
  await row("Cylinder (2)").click();
  await page.waitForTimeout(700);
  await row("Cylinder (2)").click();
  await page.waitForTimeout(700);
  check((await navigator.getByLabel("Feature name").count()) === 0, "a second click on a selected feature renames it");
  await row("Cylinder (2)").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Rename", exact: true }).click();
  await navigator.getByLabel("Feature name").waitFor();
  await navigator.getByLabel("Feature name").fill("Pin");
  await navigator.getByLabel("Feature name").press("Enter");
  await row('Cylinder (2) "Pin"').waitFor();

  // A Feature Group of both, folded and unfolded.
  await row('Block (1) "Base Plate"').click();
  await row('Cylinder (2) "Pin"').click({ modifiers: ["Control"] });
  await row('Cylinder (2) "Pin"').click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Feature Group" }).click();
  await history.getByText("Feature Group 1").waitFor();
  await navigator.getByRole("button", { name: "Collapse Feature Group 1" }).click();
  check((await row('Cylinder (2) "Pin"').count()) === 0, "a folded group still shows its features");
  await navigator.getByRole("button", { name: "Expand Feature Group 1" }).click();
  await row('Cylinder (2) "Pin"').waitFor();
  await shot("feature-group");

  const menu = () => page.getByRole("menu", { name: "Context menu" });
  await row('Cylinder (2) "Pin"').click();
  await row('Cylinder (2) "Pin"').click({ button: "right" });
  await menu().getByRole("menuitem", { name: "Feature Group" }).click();
  await history.getByText("Feature Group 2").waitFor();
  await navigator.getByLabel("Group Feature Group 1").click({ button: "right" });
  await menu().getByRole("menuitem", { name: "Feature Group" }).click();
  await history.getByText("Feature Group 3").waitFor();
  const at = async (/** @type {import("playwright").Locator} */ found) => (await found.boundingBox())?.x ?? 0;
  const left = (/** @type {string} */ name) => at(navigator.getByRole("button", { name: `Collapse ${name}` }));
  check((await left("Feature Group 3")) < (await left("Feature Group 1")) && (await left("Feature Group 1")) < (await left("Feature Group 2")) && (await at(row('Block (1) "Base Plate"'))) < (await at(row('Cylinder (2) "Pin"'))), "nested groups are not indented one step per level");
  await shot("nested-groups");
  await navigator.getByRole("button", { name: "Collapse Feature Group 2" }).click();
  check((await row('Cylinder (2) "Pin"').count()) === 0 && (await row('Block (1) "Base Plate"').count()) === 1, "folding the inner group does not fold only it");
  await navigator.getByRole("button", { name: "Expand Feature Group 2" }).click();
  await navigator.getByLabel("Group Feature Group 1").click({ button: "right" });
  await menu().getByRole("menuitem", { name: "Ungroup" }).click();
  await navigator.getByLabel("Group Feature Group 1").waitFor({ state: "detached" });
  check((await left("Feature Group 3")) < (await left("Feature Group 2")) && (await row('Block (1) "Base Plate"').count()) === 1 && (await row('Cylinder (2) "Pin"').count()) === 1, "ungrouping did not move the middle group's members up");
  await shot("ungrouped-middle");
}
