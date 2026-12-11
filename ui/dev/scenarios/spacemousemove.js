// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, orient, settled, viewportBox } from "./helpers.js";

/**
 * SpaceMouse Move: with the toggle on, the cap moves the selected component instead of the view, and
 * the mouse still turns and zooms the view. The toggle is offered only while a device is connected:
 * the bench has none, so one is announced and its reports injected through the page's development hook.
 * One push of the cap is one step of undo; Escape gives the cap back to the view.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function spacemousemove(page, shot) {
  const device = (/** @type {string} */ call, /** @type {unknown[]} */ args = []) => page.evaluate(([name, values]) => /** @type {any} */ (window).__monge3dSpaceMouse[name](...values), /** @type {const} */ ([call, args]));
  /** @returns {Promise<{ orientation: number[], centre: number[], half: number }>} */
  const view = () => device("view");
  const hold = async (/** @type {number[]} */ values, /** @type {number} */ ms) => {
    await device("report", [1, values]);
    await page.waitForTimeout(ms);
    await device("report", [1, [0, 0, 0, 0, 0, 0]]);
  };
  const tree = page.getByRole("tree", { name: "Components" });
  const brick = tree.getByRole("treeitem").filter({ hasText: "brick" });
  const origin = async () => ((await tree.locator("li[data-component-id]").first().getAttribute("data-origin")) ?? "").split(",").map(Number);
  const settledAt = async (/** @type {(at: number[]) => boolean} */ fine) => {
    for (const deadline = Date.now() + 10000; Date.now() < deadline && !fine(await origin()); ) await page.waitForTimeout(100);
    await settled(page);
    return origin();
  };
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.every((value, i) => Math.abs(value - b[i]) < 1e-9);

  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("brick");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;
  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Add Component").click();
  await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name: "brick" }).click();
  await button(page, "OK").click();
  await brick.waitFor();
  await settled(page);

  const toggle = page.getByRole("button", { name: "SpaceMouse Move", exact: true });
  check((await toggle.count()) === 0, "SpaceMouse Move should be absent while no SpaceMouse is connected");
  await device("connect", ["SpaceMouse Compact"]);
  await toggle.waitFor();
  await brick.click();
  await toggle.click();
  check((await toggle.getAttribute("aria-pressed")) === "true", "SpaceMouse Move should show as on once clicked");
  await orient(page, "Top");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await settled(page);
  await shot("before");

  // Pushed right seen from the top, the brick goes along +X; the view stays where it was.
  const start = await origin();
  const still = await view();
  await hold([300, 0, 0, 0, 0, 0], 400);
  const pushed = await settledAt((at) => at[0] > 1);
  check(pushed[0] > start[0] + 1 && Math.abs(pushed[1] - start[1]) < 1e-6 && Math.abs(pushed[2] - start[2]) < 1e-6, `pushing the cap right should move the brick along +X, it went from ${start} to ${pushed}`);
  const after = await view();
  check(same(still.orientation, after.orientation) && same(still.centre, after.centre) && Math.abs(still.half - after.half) < 1e-9, "the cap should leave the view alone while it moves the brick");
  await shot("pushed");

  // The whole push is one step of undo.
  await page.keyboard.press("Control+z");
  const undone = await settledAt((at) => Math.abs(at[0]) < 1e-6);
  check(same(undone, start), `one Undo should take the whole push back, the brick stands at ${undone}`);

  await brick.click();
  await settled(page);
  // A twist spins the brick as it spins the model, about the vertical of the screen, here YC, through
  // the middle of the brick: its origin swings round at the same distance from the middle.
  await hold([0, 0, 0, 0, 300, 0], 400);
  const turned = await settledAt((at) => Math.hypot(at[0], at[2]) > 1);
  const middle = [20, 15, 10];
  const reach = (/** @type {number[]} */ at) => Math.hypot(...at.map((value, i) => value - middle[i]));
  check(Math.abs(turned[1] - start[1]) < 1e-6 && Math.hypot(turned[0] - start[0], turned[2] - start[2]) > 1 && Math.abs(reach(turned) - reach(start)) < 0.01, `twisting the cap should turn the brick about the vertical of the screen through its middle, its origin went from ${start} to ${turned}`);
  check(same(still.orientation, (await view()).orientation), "twisting the cap should not turn the view while it moves the brick");
  await shot("turned");

  // The mouse still zooms the view.
  const box = await viewportBox(page);
  await page.mouse.move(box.cx, box.cy);
  await page.mouse.wheel(0, -300);
  await settled(page);
  check((await view()).half < still.half * 0.95, "the mouse wheel should still zoom the view");
  await shot("mouse-zoomed");

  // Escape gives the cap back to the view.
  await page.keyboard.press("Escape");
  check((await toggle.getAttribute("aria-pressed")) === "false", "Escape should turn SpaceMouse Move off");
  const resting = await origin();
  const before = await view();
  await hold([300, 0, 0, 0, 0, 0], 400);
  await settled(page);
  check(!same(before.centre, (await view()).centre), "with SpaceMouse Move off the cap should pan the view");
  check(same(resting, await origin()), "with SpaceMouse Move off the cap should leave the brick where it is");

  // Move Component offers the same toggle.
  await button(page, "Move Component").click();
  const dialog = page.getByRole("dialog", { name: "Move Component" });
  await dialog.getByLabel("SpaceMouse Move").check();
  check((await toggle.getAttribute("aria-pressed")) === "true", "the toggle of Move Component should be the ribbon's");
  await shot("dialog");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await device("connect", [null]);
  await settled(page);
  check((await toggle.count()) === 0, "SpaceMouse Move should go when the SpaceMouse does");
}
