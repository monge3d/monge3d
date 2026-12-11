// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, file, finishSketch, frames, hoverUntil, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * The dialogs of the modelling commands and what guards the part: values that are refused with
 * their reason, Apply keeping the values, a dialog that can be moved, the middle button that
 * cannot confirm twice, the direction of a hole, the context menu of the Part Navigator, a
 * deletion that names what depends on it, a sketch that survives a reload, and New that asks.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function dialogs(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const ok = button(page, "OK");

  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, cx, cy);
  await clickAt(page, cx + 220, cy - 140);
  await finishSketch(page);

  // A value that is not a number is refused with its reason, and OK is not available.
  await row("Sketch (1)").click();
  await button(page, "Extrude").click();
  const extrude = page.getByRole("dialog", { name: "Extrude" });
  const end = extrude.getByLabel("End Distance");
  await end.fill("0x10");
  await extrude.getByRole("alert").getByText('End: "0x10" is not a number').waitFor();
  check(await ok.isDisabled(), "OK should not be available while a value is refused");
  await expectCue(page, "Correct the value shown in the dialog");
  await shot("refused-value");
  await end.fill("");
  await extrude.getByRole("alert").getByText("End: enter a value").waitFor();
  await end.fill("12,5");
  await page.waitForTimeout(400);
  check(await ok.isEnabled(), "a value written with a comma should be accepted");

  // The dialog is moved by its title bar.
  const title = extrude.getByTestId("dialog-title");
  const before = await extrude.boundingBox();
  await title.hover({ position: { x: 60, y: 10 } });
  await page.mouse.down();
  await page.mouse.move(cx + 200, cy + 120, { steps: 5 });
  await page.mouse.up();
  const after = await extrude.boundingBox();
  check(before !== null && after !== null && after.x > before.x + 100, "the dialog did not follow its title bar");

  // It can be put anywhere in the window, over the Part Navigator and the ribbon, never out of it.
  const grabbed = await title.boundingBox();
  check(grabbed !== null, "the dialog title bar is not visible");
  await page.mouse.move(grabbed.x + 60, grabbed.y + 10);
  await page.mouse.down();
  await page.mouse.move(80, 180, { steps: 5 });
  await page.mouse.up();
  const over = await extrude.boundingBox();
  const treeBox = await navigator.boundingBox();
  check(over !== null && treeBox !== null && over.x < treeBox.x + treeBox.width - 40, "the dialog could not be placed over the Part Navigator");
  await shot("dialog-over-navigator");
  await page.mouse.move(over.x + 60, over.y + 10);
  await page.mouse.down();
  await page.mouse.move(-500, -500, { steps: 3 });
  await page.mouse.up();
  const corner = await extrude.boundingBox();
  check(corner !== null && corner.x >= 0 && corner.y >= 0, "the dialog left the window");
  await page.mouse.move(corner.x + 60, corner.y + 10);
  await page.mouse.down();
  await page.mouse.move(cx + 200, cy + 120, { steps: 5 });
  await page.mouse.up();

  // Apply creates the feature and keeps the dialog, with the values just used.
  await extrude.getByRole("button", { name: "Apply", exact: true }).click();
  await row("Extrude (2)").waitFor();
  await extrude.getByText("Select Curve (0)").waitFor();
  check((await end.inputValue()) === "12,5", "Apply should reopen the dialog with the values just used");
  check(await ok.isDisabled(), "OK should wait for a section");
  await shot("after-apply");
  await extrude.getByRole("button", { name: "Cancel", exact: true }).click();
  await settled(page);

  // Two quick middle clicks confirm once.
  await button(page, "Edge Blend").click();
  const edge = await hoverUntil(page, /^edge:edge\(extrude:2:end\|extrude:2:side/, 12);
  await clickAt(page, edge.x, edge.y);
  await page.getByText("Select Edge (1)").waitFor();
  await page.mouse.move(cx + 300, cy + 250);
  for (let k = 0; k < 2; k++) {
    await page.mouse.down({ button: "middle" });
    await page.mouse.up({ button: "middle" });
  }
  await row("Edge Blend (3)").waitFor();
  await expectStatus(page, "Edge Blend created");
  await page.waitForTimeout(500);
  check((await navigator.getByText(/^Edge Blend/).count()) === 1, "two quick middle clicks created two features");

  // A hole from a sketch point on the top face: its direction can be chosen, and a wrong one is refused.
  await sketchOn(page, /^face:extrude:2:end/);
  const face = await viewportBox(page);
  await button(page, "Point").click();
  await clickAt(page, face.cx + 20, face.cy + 10);
  await finishSketch(page);
  await row("Sketch (4)").click();
  await button(page, "Hole").click();
  const hole = page.getByRole("dialog", { name: "Hole" });
  await hole.getByLabel("Diameter").fill("6");
  await hole.getByLabel("Hole Direction").selectOption("1");
  await hole.getByRole("alert").waitFor();
  check(await ok.isDisabled(), "a hole that drills nothing should not be offered");
  await shot("hole-direction-refused");
  await hole.getByLabel("Hole Direction").selectOption("0");
  await page.waitForTimeout(500);
  await ok.click();
  await row("Simple Hole (5)").waitFor();

  // The context menu of a feature in the Part Navigator: Rename.
  await row("Extrude (2)").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  for (const entry of ["Edit Parameters", "Suppress", "Rename", "Delete"]) await menu.getByRole("menuitem", { name: new RegExp(`^${entry}`) }).waitFor();
  await shot("navigator-context-menu");
  await menu.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await navigator.getByLabel("Feature name").fill("Base");
  await navigator.getByLabel("Feature name").press("Enter");
  await row('Extrude (2) "Base"').waitFor();

  // Suppressing from the check box, and back.
  const faces = navigator.getByTestId("faces");
  const whole = await faces.innerText();
  await navigator.getByLabel("Suppress Simple Hole (5)").click();
  await navigator.locator('li[data-state="suppressed"]').getByText("Simple Hole (5)").waitFor();
  check((await faces.innerText()) !== whole, "suppressing the hole did not change the solid");
  await shot("hole-suppressed");
  await navigator.getByLabel("Unsuppress Simple Hole (5)").click();
  await navigator.locator('li[data-state="up to date"]').getByText("Simple Hole (5)").waitFor();

  // Deleting a feature others are built on names them first.
  await row("Sketch (1)").click();
  await page.keyboard.press("Delete");
  const confirm = page.getByRole("alertdialog", { name: "Delete" });
  for (const dependent of ["Base", "Edge Blend (3)", "Sketch (4)", "Simple Hole (5)"]) await confirm.getByRole("listitem").getByText(dependent, { exact: true }).waitFor();
  await shot("delete-names-the-dependents");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await row("Simple Hole (5)").waitFor();

  // A reload of the page while a sketch is edited comes back to it.
  await row("Sketch (4)").dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  const again = await viewportBox(page);
  await button(page, "Point").click();
  await clickAt(page, again.cx - 60, again.cy - 20);
  await expectStatus(page, "Sketch needs 4 constraints");
  await page.reload();
  await button(page, "Finish Sketch").waitFor();
  await expectStatus(page, "Sketch needs 4 constraints");
  await settled(page);
  await shot("sketch-back-after-reload");
  await button(page, "Exit Sketch").click();
  await page.getByRole("alertdialog", { name: "Exit Sketch" }).getByRole("button", { name: "Discard the Changes" }).click();
  await button(page, "Sketch").waitFor();

  // Closing the tab of a part with changes no file holds asks first; New opens a part in a tab of its own.
  const current = page.getByRole("tablist", { name: "Open parts" }).getByRole("tab", { selected: true });
  await current.getByRole("button", { name: /^Close / }).click();
  const closing = page.getByRole("alertdialog", { name: "Close" });
  await closing.getByRole("list", { name: "Files with changes" }).waitFor();
  await shot("close-asks-first");
  await closing.getByRole("button", { name: "Cancel" }).click();
  await row("Simple Hole (5)").waitFor();
  await file(page, "New");
  await navigator.getByText("The part is empty").waitFor();
  await frames(page);
}
