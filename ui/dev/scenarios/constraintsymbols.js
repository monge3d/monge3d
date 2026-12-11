// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, frames, hoverUntil, more, okAndWait, orient, settled, typePoint } from "./helpers.js";

/**
 * What Assembly Constraints shows besides its dialog: a disc fixed and a pin, the pin's degrees of
 * freedom before and after a Touch, a symbol for each constraint coloured by its status (a Distance
 * at odds with the Touch in red), Cycle Last Constraint taking the other side of the Distance once
 * the Touch is suppressed, a click on a symbol selecting its constraint in the Assembly Navigator,
 * symbols hidden one by one and all at once, and Convert To turning the Distance into a Parallel.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function constraintsymbols(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const constraint = (/** @type {RegExp} */ name) => folder.getByRole("treeitem").filter({ hasText: name });
  const symbols = page.locator("[data-constraint-symbol]");
  const symbolOf = async (/** @type {RegExp} */ name) => {
    const id = await constraint(name).getAttribute("data-constraint-id");
    return page.locator(`[data-constraint-symbol="${id}"]`);
  };
  const expectOrigin = async (/** @type {string} */ name, /** @type {string} */ expected) => {
    await page.waitForFunction((value) => [...document.querySelectorAll("li[data-component-id]")].some((each) => each.getAttribute("data-origin") === value), expected, { timeout: 10000 }).catch(() => {});
    const origin = (await row(name).getAttribute("data-origin")) ?? "";
    check(origin === expected, `${name} should be at ${expected}, it is at ${origin}`);
  };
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
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["disc", "pin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);
  await row("pin").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await expectOrigin("pin", "50,0,0");

  // The pin unconstrained: three arrows and three arcs, from the context menu of its row.
  await row("pin").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Show Degrees of Freedom" }).click();
  await page.locator('[data-freedoms="3,3"]').waitFor();
  await expectStatus(page, "pin: 6 degrees of freedom");
  await orient(page, "Trimetric");
  await settled(page);
  await shot("freedoms-before");

  // A Fix on the disc, designated by its row.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  check((await dialog.getByLabel("Arrangements").inputValue()) === "component", "Arrangements should start on Use Component Properties");
  check((await dialog.getByLabel(/Dynamic Positioning/).count()) === 0, "Dynamic Positioning, which cannot be turned off, should not be offered");
  await dialog.getByRole("radio", { name: "Fix" }).click();
  await row("disc").click();
  await dialog.getByText("Component disc").waitFor();
  await button(page, "Apply").click();
  await constraint(/^Fix \(disc\)/).waitFor();
  await symbols.first().waitFor();

  // Touch: the bottom of the pin on the top of the disc; the pin keeps two translations and one turn.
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
  await expectOrigin("pin", "50,0,10");
  await constraint(/^Touch \(pin, disc\)/).waitFor();
  await page.locator('[data-freedoms="2,1"]').waitFor();
  check((await symbols.count()) === 2, `two symbols should be drawn, there are ${await symbols.count()}`);
  check((await (await symbolOf(/^Touch/)).getAttribute("data-tone")) === "solved", "the Touch symbol should be in the solved colour");
  await orient(page, "Trimetric");
  await settled(page);
  await shot("freedoms-after-touch");

  // A Distance of 40 between the two tops, at odds with the Touch: its symbol turns red.
  await dialog.getByRole("radio", { name: "Distance" }).click();
  await orient(page, "Top");
  await settled(page);
  await hoverUntil(page, /^face:[1-3]$/, 16);
  await press();
  await hoverUntil(page, /^face:[4-6]$/, 16);
  await press();
  await dialog.getByRole("textbox", { name: "Distance" }).fill("40");
  await button(page, "Apply").click();
  await constraint(/^Distance \(disc, pin\) = 40/).waitFor();
  await page.waitForFunction(() => document.querySelector('[data-tone="conflicting"]') !== null, null, { timeout: 10000 });
  await orient(page, "Front");
  await settled(page);
  await shot("conflict");

  // The Touch suppressed, the Distance holds; Cycle Last Constraint takes its other side.
  await page.getByRole("checkbox", { name: /^Activate Touch \(pin, disc\)/ }).click();
  await expectOrigin("pin", "50,0,20");
  check((await (await symbolOf(/^Touch/)).getAttribute("data-tone")) === "inactive", "the suppressed Touch should be grey");
  await dialog.getByRole("button", { name: "Cycle" }).click();
  await expectOrigin("pin", "50,0,-60");
  await expectStatus(page, "cycled");
  await settled(page);
  await shot("cycled");
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });

  // A click on the symbol of the Fix selects it in the Constraints folder.
  await (await symbolOf(/^Fix/)).locator('[role="button"]').click();
  await page.waitForFunction(() => document.querySelector('li[data-constraint-id][aria-selected="true"]')?.textContent?.startsWith("Fix") === true, null, { timeout: 5000 });
  await shot("symbol-selected");

  // Hidden one by one from its row, then all of them from the folder.
  await page.getByRole("checkbox", { name: /^Display Touch \(pin, disc\) in Graphics Window/ }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-constraint-symbol]").length === 2, null, { timeout: 5000 });
  await page.getByRole("checkbox", { name: "Display Constraints in Graphics Window" }).click();
  await symbols.first().waitFor({ state: "detached" });
  await page.getByRole("checkbox", { name: "Display Constraints in Graphics Window" }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-constraint-symbol]").length === 2, null, { timeout: 5000 });

  // Convert To: the Distance becomes a Parallel, keeping its two faces.
  await constraint(/^Distance/).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: "Convert To" }).hover();
  await page.getByRole("menuitem", { name: "Parallel", exact: true }).click();
  await constraint(/^Parallel \(disc, pin\)/).waitFor();
  await expectStatus(page, "converted");
  await shot("converted");

  // Show and Hide Constraints between the disc and nothing else: its Fix alone stays drawn; Show All brings every constraint back, the Touch hidden from its row included (decision 240).
  await page.keyboard.press("Escape");
  await row("disc").click();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await page.getByRole("button", { name: "Show and Hide Constraints" }).click();
  const showHide = page.getByRole("dialog", { name: "Show and Hide Constraints" });
  await showHide.getByLabel("Visible Constraints").selectOption("between");
  await showHide.getByRole("button", { name: "Apply" }).click();
  await expectStatus(page, /^1 constraint shown/);
  await page.waitForFunction(() => document.querySelectorAll("[data-constraint-symbol]").length === 1, null, { timeout: 5000 });
  await shot("constraints-between-disc");
  await showHide.getByRole("button", { name: "Show All" }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-constraint-symbol]").length === 3, null, { timeout: 5000 });
  await showHide.getByRole("button", { name: "Cancel" }).click();
  await showHide.waitFor({ state: "detached" });
}
