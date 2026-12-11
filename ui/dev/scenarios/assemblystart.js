// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, more, newFile, okAndWait, settled, tab, typePoint } from "./helpers.js";

/** This scenario answers the Fix offered on the first component itself. */
export const answersFixPrompt = true;

/**
 * Starting an assembly: New with the Assembly template opens Add Component; the first component placed
 * is offered a Fix, Yes makes it; Assembly Location offers its four places; Ctrl+S clears the mark of
 * the assembly's tab; Undo says what it undid; Display Parent comes back to the Assembly Navigator;
 * closing a part the assembly holds says it stays loaded.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblystart(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const partTabs = page.locator('[aria-label="Graphics windows"] [role="tab"]');
  const tabNames = async () => (await partTabs.allTextContents()).map((each) => each.replace(/×/g, "").trim());
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  await parts.getByText("The part is empty").waitFor({ timeout: 30000 });
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await saveAs("plate");
  await newFile(page, "Model");
  await parts.getByText("The part is empty").waitFor();
  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "30");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await saveAs("pin");

  await newFile(page, "Assembly");
  const add = page.getByRole("dialog", { name: "Add Component" });
  await add.waitFor({ timeout: 15000 });
  const locations = await add.getByLabel("Assembly Location").locator("option").allInnerTexts();
  check(locations.join(",") === "Snap,Absolute - Work Part,Absolute - Displayed Part,WCS", `Assembly Location should offer four places, offers ${locations.join(", ")}`);
  await shot("new-assembly-adds");
  await add.getByRole("option", { name: "plate", exact: true }).click();
  await add.getByLabel("Assembly Location").selectOption("absolute");
  await add.getByRole("button", { name: "OK" }).click();
  const fix = page.getByRole("alertdialog", { name: "Create Fix Constraint" });
  await fix.waitFor();
  check(/Create a Fix constraint for plate\?/.test(await fix.innerText()), `the Fix prompt should name the component: ${await fix.innerText()}`);
  await shot("fix-prompt");
  await fix.getByRole("button", { name: "Yes" }).click();
  await page.getByLabel("Status", { exact: true }).getByText(/Fix \(plate\)/).waitFor({ timeout: 15000 });

  await tab(page, "Assemblies");
  await button(page, "Add Component").click();
  await add.getByRole("option", { name: "pin", exact: true }).click();
  await add.getByLabel("Assembly Location").selectOption("wcs");
  await add.getByRole("button", { name: "OK" }).click();
  await rows("pin").first().waitFor();
  await settled(page);
  check((await page.getByRole("alertdialog", { name: "Create Fix Constraint" }).count()) === 0, "a second component should not be offered a Fix");

  await page.keyboard.press("Control+z");
  await expectStatus(page, "Undo: Add Component (pin)");
  await page.keyboard.press("Control+y");
  await rows("pin").first().waitFor();

  const assemblyTab = partTabs.filter({ hasText: /^assembly/ }).first();
  check((await assemblyTab.innerText()).includes("*"), "the assembly should be marked modified before it is saved");
  const saved = page.waitForEvent("download");
  await page.keyboard.press("Control+s");
  await saved;
  await page.waitForTimeout(1500);
  check(!(await assemblyTab.innerText()).includes("*"), `Ctrl+S should clear the mark of the assembly, tabs: ${(await tabNames()).join(" | ")}`);
  await shot("assembly-saved");

  await rows("pin").first().click({ button: "right" });
  await page.getByRole("menu").first().getByRole("menuitem", { name: "Make Displayed Part" }).click();
  await parts.getByText("Cylinder (1)", { exact: true }).waitFor();
  await settled(page);
  await tab(page, "Assemblies");
  await button(page, "Display Parent").click();
  await rows("plate").first().waitFor();
  check(await tree.isVisible(), "Display Parent should show the Assembly Navigator of the assembly");
  await settled(page);
  await shot("display-parent");

  await partTabs.filter({ hasText: /^plate/ }).first().click();
  await settled(page);
  await tab(page, "File");
  await button(page, "Close").first().click();
  await expectStatus(page, /^plate closed: it stays loaded as a component of assembly/);
  await shot("plate-closed");
}
