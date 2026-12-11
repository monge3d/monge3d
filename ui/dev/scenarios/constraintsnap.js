// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, frames, more, okAndWait, orient, screenOf, settled } from "./helpers.js";

/**
 * Snap points in Assembly Constraints: a base fixed, a cube put aside, then a Touch between a top
 * corner of the cube and a top corner of the base, each taken by its End Point snap, which brings
 * the cube onto the base corner to corner. The Snap Point bar shows for Touch Align and Distance and
 * not for Parallel; Alt suspends the snap.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function constraintsnap(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const bar = page.getByRole("toolbar", { name: "Snap Point" });
  const endGlyph = page.getByRole("status", { name: "Snap: End Point" });
  const expectOrigin = async (/** @type {string} */ name, /** @type {string} */ expected) => {
    await page.waitForFunction((value) => [...document.querySelectorAll("li[data-component-id]")].some((each) => each.getAttribute("data-origin") === value), expected, { timeout: 10000 }).catch(() => {});
    const origin = (await row(name).getAttribute("data-origin")) ?? "";
    check(origin === expected, `${name} should be at ${expected}, it is at ${origin}`);
  };
  const block = async (/** @type {string} */ name, /** @type {string[]} */ size) => {
    await more(page, "Block");
    await field(page, "Length (XC)", size[0]);
    await field(page, "Width (YC)", size[1]);
    await field(page, "Height (ZC)", size[2]);
    await okAndWait(page, "Block (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  /** Moves the pointer about a point of the model until the End Point glyph shows, and clicks there. */
  const clickEnd = async (/** @type {[number, number, number]} */ at) => {
    const centre = await screenOf(page, at);
    for (const [dx, dy] of [[0, 0], [2, 2], [-2, 2], [2, -2], [-2, -2], [4, 0], [0, 4], [-4, 0], [0, -4]]) {
      await page.mouse.move(centre.x + dx, centre.y + dy);
      await frames(page);
      if ((await endGlyph.count()) === 0) continue;
      await page.mouse.down();
      await page.mouse.up();
      await frames(page);
      return;
    }
    throw new Error(`no End Point snap near ${at.join(", ")}`);
  };

  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  await block("base", ["60", "40", "10"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("cube", ["10", "10", "10"]);

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  for (const name of ["base", "cube"]) {
    await button(page, "Add Component").click();
    await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);
  await row("cube").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("100");
  await button(page, "OK").click();
  await expectOrigin("cube", "100,0,0");
  await orient(page, "Trimetric");
  await settled(page);

  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  await dialog.getByRole("radio", { name: "Fix" }).click();
  check((await bar.count()) === 0, "Fix holds whole components: no Snap Point bar");
  const middle = await screenOf(page, [30, 20, 10]);
  await page.mouse.click(middle.x, middle.y);
  await frames(page);
  await button(page, "Apply").click();
  await folder.getByRole("treeitem").filter({ hasText: /^Fix/ }).waitFor();

  await dialog.getByRole("radio", { name: "Parallel" }).click();
  await frames(page);
  check((await bar.count()) === 0, "Parallel holds directions: no Snap Point bar");
  await dialog.getByRole("radio", { name: "Touch Align" }).click();
  await bar.waitFor();

  // Alt suspends the snap: no glyph over the corner.
  const corner = await screenOf(page, [110, 10, 10]);
  await page.keyboard.down("Alt");
  await page.mouse.move(corner.x, corner.y);
  await frames(page);
  check((await endGlyph.count()) === 0, "Alt held: no snap glyph");
  await page.keyboard.up("Alt");

  await clickEnd([110, 10, 10]);
  await dialog.getByText("End Point of cube").waitFor();
  await clickEnd([60, 40, 10]);
  await dialog.getByText("End Point of base").waitFor();
  await shot("corners-picked");
  await button(page, "Apply").click();
  // The cube's corner (10, 10, 10) on the base's corner (60, 40, 10).
  await expectOrigin("cube", "50,30,0");
  await folder.getByRole("treeitem").filter({ hasText: /^Touch/ }).waitFor();
  await expectOrigin("base", "0,0,0");
  await settled(page);
  await shot("corner-to-corner");
  await button(page, "Cancel").click();
}
