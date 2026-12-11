// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { button, check, expectStatus, file, frames, hoverUntil, orient, settled, tab, unpackAll } from "./helpers.js";

/**
 * File > Import > STEP of a file that holds an assembly: a base plate, a bolt pair placed twice and a
 * spacer open as an assembly in a tab of its own, each distinct product a part, the subassembly
 * nested in the Assembly Navigator with its two bolts, one part placed four times. A Distance from the
 * plate to a bolt inside a bolt pair is then picked in the view and solved by moving the pair. The
 * assembly is then exported to STEP with its structure and opened again from that file.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function stepassembly(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const content = await readFile(new URL("../fixtures/rig.step", import.meta.url));
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("STEP file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: content });
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await page.getByRole("tablist", { name: "Open parts" }).getByRole("tab", { name: /rig/ }).waitFor();

  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const tree = page.getByRole("tree", { name: "Components" });
  await tree.getByRole("treeitem").filter({ hasText: "base plate" }).waitFor();
  await unpackAll(page);
  check((await tree.getByRole("treeitem").filter({ hasText: "bolt pair" }).count()) === 2, "the bolt pair should be placed twice");
  check((await tree.getByRole("treeitem").filter({ hasText: "spacer" }).count()) === 1, "the spacer should be placed once");
  const viewport = page.locator('[data-testid="viewport"]');
  const bounds = ((await viewport.getAttribute("data-component-bounds")) ?? "").split(",").map(Number);
  check(bounds.length === 6 && Math.abs(bounds[0]) < 0.01 && Math.abs(bounds[3] - 120) < 0.01, `the components should span the plate, 0 to 120 along X, not ${bounds.join(", ")}`);
  check(Math.abs(bounds[5] - 22) < 0.01, `the bolts should rise to 22 above the plate, the top is at ${bounds[5]}`);
  await settled(page);
  await shot("step-assembly");

  // The subassemblies open closed: their bolts leave no row until a pair is opened by its triangle or the Right key.
  const pairs = tree.getByRole("treeitem").filter({ hasText: "bolt pair" });
  check((await tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).count()) === 0, "the bolts of a closed bolt pair should have no row");
  check((await pairs.first().getAttribute("aria-expanded")) === "false", "a bolt pair should open collapsed");
  await tree.getByRole("button", { name: /^Expand bolt pair/ }).first().click();
  check((await tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).count()) === 2, "the opened bolt pair should show its two bolts");
  await pairs.nth(1).click();
  await page.keyboard.press("ArrowRight");
  check((await tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).count()) === 4, "each bolt pair should hold two bolts");
  await shot("step-assembly-expanded");
  await page.keyboard.press("ArrowLeft");
  check((await tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).count()) === 2, "Left should close the selected bolt pair");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  check((await page.locator('[aria-selected="true"]').filter({ hasText: "bolt M6" }).count()) === 1, "Right on an open bolt pair should select its first bolt");
  await page.keyboard.press("ArrowLeft");
  check((await page.locator('[aria-selected="true"]').filter({ hasText: "bolt pair" }).count()) === 1, "Left on a bolt should select its bolt pair");

  // The automatic save brings the imported assembly back after a reload, every part with its shape; the navigator keeps both bolt pairs open.
  await page.reload();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await tree.getByRole("treeitem").filter({ hasText: "spacer" }).waitFor();
  await tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).nth(3).waitFor({ timeout: 10000 }).catch(() => {});
  check((await tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).count()) === 4, "the reloaded assembly should keep both bolt pairs open, with their four bolts");
  await settled(page);
  const reloaded = ((await viewport.getAttribute("data-component-bounds")) ?? "").split(",").map(Number);
  check(reloaded.length === 6 && Math.abs(reloaded[3] - 120) < 0.01 && Math.abs(reloaded[5] - 22) < 0.01, `the reloaded components should be drawn where they were, not ${reloaded.join(", ")}`);
  await shot("step-assembly-reloaded");

  // A Distance from the top of the plate to the top of a bolt inside a bolt pair: the pair, a subassembly, moves as one.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  await dialog.getByRole("radio", { name: "Distance" }).click();
  await orient(page, "Top");
  await settled(page);
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  await hoverUntil(page, /^component:base plate:face:/, 12);
  await press();
  await hoverUntil(page, /^component:bolt pair:face:/, 6);
  await press();
  await dialog.getByRole("textbox", { name: "Distance" }).fill("40");
  await shot("nested-distance-picked");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const distance = folder.getByRole("treeitem").filter({ hasText: /^Distance/ });
  await distance.waitFor();
  check((await distance.getAttribute("data-status")) === "solved", `the Distance to a bolt of a subassembly should be solved, it is ${await distance.getAttribute("data-status")}`);
  // Nothing is fixed, so the plate may move as well as the pair: the check is the height from the plate's underside to the bolt tops.
  const span = (/** @type {number[]} */ box) => box[5] - box[2];
  await page
    .waitForFunction(
      (before) => {
        const box = (document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-bounds") ?? "").split(",").map(Number);
        return box[5] - box[2] > before + 1;
      },
      span(reloaded),
      { timeout: 10000 },
    )
    .catch(() => {});
  const raised = ((await viewport.getAttribute("data-component-bounds")) ?? "").split(",").map(Number);
  check(raised.length === 6 && span(raised) > span(reloaded) + 1, `the bolt pair should stand higher above the plate: the height grew by ${span(raised) - span(reloaded)}`);
  await orient(page, "Isometric");
  await settled(page);
  await shot("nested-distance-solved");

  // The context menu of a bolt inside a bolt pair: what edits the pair is disabled, greyed without a reason; Show Only and Hide act from here.
  const bolt = tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).first();
  const boltPath = (await bolt.getAttribute("data-component-path")) ?? "";
  const menuOfBolt = async () => {
    await bolt.click({ button: "right" });
    return page.getByRole("menu", { name: "Context menu" });
  };
  let menu = await menuOfBolt();
  const move = menu.getByRole("menuitem", { name: "Move…" });
  check(await move.isDisabled(), "Move of a bolt inside a bolt pair should be disabled from the displayed assembly");
  for (const name of ["Show Only", "Hide", "Select Assembly", "Properties", "Make Displayed Part"]) check(await menu.getByRole("menuitem", { name: new RegExp(`^${name}(\\s|$)`) }).isEnabled(), `${name} should be offered on a nested bolt`);
  await shot("nested-component-menu");
  await menu.getByRole("menuitem", { name: "Show Only" }).click();
  await expectStatus(page, /^Only .* shown$/);
  await settled(page);
  const only = ((await viewport.getAttribute("data-component-bounds")) ?? "").split(",").map(Number);
  check(only.length === 6 && only[3] - only[0] < 30, `only one bolt should be drawn, the drawn span along X is ${only[3] - only[0]}`);
  const shownBox = (/** @type {string} */ path) => tree.locator(`[data-component-path="${path}"] input[type=checkbox]`);
  check(await shownBox(boltPath).isChecked(), "the bolt shown alone should stay checked");
  check(!(await tree.getByRole("treeitem").filter({ hasText: "base plate" }).locator("input[type=checkbox]").isChecked()), "the base plate should be hidden");
  await orient(page, "Isometric");
  await settled(page);
  await shot("nested-show-only");

  menu = await menuOfBolt();
  await menu.getByRole("menuitem", { name: /^Hide(\s|$)/ }).click();
  await expectStatus(page, / hidden$/);
  check(!(await shownBox(boltPath).isChecked()), "the hidden bolt should be unchecked");
  // The base plate shown again: the bolt stays hidden, so the plate is drawn alone.
  await settled(page);
  // A click, not check(): the box follows the engine, not the click.
  await tree.getByRole("treeitem").filter({ hasText: "base plate" }).locator("input[type=checkbox]").click();
  await expectStatus(page, /^base plate shown$/);
  await settled(page);
  const plate = ((await viewport.getAttribute("data-component-bounds")) ?? "").split(",").map(Number);
  check(plate.length === 6 && Math.abs(plate[3] - plate[0] - 120) < 0.01 && plate[5] - plate[2] < span(raised) - 10, `the plate alone should be drawn, spanning 120 along X without bolts above it, not ${plate.join(", ")}`);
  await shot("nested-hidden");

  // Show All brings back every component, nested ones included, in one step; Ctrl+B hides a selected nested bolt.
  await page.keyboard.press("Control+Shift+U");
  await expectStatus(page, "Everything is shown");
  await settled(page);
  check(await shownBox(boltPath).isChecked(), "Show All should show the hidden bolt again");
  const all = ((await viewport.getAttribute("data-component-bounds")) ?? "").split(",").map(Number);
  check(all.length === 6 && Math.abs(all[5] - 22) < 0.01, `Show All should draw the bolts above the plate again, the top is at ${all[5]}`);
  await bolt.click();
  await page.keyboard.press("Control+b");
  await expectStatus(page, / hidden$/);
  check(!(await shownBox(boltPath).isChecked()), "Ctrl+B should hide the selected nested bolt");
  await shot("nested-ctrl-b");

  // File > Export > STEP of the assembly: every component, the products named after their parts, a hidden bolt written as well.
  await file(page, "Export");
  const entry = page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "STEP…" });
  check(await entry.isEnabled(), "STEP export should be offered for an assembly with no solid of its own");
  await entry.click();
  const exporting = page.getByRole("dialog", { name: "Export STEP" });
  await exporting.getByText("Every component").waitFor();
  await shot("step-assembly-export");
  const download = page.waitForEvent("download");
  await exporting.getByRole("button", { name: "OK" }).click();
  const written = await readFile(await (await download).path(), "utf8");
  await expectStatus(page, /^Assembly exported as .*\.step$/);
  const usages = (/** @type {string} */ text) => text.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE\(/g)?.length ?? 0;
  check(usages(written) === usages(content.toString()), `the file should hold the ${usages(content.toString())} usages of the file opened, it holds ${usages(written)}`);
  for (const name of ["base plate", "bolt pair", "bolt M6", "spacer"]) check(written.includes(`PRODUCT('${name}'`), `the file should name the product ${name}`);
  check(!written.includes("Open CASCADE STEP translator"), "no product should keep the name the library gives");

  // The file written opens as the same assembly.
  await tab(page, "File");
  await page.getByLabel("Part file").setInputFiles({ name: "rig-again.step", mimeType: "model/step", buffer: Buffer.from(written) });
  await expectStatus(page, "rig-again.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await unpackAll(page);
  check((await tree.getByRole("treeitem").filter({ hasText: "bolt pair" }).count()) === 2, "the assembly read back should place the bolt pair twice");
  await settled(page);
  const again = ((await viewport.getAttribute("data-component-bounds")) ?? "").split(",").map(Number);
  check(again.length === 6 && Math.abs(again[3] - again[0] - (all[3] - all[0])) < 0.01, `the assembly read back should span what it was written with, not ${again.join(", ")}`);
  await shot("step-assembly-read-back");
}
