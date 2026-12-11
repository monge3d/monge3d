// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, hoverUntil, more, okAndWait, settled, tab, viewportBox } from "./helpers.js";

/**
 * A still left click in empty space with nothing selected opens the view toolbox at the cursor: Measure,
 * Repeat Command, Fit, the orientations, the rendering styles, Undo, Redo. With a selection that
 * click only deselects; a drag, an Escape or a click elsewhere opens or leaves nothing.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function backgroundmenu(page, shot) {
  const menu = page.getByRole("toolbar", { name: "View toolbox" });
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  const box = await viewportBox(page);
  const empty = { x: box.x + box.width - 80, y: box.y + 80 };
  const entries = async () => menu.getByRole("button").evaluateAll((buttons) => buttons.map((each) => each.getAttribute("aria-label") ?? ""));
  const item = (/** @type {RegExp} */ name) => menu.getByRole("button", { name });
  const disabled = async (/** @type {RegExp} */ name) => (await item(name).isDisabled());

  // Nothing done yet: the menu opens, with Repeat, Undo and Redo greyed.
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();
  const first = await entries();
  const expected = ["Measure", "Repeat Command", "Fit", "Orient View: Trimetric", "Orient View: Isometric", "Orient View: Top", "Orient View: Front", "Orient View: Right", "Orient View: Back", "Orient View: Bottom", "Orient View: Left", "Shaded with Edges", "Shaded", "Wireframe with Dim Edges", "Wireframe with Hidden Edges", "Static Wireframe", "Studio", "Undo", "Redo"];
  check(first.join(" / ") === expected.join(" / "), `the toolbox holds ${first.join(" / ")}`);
  check((await item(/^Shaded with Edges$/).getAttribute("aria-pressed")) === "true", "the rendering style in force should be shown pressed");
  check(await disabled(/^Repeat Command/), "Repeat Command should be greyed with no command started");
  check(await disabled(/^Undo/), "Undo should be greyed with nothing done");
  check(await disabled(/^Redo/), "Redo should be greyed with nothing undone");
  await shot("background-menu-empty");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await page.keyboard.press("Control+f");
  await settled(page);

  // After a Block: Repeat names it, Undo is available.
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();
  check(!(await disabled(/^Repeat Block/)), "Repeat Block should be available");
  check(!(await disabled(/^Undo/)), "Undo should be available after the Block");
  check(await disabled(/^Redo/), "Redo should stay greyed");
  await shot("background-menu");

  // An orientation from the toolbox closes it and turns the view.
  await item(/^Orient View: Top$/).click();
  await menu.waitFor({ state: "detached" });
  await settled(page);
  await shot("background-menu-top");
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();
  await item(/^Wireframe with Dim Edges$/).click();
  await menu.waitFor({ state: "detached" });
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();
  check((await item(/^Wireframe with Dim Edges$/).getAttribute("aria-pressed")) === "true", "the toolbox should show the style chosen from it");
  await item(/^Shaded with Edges$/).click();
  await menu.waitFor({ state: "detached" });
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();
  await item(/^Orient View: Trimetric$/).click();
  await menu.waitFor({ state: "detached" });
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();
  await item(/^Fit$/).click();
  await menu.waitFor({ state: "detached" });
  await settled(page);

  // A click elsewhere closes it and opens none.
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();
  await clickAt(page, empty.x - 100, empty.y + 300);
  await frames(page);
  check((await menu.count()) === 0, "a click elsewhere left the menu open or opened another");

  // A drag opens none.
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down();
  await page.mouse.move(empty.x - 40, empty.y + 30, { steps: 4 });
  await page.mouse.up();
  await frames(page);
  check((await menu.count()) === 0, "a drag opened the menu");

  // With a selection, the click in empty space only deselects; the next one opens the menu.
  const onTop = await hoverUntil(page, /^face:box:1:zmax/);
  await clickAt(page, onTop.x, onTop.y);
  const row = navigator.locator('li[aria-selected="true"]');
  await row.getByText("Block (1)").waitFor();
  await clickAt(page, empty.x, empty.y);
  check((await row.count()) === 0, "the click in empty space left the block selected");
  check((await menu.count()) === 0, "the click that deselected opened the menu");
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();

  // Repeat starts the Block dialog again.
  await item(/^Repeat Block/).click();
  await page.getByRole("dialog", { name: "Block", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Block", exact: true }).waitFor({ state: "detached" });

  // While a dialog waits for objects the click opens nothing.
  await tab(page, "Analysis");
  await button(page, "Measure").click();
  const measuring = page.getByRole("dialog", { name: "Measure" });
  await measuring.waitFor();
  await clickAt(page, empty.x, empty.y);
  check((await menu.count()) === 0, "the menu opened while Measure waits for an object");
  await page.keyboard.press("Escape");
  await measuring.waitFor({ state: "detached" });

  // Measure from the menu.
  await clickAt(page, empty.x, empty.y);
  await menu.waitFor();
  await item(/^Measure/).click();
  await measuring.waitFor();
  await shot("background-menu-measure");
}
