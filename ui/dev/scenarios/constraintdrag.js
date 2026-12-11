// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, frames, more, okAndWait, orient, probe, screenOf, settled } from "./helpers.js";

/**
 * A component dragged while Assembly Constraints is open: a brick standing on a fixed plate is pressed
 * and dragged in the graphics window, and moves only along the plate, its height kept, whichever view
 * it is dragged in; the fixed plate does not move. The dialog stays open with the object picked
 * before the drags, and the next constraint is made from it. A plain click still picks objects.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function constraintdrag(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const origin = async (/** @type {string} */ name) => ((await row(name).getAttribute("data-origin")) ?? "").split(",").map(Number);
  /** Waits until the component stands where `fine` says, then gives where it stands. */
  const settledAt = async (/** @type {string} */ name, /** @type {(at: number[]) => boolean} */ fine) => {
    for (const deadline = Date.now() + 10000; Date.now() < deadline && !fine(await origin(name)); ) await page.waitForTimeout(100);
    await settled(page);
    return origin(name);
  };
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  /** Presses at `from`, moves by `dx`, `dy` in a few steps, releases. */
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
  /** Puts the pointer over a point of the model, and checks what lies under it. */
  const over = async (/** @type {number[]} */ point, /** @type {RegExp} */ expected) => {
    const at = await screenOf(page, point);
    // The pointer comes in from aside, a few times while the picture of a view just turned is drawn.
    for (let tries = 0; tries < 20; tries++) {
      await page.mouse.move(at.x + 6, at.y + 6);
      await frames(page);
      await page.mouse.move(at.x, at.y);
      await frames(page);
      if (expected.test((await probe(page)) ?? "")) return at;
      await page.waitForTimeout(100);
    }
    check(expected.test((await probe(page)) ?? ""), `${expected} should be under the pointer at ${point}, it is ${await probe(page)}`);
    return at;
  };
  const PLATE_FACE = /^face:[1-6]$/;
  const BRICK_FACE = /^face:([7-9]|1[0-2])$/;

  await parts.getByText("The part is empty").waitFor();
  await settled(page);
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
  await block("plate", ["100", "100", "10"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("brick", ["10", "20", "30"]);

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["plate", "brick"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);
  await row("brick").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("150");
  await button(page, "OK").click();
  await settledAt("brick", (at) => at[0] === 150);

  // The plate fixed, the brick set down on it: it may still slide along the plate and turn about Z.
  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  await dialog.getByRole("radio", { name: "Fix" }).click();
  await orient(page, "Top");
  await settled(page);
  await over([25, 70, 10], PLATE_FACE);
  await press();
  await dialog.getByText("Component plate").waitFor();
  await button(page, "Apply").click();
  await dialog.getByRole("radio", { name: "Touch Align" }).click();
  await orient(page, "Bottom");
  await settled(page);
  await over([155, 10, 0], BRICK_FACE);
  await press();
  await dialog.getByText("Face of brick").waitFor();
  await orient(page, "Top");
  await settled(page);
  await over([25, 70, 10], PLATE_FACE);
  await press();
  await button(page, "Apply").click();
  const down = await settledAt("brick", (at) => Math.abs(at[2] - 10) < 1e-6);
  check(Math.abs(down[0] - 150) < 1e-6 && Math.abs(down[2] - 10) < 1e-6, `the Touch should set the brick on the plate at x 150, it stands at ${down}`);

  // A plain click on the side of the brick picks it as the first object of the next Touch Align.
  await orient(page, "Left");
  await settled(page);
  await over([150, down[1] + 10, 25], BRICK_FACE);
  await press();
  await dialog.getByText("Face of brick").waitFor();
  await shot("picked");

  // Dragged up and right seen from the front, the brick slides along X only: the plate holds its height.
  await orient(page, "Front");
  await settled(page);
  const front = await over([down[0] + 5, down[1], 25], BRICK_FACE);
  await drag(front, 80, -80);
  const slid = await settledAt("brick", (at) => at[0] > 151);
  check(slid[0] > 151 && Math.abs(slid[1] - down[1]) < 1e-6 && Math.abs(slid[2] - 10) < 1e-6, `dragged seen from the front, the brick should go along X at height 10, it went from ${down} to ${slid}`);
  check((await dialog.getByText("Face of brick").count()) === 1, "the object picked before the drag should still be in the dialog");
  await shot("dragged-front");

  // Seen from the top it slides along Y too, still at height 10.
  await orient(page, "Top");
  await settled(page);
  const above = await over([slid[0] + 5, slid[1] + 10, 40], BRICK_FACE);
  await drag(above, 0, -60);
  const across = await settledAt("brick", (at) => at[1] > slid[1] + 1);
  check(across[1] > slid[1] + 1 && Math.abs(across[2] - 10) < 1e-6, `dragged seen from the top, the brick should go along Y at height 10, it went from ${slid} to ${across}`);

  // The fixed plate does not move.
  const plateAt = await origin("plate");
  await drag(await over([25, 70, 10], PLATE_FACE), 60, 60);
  await expectStatus(page, "plate is fixed and does not move");
  check((await origin("plate")).every((value, i) => value === plateAt[i]), `the fixed plate should not move, it stands at ${await origin("plate")}`);
  await shot("dragged-top");

  // The constraint made from the object picked before the drags: the side of the brick onto the side of the plate.
  await orient(page, "Right");
  await settled(page);
  await over([100, 85, 5], PLATE_FACE);
  await press();
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  const touched = await settledAt("brick", (at) => Math.abs(at[0] - 100) < 1e-6);
  check(Math.abs(touched[0] - 100) < 1e-6 && Math.abs(touched[1] - across[1]) < 1e-6 && Math.abs(touched[2] - 10) < 1e-6, `the side Touch should bring the brick against the plate at x 100, it stands at ${touched}`);
  await orient(page, "Trimetric");
  await settled(page);
  await shot("constrained");
}
