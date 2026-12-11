// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, frames, hoverUntil, more, okAndWait, probe, settled, tab, viewportBox } from "./helpers.js";

/**
 * What the hands do without looking: F4 and the list of the last commands, F1 in a command,
 * Make Constant on a field driven by a formula, a click in empty space that deselects, the radial
 * menus of the right button held down with their blind gesture, and Ctrl+double-click that fits.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function gestures(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const radial = page.getByRole("menu", { name: /^Radial menu/ });
  const block = page.getByRole("dialog", { name: "Block", exact: true });
  const pressed = async (/** @type {string} */ name) => (await button(page, name).getAttribute("aria-pressed")) === "true";
  /** Holds the right button at a place until the radial menu shows, moves by an offset, and lets go. */
  const hold = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ dx, /** @type {number} */ dy, /** @type {RegExp} */ title, /** @type {string | null} */ capture = null) => {
    await page.mouse.move(x, y);
    await page.mouse.down({ button: "right" });
    await page.getByRole("menu", { name: title }).getByRole("menuitem").first().waitFor();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await frames(page);
    if (capture) await shot(capture);
    await page.mouse.up({ button: "right" });
    await frames(page);
  };
  /** The blind gesture: the right button pressed, moved at once, released before any menu shows. */
  const flick = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ dx, /** @type {number} */ dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(x + dx, y + dy, { steps: 3 });
    await page.mouse.up({ button: "right" });
    await frames(page);
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // F4 with nothing to repeat says so.
  await page.keyboard.press("F4");
  await expectStatus(page, "No command to repeat yet");

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");

  // F4 starts the last command again; F1 opens the page of that command beside the dialog, which stays open.
  await page.keyboard.press("F4");
  await block.waitFor();
  await page.keyboard.press("F1");
  const help = page.getByRole("complementary", { name: "Help" });
  await page.locator('[role="complementary"][aria-label="Help"][data-help-page="commands/block"]').waitFor();
  await shot("help-in-command");
  await help.getByRole("button", { name: "Close Help" }).click();
  await help.waitFor({ state: "detached" });
  await block.waitFor();

  // Make Constant: a field driven by a formula takes the value the formula comes to.
  const length = block.getByLabel("Length (XC)", { exact: true });
  await length.fill("2*35");
  await block.getByText("= 70").waitFor();
  await block.getByRole("button", { name: "Formula options" }).first().click();
  await block.getByRole("menuitem", { name: "Make Constant" }).click();
  check((await length.inputValue()) === "70", "Make Constant did not replace the formula by its value");
  await page.keyboard.press("Escape");
  await block.waitFor({ state: "detached" });

  // The list of the last commands, the latest first.
  await button(page, "Datum Plane").click();
  await page.keyboard.press("Escape");
  await button(page, "Repeat Command").click();
  const menu = page.getByRole("menu", { name: "Context menu" });
  const listed = await menu.getByRole("menuitem").allInnerTexts();
  check(listed[0]?.startsWith("Datum Plane") === true && listed[1]?.startsWith("Block") === true, `Repeat Command lists ${listed.join(" / ")}`);
  await shot("repeat-command-list");
  await menu.getByRole("menuitem", { name: /^Block/ }).click();
  await block.waitFor();
  await page.keyboard.press("Escape");
  await block.waitFor({ state: "detached" });

  // A click in empty space, outside of a command, deselects everything.
  const box = await viewportBox(page);
  const empty = { x: box.x + box.width - 60, y: box.y + 60 };
  const onTop = await hoverUntil(page, /^face:box:1:zmax/);
  await clickAt(page, onTop.x, onTop.y);
  const row = navigator.locator('li[aria-selected="true"]');
  await row.getByText("Block (1)").waitFor();
  await clickAt(page, empty.x, empty.y);
  await frames(page);
  check((await row.count()) === 0, "a click in empty space left the block selected");
  check((await page.getByRole("toolbar", { name: "Shortcut toolbar" }).count()) === 0, "the shortcut toolbar stayed after deselecting");

  // The right button held in empty space: View radial. Releasing over an entry runs it.
  await hold(empty.x - 140, empty.y + 120, 0, 70, /Radial menu: View/, "view-radial");
  await tab(page, "View");
  check(await pressed("Shaded"), "the view radial did not set the Shaded style");
  // Released at its centre, the radial does nothing.
  await hold(empty.x - 140, empty.y + 120, 2, 2, /Radial menu: View/);
  check(await pressed("Shaded"), "a radial released at its centre ran something");
  check((await radial.count()) === 0, "the radial menu stayed open");
  // The blind gesture: a flick to the left, without waiting, is Wireframe with Dim Edges; to the right, Shaded with Edges.
  await flick(empty.x - 140, empty.y + 120, -70, 0);
  check(await pressed("Wireframe with Dim Edges"), "the flick to the left did not set the wireframe style");
  await flick(empty.x - 140, empty.y + 120, 70, 0);
  check(await pressed("Shaded with Edges"), "the flick to the right did not set the shaded with edges style");
  check((await radial.count()) === 0, "a flick opened the radial menu");
  // A right click without holding is still the context menu.
  await clickAt(page, empty.x - 140, empty.y + 120, { button: "right" });
  await menu.getByRole("menuitem", { name: "Fit" }).waitFor();
  await page.keyboard.press("Escape");
  // With Ctrl+Shift, the right button opens no radial menu.
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.mouse.move(empty.x - 140, empty.y + 120);
  await page.mouse.down({ button: "right" });
  await page.waitForTimeout(700);
  check((await radial.count()) === 0, "Ctrl+Shift and the right button opened a radial menu");
  await page.mouse.up({ button: "right" });
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await page.keyboard.press("Escape");
  await tab(page, "Home");

  // The right button held on an object: its own radial. Up is Edit Parameters.
  await hold(onTop.x, onTop.y, 0, -70, /Radial menu: Block \(1\)/, "object-radial");
  await block.waitFor();
  // In a command, the radial holds its buttons: down is Cancel.
  await hold(empty.x - 140, empty.y + 120, 0, 70, /Radial menu: Block/);
  await block.waitFor({ state: "detached" });
  // The blind gesture on an object: a flick down on the block asks to delete it.
  await flick(onTop.x, onTop.y, 0, 70);
  const confirm = page.getByRole("alertdialog");
  if ((await confirm.count()) > 0) await confirm.getByRole("button", { name: "Cancel" }).click();
  else {
    // Nothing depends on the block: it is deleted at once, and Undo brings it back.
    await navigator.getByText("The part is empty").waitFor();
    await button(page, "Undo").click();
    await navigator.getByText("Block (1)", { exact: true }).waitFor();
    await settled(page);
  }

  // Ctrl+double-click fits the view, wherever it is done.
  await page.mouse.move(box.cx, box.cy);
  for (let turn = 0; turn < 6; turn++) await page.mouse.wheel(0, -400);
  await settled(page);
  const corner = { x: box.cx + 330, y: box.cy + 230 };
  await page.mouse.move(corner.x, corner.y);
  await frames(page);
  check(/^(face|edge)/.test((await probe(page)) ?? ""), "zooming in did not bring the block under the corner of the window");
  await shot("zoomed-in");
  await page.keyboard.down("Control");
  await page.mouse.dblclick(box.cx, box.cy);
  await page.keyboard.up("Control");
  await settled(page);
  check((await page.getByRole("dialog").count()) === 0, "Ctrl+double-click opened a dialog instead of fitting the view");
  await page.mouse.move(corner.x + 1, corner.y);
  await frames(page);
  check(!/^(face|edge)/.test((await probe(page)) ?? ""), "Ctrl+double-click did not fit the view");
  await shot("fitted-by-ctrl-double-click");

  // The preference turned off, Ctrl+double-click is a double-click: it edits the object.
  await file(page, "Preferences");
  await page.getByRole("dialog", { name: "Preferences" }).getByLabel("Ctrl+double-click fits the view").uncheck();
  await page.getByRole("dialog", { name: "Preferences" }).getByRole("button", { name: "Close" }).last().click();
  const again = await hoverUntil(page, /^face:box:1:zmax/);
  await page.keyboard.down("Control");
  await page.mouse.dblclick(again.x, again.y);
  await page.keyboard.up("Control");
  await block.waitFor();
  await page.keyboard.press("Escape");
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
