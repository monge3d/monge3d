// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, unpackAll, check, expectStatus, field, file, frames, hoverUntil, more, newFile, okAndWait, orient, settled, typePoint } from "./helpers.js";

/**
 * Cut, Copy and Paste of components. A pin stands beside a disc, its bottom at the height of the disc's top, held
 * there by a Touch. Copied from its menu in the Assembly Navigator and pasted from the menu of the disc, the copy
 * comes where the pin stands with its own Touch, selected; moved aside it stays at that height, and lifted its
 * Touch brings it back down. The first pin is cut with Ctrl+X, its Touch going with it, and Ctrl+V puts it back
 * with a Touch again; one Undo takes the paste away, a second gives the cut pin back. With the disc made the work
 * part, Ctrl+V pastes into the disc and Undo takes it out of the disc again. In a drawing, Ctrl+V does nothing.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function componentclipboard(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = tree.locator("li[data-component-id]");
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const at = (/** @type {string} */ origin) => tree.locator(`li[data-component-id][data-origin="${origin}"]`);
  const folder = page.getByRole("tree", { name: "Constraints" });
  const touches = folder.getByRole("treeitem").filter({ hasText: /^Touch \(pin, disc\)/ });
  const menu = page.getByRole("menu", { name: "Context menu" });
  const expectCounts = async (/** @type {number} */ components, /** @type {number} */ constraints, /** @type {string} */ when) => {
    await page
      .waitForFunction(
        ([c, k]) => document.querySelectorAll("li[data-component-id]").length === c && document.querySelectorAll('[aria-label="Constraints"] [role="treeitem"]').length === k,
        [components, constraints],
        { timeout: 10000 },
      )
      .catch(() => {});
    check((await rows.count()) === components, `${when}: ${components} components should be listed, ${await rows.count()} are`);
    check((await touches.count()) === constraints, `${when}: ${constraints} Touch constraints should be listed, ${await touches.count()} are`);
  };
  const expectAt = async (/** @type {string} */ origin, /** @type {number} */ count, /** @type {string} */ when) => {
    await page.waitForFunction(([o, n]) => document.querySelectorAll(`li[data-component-id][data-origin="${o}"]`).length === n, [origin, count], { timeout: 10000 }).catch(() => {});
    check((await at(origin).count()) === count, `${when}: ${count} pins should stand at ${origin}, ${await at(origin).count()} do`);
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const cylinder = async (/** @type {string} */ name, /** @type {string} */ diameter, /** @type {string} */ height) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", diameter);
    await field(page, "Height", height);
    await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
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

  // The pin put aside, then stood on the disc by a Touch between its bottom and the top of the disc.
  await row("pin").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await expectAt("50,0,0", 1, "moved aside");
  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  await orient(page, "Bottom");
  await settled(page);
  await hoverUntil(page, /^face:[4-6]$/, 16);
  await page.mouse.down();
  await page.mouse.up();
  await dialog.getByText("Face of pin").waitFor();
  await orient(page, "Top");
  await settled(page);
  await hoverUntil(page, /^face:[1-3]$/, 16);
  await page.mouse.down();
  await page.mouse.up();
  await dialog.getByText("Face of disc").waitFor();
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await expectAt("50,0,10", 1, "after the Touch");
  await expectCounts(2, 1, "after the Touch");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");

  // Copy from the menu of the pin; Paste is not offered before.
  await row("disc").click({ button: "right" });
  check(await menu.getByRole("menuitem", { name: /^Paste/ }).isDisabled(), "Paste should be unavailable before anything is copied");
  await page.keyboard.press("Escape");
  const original = await row("pin").getAttribute("data-component-id");
  await row("pin").click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Copy/ }).click();
  await expectStatus(page, "pin copied with 1 constraint: Paste (Ctrl+V) puts a copy where it stands");
  await row("disc").click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Paste/ }).click();
  await expectStatus(page, "pin pasted with 1 constraint, where it stood: Move places it");
  // The two pins are identical siblings, packed into one row by default: unpack to count components.
  await unpackAll(page);
  await expectCounts(3, 2, "after Paste");
  await expectAt("50,0,10", 2, "after Paste");
  const chosen = tree.locator('li[data-component-id][aria-selected="true"]');
  check((await chosen.count()) === 1, `the copy alone should be selected after Paste, ${await chosen.count()} rows are`);
  const copy = await chosen.getAttribute("data-component-id");
  check(copy !== original, `the copy should be selected after Paste, not the pin it was copied from (${original})`);
  await settled(page);
  await shot("pasted");

  // The copy, selected by the paste, moved along -Y: its own Touch keeps it at the height of the disc's top.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("-Y");
  await move.getByLabel("Distance").fill("35");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await expectAt("50,-35,10", 1, "the copy moved");
  await expectAt("50,0,10", 1, "the copy moved");
  check((await tree.locator(`li[data-component-id="${copy}"]`).getAttribute("data-origin")) === "50,-35,10", "the copy, not the first pin, should have moved");
  // Lifted along +Z, the Touch pasted with the copy brings it back down: it holds the copy.
  await tree.locator(`li[data-component-id="${copy}"]`).click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+Z");
  await move.getByLabel("Distance").fill("40");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await settled(page);
  // Nothing is fixed: the disc may come along, but the copy stays on the height of its top.
  const height = async (/** @type {import("playwright").Locator} */ item) => Number(((await item.getAttribute("data-origin")) ?? "").split(",")[2]);
  const lifted = (await height(tree.locator(`li[data-component-id="${copy}"]`))) - (await height(row("disc")));
  check(Math.abs(lifted - 10) < 1e-6, `the Touch of the copy should keep it at the height of the disc's top after a lift, it stands ${lifted} above the disc`);
  await settled(page);
  await shot("copy-lifted");
  // The lift undone, everything stands where it stood.
  await page.keyboard.press("Control+z");
  await expectAt("50,-35,10", 1, "the lift undone");
  await expectAt("50,0,10", 1, "the lift undone");
  await settled(page);
  await shot("copy-moved");

  // The first pin cut with Ctrl+X: its Touch goes with it.
  await at("50,0,10").click();
  await page.keyboard.press("Control+x");
  await expectStatus(page, "pin cut with 1 constraint: Paste (Ctrl+V) puts it back where it stood");
  await expectCounts(2, 1, "after Cut");
  await expectAt("50,0,10", 0, "after Cut");
  await settled(page);
  await shot("cut");

  // Ctrl+V puts it back on the disc with a Touch again.
  await page.keyboard.press("Control+v");
  await expectStatus(page, "pin pasted with 1 constraint, where it stood: Move places it");
  await expectCounts(3, 2, "after pasting the cut pin");
  await expectAt("50,0,10", 1, "after pasting the cut pin");
  await settled(page);
  await shot("cut-pasted");

  // One Undo takes the paste away; a second gives the cut pin back.
  await page.keyboard.press("Control+z");
  await expectCounts(2, 1, "after undoing the paste");
  await expectAt("50,0,10", 0, "after undoing the paste");
  await page.keyboard.press("Control+z");
  await expectCounts(3, 2, "after undoing the cut");
  await expectAt("50,0,10", 1, "after undoing the cut");
  await frames(page);
  await settled(page);
  await shot("undone");

  // The disc made the work part: Ctrl+V pastes the pin into it, where it stood; its Touch to the disc, outside, is left out.
  const listed = () => tree.getByRole("treeitem").count();
  const before = await listed();
  const disc = await row("disc").getAttribute("data-component-id");
  await row("disc").dblclick();
  await expectStatus(page, "disc is the work part");
  await page.keyboard.press("Control+v");
  await expectStatus(page, /^pin pasted into disc, where it stood; 1 constraint to what was not copied left out/);
  const top = tree.locator('li[data-component-id][aria-level="1"]');
  check((await top.count()) === 3 && (await touches.count()) === 2, `the displayed assembly should keep its 3 components and 2 Touch, it lists ${await top.count()} and ${await touches.count()}`);
  const expand = tree.getByRole("button", { name: "Expand disc" });
  if ((await expand.count()) > 0) await expand.click();
  await page.waitForFunction((count) => document.querySelectorAll('[role="tree"][aria-label="Components"] [role="treeitem"]').length > count, before, { timeout: 10000 }).catch(() => {});
  check((await listed()) === before + 1, `the pin should be listed under the disc: ${before} rows before, ${await listed()} after`);
  const nested = tree.locator(`li[data-component-path^="${disc}/"]`);
  check((await nested.count()) === 1 && (await nested.getAttribute("aria-selected")) === "true", "the pin pasted into the disc should be selected");
  check((await nested.getAttribute("data-origin")) === "50,0,10", `the pin pasted into the disc should stand where the cut pin stood, it stands at ${await nested.getAttribute("data-origin")}`);
  await settled(page);
  await shot("work-part-pasted");
  // Undo takes it out of the disc, and nothing else.
  await page.keyboard.press("Control+z");
  await page.waitForFunction((count) => document.querySelectorAll('[role="tree"][aria-label="Components"] [role="treeitem"]').length === count, before, { timeout: 10000 }).catch(() => {});
  check((await listed()) === before, `Undo should take the pin out of the disc: ${before} rows expected, ${await listed()} listed`);
  await expectCounts(3, 2, "after undoing the paste into the work part");
  await expectAt("50,0,10", 1, "after undoing the paste into the work part");
  await settled(page);
  await shot("work-part-undone");

  // In a drawing of the assembly, Ctrl+V adds nothing.
  await newFile(page, "A3 - Size", "Drawing");
  const sheet = page.getByTestId("drawing-sheet");
  await sheet.waitFor();
  await settled(page);
  await page.keyboard.press("Control+v");
  await settled(page);
  const status = (await page.getByLabel("Status", { exact: true }).textContent()) ?? "";
  check(!/pasted/.test(status), `Ctrl+V should paste nothing into a drawing, the status says: ${status}`);
  await shot("drawing");
}
