// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, hoverUntil, more, okAndWait, orient, settled, tab, unpackAll, typePoint } from "./helpers.js";

/**
 * Make Unique. Two components of one pin, 50 apart. The menu of a pin in the graphics window opens the
 * dialog with that pin chosen, and so does the Command Search; both are cancelled. From the ribbon, with
 * the first pin selected in the Assembly Navigator, the dialog proposes a name for the new part, which is
 * edited; the first pin then shows the copy and the second still shows the original. Undo and Redo go back
 * and forth. A block made in the copy, as work part, changes that pin alone.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function makeunique(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = (/** @type {string} */ name) => tree.locator("li[data-component-id]").filter({ has: page.getByRole("checkbox", { name: `Show ${name}`, exact: true }) });
  const dialog = page.getByRole("dialog", { name: "Make Unique" });
  const viewport = page.locator('[data-testid="viewport"]');
  const names = async () => (await tree.locator("li[data-component-id] input[type=checkbox]").evaluateAll((each) => each.map((box) => box.getAttribute("aria-label")?.slice(5)))).sort().join(",");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "30");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("mupin");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (let added = 0; added < 2; added++) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: "mupin", exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
  await rows("mupin").nth(1).click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-component-id]")].some((li) => li.getAttribute("data-origin") === "50,0,0"));
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("before");

  // From the menu of a pin in the graphics window.
  const on = await hoverUntil(page, /^component:mupin:face:\d+$/, 12);
  await page.mouse.click(on.x, on.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Make Unique…" }).click();
  await dialog.getByText("Component mupin").waitFor();
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });

  // From the Command Search.
  const finder = page.getByRole("combobox", { name: "Command Search" });
  await finder.click();
  await finder.fill("own copy");
  await page.getByRole("listbox", { name: "Commands found" }).getByRole("option", { name: "Make Unique" }).first().click();
  await dialog.waitFor();
  await dialog.getByText("Select Components").waitFor();
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });
  check((await names()) === "mupin,mupin", `nothing should have changed: ${await names()}`);

  // From the ribbon, with the first pin chosen in the navigator; the proposed name is edited.
  await rows("mupin").first().click();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "More").first().click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Make Unique" }).click();
  await dialog.getByText("Component mupin").waitFor();
  const name = dialog.getByLabel("Name of the copy of mupin");
  check((await name.inputValue()) === "mupin 2", `the proposed name should be mupin 2, it is ${await name.inputValue()}`);
  await name.fill("mupin");
  await dialog.getByText("A part called mupin is open already").waitFor();
  await name.fill("long pin");
  await settled(page);
  await shot("dialog");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] input[aria-label="Show long pin"]').length === 1);
  check((await names()) === "long pin,mupin", `one pin should show the copy and the other the original: ${await names()}`);
  await settled(page);
  await shot("made-unique");

  // Undo gives the original back to both, Redo the copy to the first.
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] input[aria-label="Show mupin"]').length === 2);
  await settled(page);
  await page.keyboard.press("Control+y");
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] input[aria-label="Show long pin"]').length === 1);
  check((await names()) === "long pin,mupin", `Redo should give the copy back: ${await names()}`);

  // A block made in the copy leaves the other pin as it was.
  const bounds = async () => (await viewport.getAttribute("data-component-bounds")) ?? "";
  const was = await bounds();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await rows("long pin").dblclick();
  await expectStatus(page, "long pin is the work part");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "20");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "5");
  await okAndWait(page, "Block (2)");
  await page.waitForFunction((before) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-bounds") !== before, was);
  await settled(page);
  await shot("block-in-copy");
  const after = (await bounds()).split(",").map(Number);
  const first = was.split(",").map(Number);
  check(after[3] === first[3], `the second pin should still end where it did, at x ${first[3]}: the assembly now ends at ${after[3]}`);
  check(after[5] === first[5] && after[4] > first[4], `the block should widen the assembly in y, from ${first[4]}, and not rise above the pins: ${after[4]}, ${after[5]}`);
}
