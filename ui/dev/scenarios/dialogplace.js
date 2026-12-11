// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, screenOf, settled, tab, viewportBox } from "./helpers.js";

/**
 * Where dialogs open: every command's at the top left corner of the graphics window, Fit framing the
 * part beside it; a second dialog beside the first; the place the user leaves a dialog at becomes
 * the place of the next command's; a dialog that grows keeps OK, Apply and Cancel on screen.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function dialogplace(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor({ timeout: 60000 });
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");

  // Shortcut Keys lists the keys of the commands, filtered by a word.
  await tab(page, "Tools");
  await button(page, "Shortcut Keys").click();
  const keys = page.getByRole("dialog", { name: "Shortcut Keys" });
  await keys.getByLabel("Filter shortcut keys").fill("fit");
  const listed = (await keys.getByRole("table", { name: "Shortcut keys" }).innerText()).replace(/\s+/g, " ");
  check(/Fit.*Ctrl\+F/.test(listed), `Shortcut Keys should list Fit and Ctrl+F: ${listed.slice(0, 200)}`);
  await shot("shortcut-keys");
  await page.keyboard.press("Escape");
  await keys.waitFor({ state: "detached" });
  await tab(page, "Home");

  const main = await page.locator("main").boundingBox();
  if (!main) throw new Error("the graphics window is not on the page");
  const tabs = await page.getByRole("tablist", { name: "Open parts" }).boundingBox();
  const view = { ...main, ...(await viewportBox(page)), x: main.x, y: tabs ? tabs.y + tabs.height : main.y };
  /** @param {import("playwright").Locator} dialog */
  const boxOf = async (dialog) => {
    const box = await dialog.boundingBox();
    if (!box) throw new Error("the dialog is not shown");
    return box;
  };
  const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= 2;
  const corners = [0, 100].flatMap((x) => [0, 60].flatMap((y) => [0, 10].map((z) => /** @type {[number, number, number]} */ ([x, y, z]))));

  // Two commands, the same place: the top left corner of the graphics window, under its tabs.
  for (const name of ["Block", "Cylinder"]) {
    await more(page, name);
    const dialog = page.getByRole("dialog", { name });
    const box = await boxOf(dialog);
    check(near(box.x, view.x + 12) && near(box.y, view.y + 12), `${name} should open at the top left corner of the graphics window, it is at ${box.x}, ${box.y} (window ${view.x}, ${view.y})`);
    // Fit with the dialog open frames the part in what the dialog leaves free.
    await page.keyboard.press("Control+f");
    await settled(page);
    const drawn = await Promise.all(corners.map((at) => screenOf(page, at)));
    const leftmost = Math.min(...drawn.map((at) => at.x));
    check(leftmost > box.x + box.width, `Fit should keep the part off ${name}: its left end is at ${Math.round(leftmost)}, the dialog ends at ${Math.round(box.x + box.width)}`);
    await shot(`${name.toLowerCase()}-fitted-beside`);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }

  // A second dialog opens beside the first, not over it: Measure while View Section is open.
  await page.keyboard.press("Control+h");
  const section = page.getByRole("dialog", { name: "View Section" });
  await section.waitFor();
  await tab(page, "Analysis");
  await button(page, "Measure").click();
  const measure = page.getByRole("dialog", { name: "Measure" });
  await measure.waitFor();
  const [first, second] = [await boxOf(section), await boxOf(measure)];
  check(second.x >= first.x + first.width, `Measure should open beside View Section: View Section ends at ${first.x + first.width}, Measure starts at ${second.x}`);
  await shot("two-dialogs");
  await page.keyboard.press("Escape");
  await measure.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await section.waitFor({ state: "detached" });
  await tab(page, "Home");
  await more(page, "Block");
  const block = page.getByRole("dialog", { name: "Block" });

  // Moved by the user, the place is the next command's: Cylinder opens where Block was left.
  const title = await boxOf(block.getByTestId("dialog-title"));
  await page.mouse.move(title.x + 60, title.y + 10);
  await page.mouse.down();
  await page.mouse.move(view.x + view.width - 400, title.y + 60, { steps: 6 });
  await page.mouse.up();
  const left = await boxOf(block);
  await page.keyboard.press("Escape");
  await block.waitFor({ state: "detached" });
  await more(page, "Cylinder");
  const cylinder = await boxOf(page.getByRole("dialog", { name: "Cylinder" }));
  check(near(cylinder.x, left.x) && near(cylinder.y, left.y), `Cylinder should open where Block was left (${left.x}, ${left.y}), it is at ${cylinder.x}, ${cylinder.y}`);
  await shot("next-dialog-where-left");

  // Moved low, then grown: its footer stays inside the window.
  const header = await boxOf(page.getByRole("dialog", { name: "Cylinder" }).getByTestId("dialog-title"));
  const height = page.viewportSize()?.height ?? 900;
  await page.mouse.move(header.x + 60, header.y + 10);
  await page.mouse.down();
  await page.mouse.move(header.x + 60, height - 80, { steps: 6 });
  await page.mouse.up();
  for (const collapsed of await page.getByRole("dialog", { name: "Cylinder" }).locator('[aria-expanded="false"]').all()) await collapsed.click();
  await page.waitForTimeout(300);
  const ok = await boxOf(page.getByRole("dialog", { name: "Cylinder" }).getByRole("button", { name: "OK", exact: true }));
  check(ok.y + ok.height <= height, `OK should stay on screen when the dialog grows: its bottom is at ${ok.y + ok.height} of ${height}`);
  await shot("grown-footer-on-screen");
  await page.keyboard.press("Escape");

  await page.getByRole("dialog", { name: "Cylinder" }).waitFor({ state: "detached" });

  // In French the tooltips of the View tab are French: the standard views, the styles, the menus.
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Language").selectOption("fr");
  await preferences.getByRole("button", { name: "Close" }).last().click();
  await tab(page, "Affichage").catch(() => tab(page, "View"));
  for (const [name, french] of [["Top", /Dessus/], ["Shaded", /Ombré/], ["Orient View", /Orienter la vue/], ["Fit All Views", /Cadrer toutes les vues/]]) {
    const tip = (await page.getByRole("button", { name: /** @type {string} */ (name), exact: true }).first().getAttribute("title")) ?? "";
    check(/** @type {RegExp} */ (french).test(tip), `the tooltip of ${name} should be French, it is "${tip}"`);
  }
  await shot("view-tab-french");
}
