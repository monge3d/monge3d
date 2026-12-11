// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, frames, hoverUntil, more, okAndWait, orient, settled, typePoint } from "./helpers.js";

/**
 * The Constraint Navigator beside the Assembly Navigator: a disc fixed, a pin touching it and a
 * Distance at odds with the Touch, listed flat, then by constraint status (the Distance under
 * Status=Error) and by component; a row selected selects the constraint in the graphics window and
 * in the Assembly Navigator, a component row selects the component; Rename from the context menu,
 * grouped by component, names the Touch in one row; and Suppress moves the Distance under Status=Info.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function constraintnavigator(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const components = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => components.getByRole("treeitem").filter({ hasText: name });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const navigator = page.getByRole("tree", { name: "Constraint tree" });
  const item = (/** @type {RegExp} */ name) => navigator.locator("li[data-constraint-id]").filter({ hasText: name }).first();
  const folders = () => navigator.locator("li[data-folder]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-folder")));
  const menu = page.getByRole("menu", { name: "Context menu" });
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const cylinder = async (/** @type {string} */ name, /** @type {string} */ diameter, /** @type {string} */ height) => {
    await more(page, "Cylinder");
    const dialog = page.getByRole("dialog", { name: "Cylinder" });
    await field(page, "Diameter", diameter);
    await field(page, "Height", height);
    await typePoint(page, "Specify Point", [null, null, null], dialog);
    await okAndWait(page, "Cylinder (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await cylinder("disc", "60", "10");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await cylinder("pin", "10", "30");

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  check((await page.getByRole("tab", { name: "Constraint Navigator" }).count()) === 0, "the Constraint Navigator should wait for an assembly");
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["disc", "pin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);

  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  await dialog.getByRole("radio", { name: "Fix" }).click();
  await row("disc").click();
  await dialog.getByText("Component disc").waitFor();
  await button(page, "Apply").click();
  await folder.getByRole("treeitem").filter({ hasText: /^Fix \(disc\)/ }).waitFor();

  await dialog.getByRole("radio", { name: "Touch Align" }).click();
  await orient(page, "Bottom");
  await settled(page);
  await hoverUntil(page, /^face:[4-6]$/, 16);
  await press();
  await dialog.getByText("Face of pin").waitFor();
  await orient(page, "Top");
  await settled(page);
  await hoverUntil(page, /^face:[1-3]$/, 16);
  await press();
  await dialog.getByText("Face of disc").waitFor();
  await button(page, "Apply").click();
  await folder.getByRole("treeitem").filter({ hasText: /^Touch \(pin, disc\)/ }).waitFor();

  await dialog.getByRole("radio", { name: "Distance" }).click();
  await hoverUntil(page, /^face:[1-3]$/, 16);
  await press();
  await hoverUntil(page, /^face:[4-6]$/, 16);
  await press();
  await dialog.getByRole("textbox", { name: "Distance" }).fill("40");
  await button(page, "Apply").click();
  await folder.getByRole("treeitem").filter({ hasText: /^Distance \(disc, pin\) = 40/ }).waitFor();
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await orient(page, "Trimetric");
  await settled(page);

  // Group by Constraints: each constraint over the components it holds, the Distance in error.
  await page.getByRole("tab", { name: "Constraint Navigator" }).click();
  await item(/Distance/).waitFor();
  check((await navigator.locator("li[data-constraint-id]").count()) === 3, `three constraints should be listed, there are ${await navigator.locator("li[data-constraint-id]").count()}`);
  check((await item(/Distance/).locator("[data-status-text]").textContent()) === "Error", "the Distance should read Error");
  await item(/Touch/).getByRole("button", { name: /^Expand/ }).click();
  const held = await navigator.locator("li[data-component-path]").evaluateAll((nodes) => nodes.map((node) => node.textContent));
  check(held.length === 2 && held[0]?.includes("pin") === true && held[1]?.includes("disc") === true, `the Touch should open on pin and disc, it opens on ${held.join(", ")}`);
  await shot("by-constraints");


  // Group by Constraint Status, from the context menu of the Name header.
  await page.getByRole("button", { name: /^Name/ }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Group by Constraint Status" }).click();
  await page.waitForFunction(() => document.querySelector('[data-grouping="constraintStatus"]') !== null, null, { timeout: 5000 });
  const byStatus = await folders();
  check(byStatus.some((label) => label?.startsWith("Status=Error")) && byStatus.some((label) => label?.startsWith("Status=OK")), `status folders should hold OK and Error, they are ${byStatus.join(", ")}`);
  const folderOfDistance = await navigator.evaluate((tree) => {
    let current = "";
    for (const node of tree.querySelectorAll("li")) {
      current = node.getAttribute("data-folder") ?? current;
      if (node.hasAttribute("data-constraint-id") && node.textContent?.includes("Distance")) return current;
    }
    return "";
  });
  check(folderOfDistance.startsWith("Status=Error"), `the Distance should sit under Status=Error, it sits under ${folderOfDistance}`);
  await shot("by-status");

  // Group by Components: the disc holds the three constraints.
  await page.getByRole("button", { name: /^Name/ }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Group by Components" }).click();
  await page.waitForFunction(() => document.querySelector('[data-grouping="components"]') !== null, null, { timeout: 5000 });
  const top = await navigator.locator("li[data-component-path]").evaluateAll((nodes) => nodes.map((node) => node.textContent));
  check(top.length === 2 && top[0]?.includes("disc") === true, `components should be disc then pin, they are ${top.join(", ")}`);
  await shot("by-components");

  // Selection: a constraint row selects its symbol and its node in the Assembly Navigator.
  await item(/Touch/).click();
  const id = await item(/Touch/).getAttribute("data-constraint-id");
  await page.locator(`[data-constraint-symbol="${id}"][data-selected="true"]`).waitFor({ timeout: 5000 });
  await expectStatus(page, "Touch (pin, disc)");
  await shot("selected");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await folder.locator(`li[data-constraint-id="${id}"][aria-selected="true"]`).waitFor({ timeout: 5000 });
  await page.getByRole("tab", { name: "Constraint Navigator" }).click();
  // A component row selects the component, and the constraint is let go.
  await navigator.locator("li[data-component-path]").filter({ hasText: /pin/ }).first().click();
  await page.locator(`[data-constraint-symbol="${id}"][data-selected="true"]`).waitFor({ state: "detached", timeout: 5000 });
  check((await navigator.locator('li[data-component-path][aria-selected="true"]').count()) >= 1, "the pin row should be selected");

  // Rename from the context menu of the Touch under the pin, the disc closed: the disc opens and
  // the name is typed in its row, the first that shows the Touch; both rows then show the new name.
  await navigator.locator("li[data-component-path]").filter({ hasText: /disc/ }).first().getByRole("button", { name: /^Collapse/ }).click();
  check((await navigator.locator("li[data-constraint-id]").filter({ hasText: /Touch/ }).count()) === 1, "with the disc closed the Touch should show once");
  await item(/Touch/).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Rename" }).click();
  const input = navigator.getByRole("textbox", { name: "Constraint name" });
  await input.waitFor();
  check((await input.count()) === 1, "the name should be typed in one row");
  check((await navigator.locator("li[data-constraint-id]").filter({ hasText: /Touch/ }).count()) === 1 && (await navigator.locator("li[data-constraint-id]").filter({ hasText: /Fix/ }).count()) === 1, "the disc should open to take the name");
  await input.fill("Seat");
  await shot("renaming");
  await input.press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-constraint-id]")].filter((node) => node.textContent?.includes("Seat (pin, disc)")).length === 2, null, { timeout: 10000 });
  check((await navigator.getByRole("textbox", { name: "Constraint name" }).count()) === 0, "the name box should be gone");
  await shot("renamed");

  // Suppress from the context menu: the Distance goes grey and under Status=Info.
  await page.getByRole("button", { name: /^Name/ }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Group by Constraint Status" }).click();
  await item(/Distance/).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Suppress" }).click();
  await expectStatus(page, "suppressed");
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-folder]")].some((node) => node.getAttribute("data-folder")?.startsWith("Status=Info")), null, { timeout: 10000 });
  check((await item(/Distance/).locator("[data-status-text]").textContent()) === "Suppressed", "the Distance should read Suppressed");
  const after = await folders();
  check(!after.some((label) => label?.startsWith("Status=Error")), `nothing should be left in error, folders are ${after.join(", ")}`);
  await shot("suppressed");

  // The grouping shows above the list and its button opens the same menu as the Name header.
  const groupRow = page.getByRole("button", { name: "Group by" });
  check(((await groupRow.textContent()) ?? "").includes("Constraint Status"), `the grouping row should read Constraint Status, it reads ${await groupRow.textContent()}`);
  await groupRow.click();
  await menu.getByRole("menuitem", { name: "Group by Components" }).click();
  await page.waitForFunction(() => document.querySelector('[data-grouping="components"]') !== null, null, { timeout: 5000 });
  check(((await groupRow.textContent()) ?? "").includes("Components"), "the grouping row should follow the change");
  await shot("grouping-row");

  // Show in Assembly Navigator: a constraint between two components offers both; the one chosen is selected there.
  await item(/Seat/).first().click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Show in Assembly Navigator" }).hover();
  await page.getByRole("menuitem", { name: "disc", exact: true }).waitFor();
  await page.getByRole("menuitem", { name: "pin", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Components"] li[aria-selected="true"]')?.textContent?.includes("pin") === true, null, { timeout: 5000 });
  await shot("shown-in-assembly-navigator");
  await page.getByRole("tab", { name: "Constraint Navigator" }).click();
  await navigator.locator("li[data-component-path]").filter({ hasText: /disc/ }).first().click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Show in Assembly Navigator" }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Components"] li[aria-selected="true"]')?.textContent?.includes("disc") === true, null, { timeout: 5000 });

  // Shift selects the constraints between the anchor and the row clicked; Ctrl toggles one. The Constraints folder of the Assembly Navigator shows the same selection.
  await page.getByRole("tab", { name: "Constraint Navigator" }).click();
  await page.getByRole("button", { name: "Group by" }).click();
  await menu.getByRole("menuitem", { name: "Group by Constraints", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-grouping="constraints"]') !== null, null, { timeout: 5000 });
  const rowsOf = navigator.locator("li[data-constraint-id]");
  const total = await rowsOf.count();
  check(total >= 3, `three constraints should be listed, there are ${total}`);
  const chosen = () => navigator.locator('li[data-constraint-id][aria-selected="true"]').count();
  await rowsOf.first().click();
  check((await chosen()) === 1, "a plain click should select one constraint");
  await rowsOf.nth(total - 1).click({ modifiers: ["Shift"] });
  check((await chosen()) === total, `Shift should select the ${total} constraints, ${await chosen()} are selected`);
  await expectStatus(page, `${total} constraints selected`);
  await shot("constraints-range");
  await rowsOf.nth(1).click({ modifiers: ["Control"] });
  check((await chosen()) === total - 1, "Ctrl on a selected constraint should take it out");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  check((await folder.locator('li[data-constraint-id][aria-selected="true"]').count()) === total - 1, "the Constraints folder should show the same selection");
  await page.getByRole("tab", { name: "Constraint Navigator" }).click();
  await rowsOf.first().click();
  check((await chosen()) === 1, "a plain click should leave one constraint selected");

  // The Constraint Navigator takes the width of the resource bar and its grip, as the other navigators do.
  const constraintPanel = page.locator('aside[aria-label="Constraint Navigator"]');
  const grip = await page.getByRole("separator", { name: "Resize Navigator" }).boundingBox();
  const narrow = await constraintPanel.boundingBox();
  if (!grip || !narrow) throw new Error("the Constraint Navigator has no grip");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 80, grip.y + grip.height / 2, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  const widened = await constraintPanel.boundingBox();
  check(widened !== null && Math.abs(widened.width - narrow.width - 80) <= 2, `the Constraint Navigator should be 80 px wider, it went from ${narrow.width} to ${widened?.width}`);
  await shot("constraint-navigator-wider");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const beside = await page.locator('aside[aria-label="Assembly Navigator"]').boundingBox();
  check(beside !== null && widened !== null && Math.abs(beside.width - widened.width) <= 1, `the Assembly Navigator should share the width: ${beside?.width} against ${widened?.width}`);
  await page.getByRole("separator", { name: "Resize Navigator" }).dblclick();
}
