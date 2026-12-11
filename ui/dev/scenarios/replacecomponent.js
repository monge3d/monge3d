// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, frames, hoverUntil, more, okAndWait, orient, settled, unpackAll, typePoint } from "./helpers.js";

/**
 * Replace Component. A disc, fixed, with two pins beside it; the bottom of the first pin touches the
 * top of the disc. From the menu of that pin in the graphics window, Replace Component takes the pin
 * already chosen; with Replace All Occurrences the dialog says both pins will be replaced, and a taller
 * pin, made like the first, replaces them: both keep their places and the Touch still holds. Undo and
 * Redo go back and forth. From the ribbon, with the pin selected in the Assembly Navigator, a square peg
 * whose faces have other names replaces the first only: the Touch is reported lost and marked so. The
 * Command Search finds the command and opens it.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function replacecomponent(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = (/** @type {string} */ name) => tree.locator("li[data-component-id]").filter({ has: page.getByRole("checkbox", { name: `Show ${name}`, exact: true }) });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const touch = () => folder.getByRole("treeitem").filter({ hasText: /^Touch/ });
  const dialog = page.getByRole("dialog", { name: "Replace Component" });
  const origins = async () => (await tree.locator("li[data-component-id]").evaluateAll((each) => each.map((li) => `${li.querySelector("input[type=checkbox]")?.getAttribute("aria-label")?.slice(5)}@${li.getAttribute("data-origin")}`))).sort().join(" ");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  const cylinder = async (/** @type {string} */ name, /** @type {string} */ diameter, /** @type {string} */ height) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", diameter);
    await field(page, "Height", height);
    await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
    await okAndWait(page, "Cylinder (1)");
    await saveAs(name);
  };
  await cylinder("disc", "60", "10");
  for (const [name, height] of [["pin", "30"], ["tallpin", "50"]]) {
    await file(page, "New");
    await parts.getByText("The part is empty").waitFor();
    await cylinder(name, "10", height);
  }
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await more(page, "Block");
  await field(page, "Length (XC)", "10");
  await field(page, "Width (YC)", "10");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await saveAs("peg");

  // The disc, then two pins 50 and 80 aside.
  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["disc", "pin", "pin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 3);
  const moveBy = async (/** @type {number} */ index, /** @type {string} */ distance) => {
    await rows("pin").nth(index).click();
    await button(page, "Move Component").click();
    const move = page.getByRole("dialog", { name: "Move Component" });
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption("+X");
    await move.getByLabel("Distance").fill(distance);
    await button(page, "OK").click();
    await move.waitFor({ state: "detached" });
  };
  await moveBy(0, "50");
  await moveBy(1, "80");
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-component-id]")].some((li) => li.getAttribute("data-origin") === "80,0,0"));

  // Fix on the disc, Touch from the bottom of the first pin onto the top of the disc.
  await button(page, "Assembly Constraints").click();
  const constraints = page.getByRole("dialog", { name: "Assembly Constraints" });
  await constraints.getByRole("radio", { name: "Fix" }).click();
  await orient(page, "Top");
  await settled(page);
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  await hoverUntil(page, /^face:[1-3]$/, 16);
  await press();
  await button(page, "Apply").click();
  await constraints.getByRole("radio", { name: "Touch Align" }).click();
  await orient(page, "Bottom");
  await settled(page);
  await hoverUntil(page, /^face:[4-6]$/, 16);
  await press();
  await constraints.getByText("Face of pin").waitFor();
  await orient(page, "Top");
  await settled(page);
  await hoverUntil(page, /^face:[1-3]$/, 16);
  await press();
  await button(page, "OK").click();
  await constraints.waitFor({ state: "detached" });
  await touch().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-component-id]")].some((li) => li.getAttribute("data-origin") === "50,0,10"));
  const placed = await origins();
  check(placed === "disc@0,0,0 pin@50,0,10 pin@80,0,0", `the pins should stand at 50,0,10 and 80,0,0, they are: ${placed}`);
  await orient(page, "Trimetric");
  await settled(page);
  await shot("before");

  // From the menu of the first pin in the graphics window: the dialog opens with that pin chosen.
  const on = await hoverUntil(page, /^component:pin:face:\d+$/, 12);
  await page.mouse.click(on.x, on.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Replace Component…" }).click();
  await dialog.getByText("Component pin").waitFor();
  await dialog.getByRole("listbox", { name: "Loaded Parts" }).getByRole("option", { name: "tallpin", exact: true }).click();
  await dialog.getByText("Components: 1").waitFor();
  await dialog.getByLabel("Replace All Occurrences in Assembly").check();
  await dialog.getByText("Components: 2").waitFor();
  await settled(page);
  await shot("dialog");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await expectStatus(page, "2 components replaced by tallpin");
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] input[aria-label="Show tallpin"]').length === 2);
  const replaced = await origins();
  check(replaced === "disc@0,0,0 tallpin@50,0,10 tallpin@80,0,0", `the tall pins should stand where the pins stood: ${replaced}`);
  check((await touch().getAttribute("data-status")) === "solved", `the Touch should still hold, it is ${await touch().getAttribute("data-status")}`);
  await settled(page);
  await shot("replaced");

  // Undo gives back the two pins, Redo the two tall pins.
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] input[aria-label="Show pin"]').length === 2);
  check((await origins()) === placed, `Undo should give back the pins where they were: ${await origins()}`);
  await page.keyboard.press("Control+y");
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] input[aria-label="Show tallpin"]').length === 2);
  check((await origins()) === replaced, `Redo should give back the tall pins: ${await origins()}`);

  // From the ribbon, with the first tall pin selected in the navigator: the peg has no face of the names the Touch holds.
  await rows("tallpin").first().click();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "More").first().click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Replace Component" }).click();
  await dialog.getByText("Component tallpin").waitFor();
  await dialog.getByRole("listbox", { name: "Loaded Parts" }).getByRole("option", { name: "peg", exact: true }).click();
  await button(page, "OK").click();
  const alert = page.getByRole("alertdialog", { name: "Alert" });
  await alert.getByText("tallpin replaced by peg. 1 constraint could not be held again").waitFor();
  await settled(page);
  await shot("lost-alert");
  await alert.getByRole("button", { name: "OK" }).click();
  check((await touch().getAttribute("data-status")) === "lost", `the Touch should be marked lost, it is ${await touch().getAttribute("data-status")}`);
  const pegged = await origins();
  check(pegged === "disc@0,0,0 peg@50,0,10 tallpin@80,0,0", `the peg should stand where the tall pin stood: ${pegged}`);
  await settled(page);
  await shot("peg");

  // The Command Search finds it.
  const finder = page.getByRole("combobox", { name: "Command Search" });
  await finder.click();
  await finder.fill("swap component");
  await page.getByRole("listbox", { name: "Commands found" }).getByRole("option", { name: "Replace Component" }).first().click();
  await dialog.waitFor();
  await dialog.getByText("Select Components").waitFor();
  await shot("from-search");
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });
}
