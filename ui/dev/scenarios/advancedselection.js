// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, more, okAndWait, settled, unpackAll, typePoint } from "./helpers.js";

/**
 * Advanced Selection and Find Components. On a cylinder of radius 5: the faces of cylindrical type, then
 * those of radius 4 to 6, are found by the engine (1), none from 8 to 12; Select selects the face found.
 * The face is kept in the part as a selection set, renamed, and selected again from it once the
 * selection is cleared. Ctrl+A under the Face filter selects the three faces. In an assembly of two
 * components of the cylinder, Find Components finds them by a wildcard name, keeps the query under a
 * name, finds none hidden, and selects both; Up One Level is offered only for a nested component.
 * Select Chain joins the two circular edges through the seam (Connected Curves). The part is given the
 * attribute Supplier in Displayed Part Properties; in the assembly both components are found by it, one
 * gets Position in the Attributes tab of Component Properties and is found alone by it; the cylindrical
 * faces of both components are found from the assembly.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function advancedselection(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog", { name: "Advanced Selection" });
  const count = dialog.getByLabel("Found Count");
  const expectFound = async (/** @type {number} */ n) => {
    await page.waitForFunction((text) => document.querySelector('[aria-label="Found Count"]')?.textContent === text, `${n} found`, { timeout: 10000 });
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "30");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await settled(page);

  await page.getByRole("toolbar", { name: "Top Border Bar" }).getByLabel("Advanced Selection").click();
  await dialog.waitFor();
  await dialog.getByLabel("Object Type").selectOption("face");
  await expectFound(3);
  await dialog.getByLabel("Add Criterion").selectOption("surface");
  await dialog.getByLabel("Planar").uncheck();
  await dialog.getByLabel("Cylindrical").check();
  await expectFound(1);
  await dialog.getByLabel("Add Criterion").selectOption("radius");
  await dialog.getByLabel("Radius From").fill("8");
  await dialog.getByLabel("Radius To").fill("12");
  await expectFound(0);
  await dialog.getByLabel("Radius From").fill("4");
  await dialog.getByLabel("Radius To").fill("6");
  await expectFound(1);
  await shot("class-selection-faces");
  await dialog.getByRole("button", { name: "Select", exact: true }).click();
  await expectStatus(page, "1 object selected");
  const sets = dialog.getByLabel("Selection Sets");
  await dialog.getByText("Selection Sets", { exact: true }).click();
  await dialog.getByLabel("Selection Set Name").fill("bore");
  await dialog.getByRole("button", { name: "Save Selection" }).click();
  await expectStatus(page, "Set saved: bore, 1 object");
  await sets.getByRole("button", { name: /^bore/ }).waitFor();
  await dialog.getByLabel("Selection Set Name").fill("bores");
  await dialog.getByRole("button", { name: "Rename Set" }).click();
  await expectStatus(page, "Set renamed bores");
  await sets.getByRole("button", { name: /^bores/ }).waitFor();
  await dialog.getByLabel("Combine").selectOption("any");
  await dialog.getByLabel("Remove Radius").click();
  await expectFound(1);
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await dialog.waitFor({ state: "detached" });

  await page.getByLabel("Type Filter").selectOption("face");
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await page.keyboard.press("Control+a");
  await expectStatus(page, "3 objects selected");
  await settled(page);
  await shot("select-all-faces");
  await page.getByLabel("Type Filter").selectOption("none");
  await page.keyboard.press("Escape");
  await page.getByRole("toolbar", { name: "Top Border Bar" }).getByLabel("Advanced Selection").click();
  await dialog.waitFor();
  if (!(await sets.isVisible())) await dialog.getByText("Selection Sets", { exact: true }).click();
  await sets.getByRole("button", { name: /^bores/ }).click();
  await dialog.getByRole("button", { name: "Select Set" }).click();
  await expectStatus(page, "1 object selected");
  await settled(page);
  await shot("selection-set-selected");
  check((await dialog.getByRole("button", { name: "Up One Level" }).count()) === 0, "Up One Level is absent in a part");
  await dialog.getByLabel("Object Type").selectOption("edge");
  await dialog.getByLabel("Add Criterion").selectOption("curve");
  await dialog.getByLabel("Linear").uncheck();
  await dialog.getByLabel("Circular").check();
  await expectFound(2);
  await dialog.getByRole("button", { name: "Select", exact: true }).click();
  await expectStatus(page, "2 objects selected");
  await dialog.getByLabel("Chain Rule").selectOption("connected");
  await dialog.getByRole("button", { name: "Select Chain" }).click();
  await expectStatus(page, "3 objects selected");
  await settled(page);
  await shot("select-chain");
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await dialog.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");

  await file(page, "Properties");
  const properties = page.getByRole("dialog", { name: "Displayed Part Properties" });
  await properties.getByRole("button", { name: "Add Attribute" }).click();
  await properties.getByLabel("Attribute Title 1").fill("Supplier");
  await properties.getByLabel("Attribute Value 1").fill("ACME");
  await shot("part-attributes");
  await properties.getByRole("button", { name: "OK", exact: true }).click();
  await expectStatus(page, "Attributes changed");

  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("aspin");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (let added = 0; added < 2; added++) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: "aspin", exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
  await settled(page);

  await button(page, "Find Components").click();
  await dialog.waitFor();
  check((await dialog.getByLabel("Object Type").inputValue()) === "component", "Find Components opens on components");
  await expectFound(2);
  await dialog.getByLabel("Add Criterion").selectOption("name");
  await dialog.getByLabel("Name Match").selectOption("wildcard");
  await dialog.getByLabel("Name Text").fill("as*n");
  await expectFound(2);
  await dialog.getByLabel("Name Text").fill("x*");
  await expectFound(0);
  await dialog.getByLabel("Name Text").fill("AS?IN");
  await expectFound(2);
  await dialog.getByText("Saved Queries").click();
  await dialog.getByLabel("Query Name").fill("pins");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.getByLabel("Add Criterion").selectOption("state");
  await dialog.getByLabel("State Value").selectOption("hidden");
  await expectFound(0);
  await dialog.getByLabel("Saved Query").selectOption("pins");
  await expectFound(2);
  check((await dialog.getByLabel("Name Text").inputValue()) === "AS?IN", "the saved set brings its criteria back");
  await dialog.getByLabel("All Levels").uncheck();
  await expectFound(2);
  await shot("find-components");
  await dialog.getByRole("button", { name: "Select", exact: true }).click();
  await expectStatus(page, "2 objects selected");
  check((await count.textContent()) === "2 found", "the count stays after selecting");
  check(await dialog.getByRole("button", { name: "Up One Level" }).isDisabled(), "the top components have no level above them");
  await settled(page);
  await shot("find-components-selected");

  await dialog.getByLabel("Remove Name").click();
  await dialog.getByLabel("Add Criterion").selectOption("attribute");
  await dialog.getByLabel("Attribute Name").fill("supplier");
  await dialog.getByLabel("Attribute Test").selectOption("=");
  await dialog.getByLabel("Attribute Value").fill("acme");
  await expectFound(2);
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await dialog.waitFor({ state: "detached" });

  await page.locator("li[data-component-id]").first().click();
  const finder = page.getByRole("combobox", { name: "Command Search" });
  await finder.click();
  await finder.fill("component properties");
  await page.getByRole("listbox", { name: "Commands found" }).getByRole("option", { name: "Component Properties" }).first().click();
  const component = page.getByRole("dialog", { name: "Component Properties" });
  await component.waitFor();
  await component.getByRole("tab", { name: "Attributes" }).click();
  await component.getByRole("button", { name: "Add Attribute" }).click();
  await component.getByLabel("Attribute Title 1").fill("Position");
  await component.getByLabel("Attribute Value 1").fill("A1");
  await shot("component-attributes");
  await component.getByRole("button", { name: "OK", exact: true }).click();
  await component.waitFor({ state: "detached" });
  await page.waitForFunction(() => /Properties of .* changed/.test(document.body.textContent ?? ""));

  await button(page, "Find Components").click();
  await dialog.waitFor();
  await dialog.getByLabel("Add Criterion").selectOption("attribute");
  await dialog.getByLabel("Attribute Name").fill("Position");
  await dialog.getByLabel("Attribute Test").selectOption("exists");
  await expectFound(1);
  await dialog.getByLabel("Remove Attribute").click();
  await dialog.getByLabel("Object Type").selectOption("face");
  await dialog.getByLabel("Add Criterion").selectOption("surface");
  await dialog.getByLabel("Planar").uncheck();
  await dialog.getByLabel("Cylindrical").check();
  await expectFound(2);
  await dialog.getByRole("button", { name: "Select", exact: true }).click();
  await expectStatus(page, "2 objects selected");
  await settled(page);
  await shot("component-faces");
}
