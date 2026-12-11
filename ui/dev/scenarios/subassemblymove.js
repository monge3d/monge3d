// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, frames, more, okAndWait, orient, probe, screenOf, settled } from "./helpers.js";

/**
 * The components of a subassembly moved while it is the work part. The subassembly holds a fixed
 * plate and a brick set down on it; it is placed in a top assembly turned a quarter about Z and lifted
 * to (200, 100, 50), so that +Y of the top is +X of the subassembly. Move Component takes the brick,
 * not the subassembly, by a distance along +Y of the top; Assembly Constraints drags it seen from the
 * top and from the front, and the subassembly's own constraints keep it on the plate; the fixed plate
 * does not move; the subassembly stays where it was; Undo takes back the last drag.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function subassemblymove(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  // A row reads its name then its columns: "plateFixed".
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: new RegExp(`^\\s*${name}(?![a-z0-9])`) });
  const origin = async (/** @type {string} */ name) => ((await row(name).getAttribute("data-origin")) ?? "").split(",").map(Number);
  /** Waits until the component stands where `fine` says, in the assembly that holds it, then gives where it stands. */
  const settledAt = async (/** @type {string} */ name, /** @type {(at: number[]) => boolean} */ fine) => {
    for (const deadline = Date.now() + 10000; Date.now() < deadline && !fine(await origin(name)); ) await page.waitForTimeout(100);
    await settled(page);
    return origin(name);
  };
  const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 1e-6;
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  const drag = async (/** @type {{x: number, y: number}} */ from, /** @type {number} */ dx, /** @type {number} */ dy) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let k = 1; k <= 6; k++) {
      await page.mouse.move(from.x + (dx * k) / 6, from.y + (dy * k) / 6);
      await frames(page);
    }
    await page.mouse.up();
    await frames(page);
  };
  /** Puts the pointer over a point of the displayed assembly, and checks what lies under it. */
  const over = async (/** @type {number[]} */ point, /** @type {RegExp} */ expected) => {
    const at = await screenOf(page, point);
    const read = async () => (await probe(page)) ?? "";
    for (let tries = 0; tries < 20; tries++) {
      await page.mouse.move(at.x + 6, at.y + 6);
      await frames(page);
      await page.mouse.move(at.x, at.y);
      await frames(page);
      if (expected.test(await read())) return at;
      await page.waitForTimeout(100);
    }
    check(expected.test(await read()), `${expected} should be under the pointer at ${point}, it is ${await read()}`);
    return at;
  };
  const PLATE_FACE = /^face:[1-6]$/;
  const BRICK_FACE = /^face:([7-9]|1[0-2])$/;
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  const block = async (/** @type {string} */ name, /** @type {string[]} */ size) => {
    await more(page, "Block");
    await field(page, "Length (XC)", size[0]);
    await field(page, "Width (YC)", size[1]);
    await field(page, "Height (ZC)", size[2]);
    await okAndWait(page, "Block (1)");
    await saveAs(name);
  };
  const addComponent = async (/** @type {string} */ name) => {
    await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
    await button(page, "Add Component").click();
    await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name, exact: true }).first().click();
    await button(page, "OK").click();
    await row(name).waitFor();
    await settled(page);
  };
  const move = page.getByRole("dialog", { name: "Move Component" });
  const constraints = page.getByRole("dialog", { name: "Assembly Constraints" });

  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  await block("plate", ["100", "100", "10"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("brick", ["10", "20", "30"]);

  // The subassembly: the plate fixed, the brick beside it set down on its plane.
  await file(page, "New Assembly");
  await addComponent("plate");
  await addComponent("brick");
  await row("brick").click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("150");
  await button(page, "OK").click();
  await settledAt("brick", (at) => at[0] === 150);
  await button(page, "Assembly Constraints").click();
  await constraints.getByRole("radio", { name: "Fix" }).click();
  await orient(page, "Top");
  await settled(page);
  await over([25, 70, 10], PLATE_FACE);
  await press();
  await constraints.getByText("Component plate").waitFor();
  await button(page, "Apply").click();
  await constraints.getByRole("radio", { name: "Touch Align" }).click();
  await orient(page, "Bottom");
  await settled(page);
  await over([155, 10, 0], BRICK_FACE);
  await press();
  await constraints.getByText("Face of brick").waitFor();
  await orient(page, "Top");
  await settled(page);
  await over([25, 70, 10], PLATE_FACE);
  await press();
  await button(page, "Apply").click();
  await settledAt("brick", (at) => near(at[2], 10));
  await button(page, "OK").click();
  await constraints.waitFor({ state: "detached" });
  await saveAs("sub");

  // The top assembly: the subassembly turned a quarter about Z, then lifted to (200, 100, 50).
  await file(page, "New Assembly");
  await addComponent("sub");
  await row("sub").click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("angle");
  await move.getByLabel("Specify Vector").selectOption("+Z");
  await move.getByLabel("Angle").fill("90");
  await button(page, "Apply").click();
  await expectStatus(page, "sub moved");
  await move.getByLabel("Motion").selectOption("delta");
  await move.getByLabel("XC").fill("200");
  await move.getByLabel("YC").fill("100");
  await move.getByLabel("ZC").fill("50");
  await button(page, "OK").click();
  const placed = await settledAt("sub", (at) => near(at[0], 200) && near(at[1], 100) && near(at[2], 50));
  check(near(placed[0], 200) && near(placed[1], 100) && near(placed[2], 50), `the subassembly should stand at (200, 100, 50), it stands at ${placed}`);
  await tree.getByRole("button", { name: "Expand sub" }).click();
  await row("brick").waitFor();
  await row("sub").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Make Work Part", exact: true }).click();
  await expectStatus(page, /is the work part$/);
  await settled(page);
  const start = await origin("brick");
  check(near(start[0], 150) && near(start[1], 0) && near(start[2], 10), `the brick should stand at (150, 0, 10) in the subassembly, it stands at ${start}`);

  // Move Component takes the brick selected, a component of the work part: +Y of the top is +X of the subassembly.
  await row("brick").click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+Y");
  await move.getByLabel("Distance").fill("30");
  await button(page, "OK").click();
  const moved = await settledAt("brick", (at) => near(at[0], 180));
  check(near(moved[0], 180) && near(moved[1], 0) && near(moved[2], 10), `moved 30 along +Y of the top, the brick should stand at (180, 0, 10) in the subassembly, it stands at ${moved}`);
  const subAt = await origin("sub");
  check(near(subAt[0], 200) && near(subAt[1], 100) && near(subAt[2], 50), `the subassembly should not move, it stands at ${subAt}`);
  await orient(page, "Trimetric");
  await button(page, "Fit").click();
  await settled(page);
  await shot("moved");

  // Dragged inside Assembly Constraints seen from the top: up the screen is +Y of the top, +X of the subassembly, on the plate.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Assembly Constraints").click();
  await constraints.getByRole("radio", { name: "Touch Align" }).click();
  await orient(page, "Top");
  await settled(page);
  // The brick runs from (180, 0, 10) to (190, 20, 40) in the subassembly: (180, 280, 60) to (200, 290, 90) in the top.
  const above = await over([190, 285, 90], BRICK_FACE);
  await drag(above, 0, -60);
  const slid = await settledAt("brick", (at) => at[0] > moved[0] + 1);
  check(slid[0] > moved[0] + 1 && near(slid[1], moved[1]) && near(slid[2], 10), `dragged seen from the top, the brick should go along X of the subassembly at height 10, it went from ${moved} to ${slid}`);
  await shot("dragged-top");

  // Seen from the front, up and right: +X of the top is -Y of the subassembly; the plate holds the height.
  await orient(page, "Front");
  await settled(page);
  const front = await over([195, 280 + (slid[0] - moved[0]), 75], BRICK_FACE);
  await drag(front, 80, -80);
  const across = await settledAt("brick", (at) => at[1] < slid[1] - 1);
  check(across[1] < slid[1] - 1 && near(across[0], slid[0]) && near(across[2], 10), `dragged seen from the front, the brick should go along -Y of the subassembly at height 10, it went from ${slid} to ${across}`);
  await shot("dragged-front");

  // The fixed plate does not move, nor does the subassembly.
  await orient(page, "Top");
  await settled(page);
  const plateAt = await origin("plate");
  await drag(await over([150, 150, 60], PLATE_FACE), 60, 60);
  await expectStatus(page, /plate.* is fixed and does not move/);
  check((await origin("plate")).every((value, i) => value === plateAt[i]), `the fixed plate should not move, it stands at ${await origin("plate")}`);
  const stillAt = await origin("sub");
  check(near(stillAt[0], 200) && near(stillAt[1], 100) && near(stillAt[2], 50), `the subassembly should not move, it stands at ${stillAt}`);
  await button(page, "Cancel").click();
  await constraints.waitFor({ state: "detached" });

  // Undo takes back the drag seen from the front, a step of the subassembly.
  await page.keyboard.press("Control+z");
  const undone = await settledAt("brick", (at) => near(at[1], slid[1]));
  check(near(undone[0], slid[0]) && near(undone[1], slid[1]) && near(undone[2], 10), `Undo should bring the brick back to ${slid}, it stands at ${undone}`);
  await orient(page, "Trimetric");
  await settled(page);
  await shot("undone");
}
