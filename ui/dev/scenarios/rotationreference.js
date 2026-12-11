// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, expectStatus, field, file, frames, hoverUntil, more, okAndWait, probe, settled, viewportBox } from "./helpers.js";

/**
 * Set Rotation Reference (Ctrl+F2) picks a snap point on an edge of a block as a lasting rotation centre: a
 * marker shows it, a middle-button drag over the background and the 3D mouse both turn about it,
 * and it stays put on screen; the background menu clears it. Without it, a long run of 3D mouse
 * turns and pans keeps its rotation centre inside the block.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function rotationreference(page, shot) {
  const viewport = page.locator('[data-testid="viewport"]');
  const marker = viewport.getByTestId("rotation-reference");
  const reference = async () => {
    const raw = await viewport.getAttribute("data-rotation-reference");
    return raw ? JSON.parse(raw) : null;
  };
  /** @returns {Promise<number[] | null>} */
  const spacePivot = async () => JSON.parse((await viewport.getAttribute("data-space-pivot")) ?? "null");
  /** @returns {Promise<{ orientation: number[], centre: number[], half: number }>} */
  const view = () => page.evaluate(() => /** @type {any} */ (window).__monge3dSpaceMouse.view());
  const send = (/** @type {number[]} */ values) => page.evaluate((data) => /** @type {any} */ (window).__monge3dSpaceMouse.report(1, data), values);
  const angle = (/** @type {number[]} */ a, /** @type {number[]} */ b) => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((sum, value, i) => sum + value * b[i], 0))));
  const menuItem = (/** @type {string} */ name) => page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name, exact: true });

  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "120");
  await field(page, "Width (YC)", "80");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await page.keyboard.press("Control+f");
  await settled(page);
  const box = await viewportBox(page);

  // Ctrl+F2 waits for a point; an edge of the block offers its snap points.
  await page.keyboard.press("Control+F2");
  await expectStatus(page, "Select the rotation reference");
  const corner = await hoverUntil(page, /^edge:/);
  await clickAt(page, corner.x, corner.y);
  const set = await reference();
  check(set !== null, "picking an edge should set the rotation reference");
  const bounds = set.at.filter((/** @type {number} */ value, /** @type {number} */ k) => [0, [120, 80, 20][k]].some((bound) => Math.abs(value - bound) < 1e-6));
  check(bounds.length >= 2, `the rotation reference should lie on an edge of the block, it is at ${set.at}`);
  await marker.waitFor({ state: "visible" });
  await expectStatus(page, "Rotation reference at");
  await shot("reference-set");

  // A quick middle drag over the background turns about the reference, which keeps its place on screen.
  const empty = { x: box.x + 40, y: box.y + box.height - 40 };
  await page.mouse.move(empty.x, empty.y);
  await frames(page);
  check(!(await probe(page))?.startsWith("face:"), "the drag should start over the background");
  const before = await view();
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(empty.x + 150, empty.y - 60, { steps: 8 });
  await page.mouse.up({ button: "middle" });
  await frames(page);
  const dragged = await reference();
  check(angle(before.orientation, (await view()).orientation) > 0.3, "the middle drag should turn the view");
  check(Math.hypot(dragged.screen[0] - set.screen[0], dragged.screen[1] - set.screen[1]) < 1.5, `the reference should stay where it was on screen through the drag, it moved from ${set.screen} to ${dragged.screen}`);
  await shot("turned-about-the-reference");

  // The 3D mouse turns about it too.
  const beforeDevice = await view();
  await send([0, 0, 0, 120, 0, 280]);
  await page.waitForTimeout(500);
  await send([0, 0, 0, 0, 0, 0]);
  await page.waitForTimeout(300);
  const spun = await reference();
  check(angle(beforeDevice.orientation, (await view()).orientation) > 0.2, "the 3D mouse should have turned the view");
  check(Math.hypot(spun.screen[0] - set.screen[0], spun.screen[1] - set.screen[1]) < 1.5, `the 3D mouse should turn about the reference, which moved on screen from ${set.screen} to ${spun.screen}`);
  await shot("spun-about-the-reference");

  // The background menu lists both commands; Clear removes the reference and its marker.
  await clickAt(page, empty.x, empty.y, { button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /^Set Rotation Reference/ }).waitFor();
  await shot("view-menu");
  await menuItem("Clear Rotation Reference").click();
  await frames(page);
  check((await reference()) === null, "Clear Rotation Reference should remove the reference");
  check(!(await marker.isVisible()), "the marker should go with the reference");

  // Without a reference, a long run of turns with pans between them keeps the 3D mouse's centre inside the block.
  const centre = [60, 40, 10];
  const radius = Math.hypot(60, 40, 10);
  for (let k = 0; k < 6; k++) {
    await send([180, 0, -120, 0, 0, 0]);
    await page.waitForTimeout(250);
    await send([0, 0, 0, k % 2 ? 260 : -200, 40, k % 2 ? -150 : 220]);
    await page.waitForTimeout(150);
    const early = await spacePivot();
    await page.waitForTimeout(250);
    const late = await spacePivot();
    await send([0, 0, 0, 0, 0, 0]);
    await page.waitForTimeout(500);
    check(early !== null && late !== null && early.every((value, i) => Math.abs(value - late[i]) < 1e-9), `the rotation centre should hold through one motion, it went from ${early} to ${late}`);
    const away = Math.hypot(...late.map((value, i) => value - centre[i]));
    check(away <= radius + 1e-6, `the rotation centre should stay within the block's sphere, it is ${away.toFixed(1)} from its centre`);
  }
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("after-long-motion");

  // The reference belongs to the part: another part, and the first one again, show none.
  await page.keyboard.press("Control+F2");
  await expectStatus(page, "Select the rotation reference");
  const again = await hoverUntil(page, /^edge:/);
  await clickAt(page, again.x, again.y);
  check((await reference()) !== null, "a reference should be set again before switching part");
  await page.keyboard.press("Control+F2");
  await expectStatus(page, "Select the rotation reference");
  await file(page, "New");
  await settled(page);
  check((await reference()) === null, "the new part should show no rotation reference");
  await page.keyboard.press("Control+Tab");
  await settled(page);
  await page.getByLabel("Part Navigator").getByText("Block (1)", { exact: true }).waitFor();
  check((await reference()) === null, "the first part should have lost its rotation reference");
  check(!(await marker.isVisible()), "the marker should be gone after switching part");
  await page.keyboard.press("Control+F2");
  await expectStatus(page, "Select the rotation reference");
  await page.keyboard.press("Escape");
}
