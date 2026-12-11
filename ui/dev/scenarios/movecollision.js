// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, frames, hoverUntil, more, okAndWait, orient, probe, settled, unpackAll } from "./helpers.js";

/**
 * Move Component, Dynamic: a drag of a handle moves the brick with it, Move Handles Only moves the
 * handles alone, Stop Before Collision holds a drag, a typed motion and a push of the SpaceMouse
 * where the brick touches the other one, and Cancel leaves the brick where it was, adding no step of undo.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function movecollision(page, shot) {
  const device = (/** @type {string} */ call, /** @type {unknown[]} */ args = []) => page.evaluate(([name, values]) => /** @type {any} */ (window).__monge3dSpaceMouse[name](...values), /** @type {const} */ ([call, args]));
  const hold = async (/** @type {number[]} */ values, /** @type {number} */ ms) => {
    await device("report", [1, values]);
    await page.waitForTimeout(ms);
    await device("report", [1, [0, 0, 0, 0, 0, 0]]);
  };
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = tree.locator("li[data-component-id]");
  const origin = async () => ((await rows.first().getAttribute("data-origin")) ?? "").split(",").map(Number);
  const settledAt = async (/** @type {(at: number[]) => boolean} */ fine) => {
    for (const deadline = Date.now() + 15000; Date.now() < deadline && !fine(await origin()); ) await page.waitForTimeout(100);
    await settled(page);
    return origin();
  };
  // The search finds the point of the arrow nearest the middle of the window, its tail or its tip as it lies:
  // where it went is read where the point first found should have gone with a drag of `dx`.
  const arrowAt = async (/** @type {{ x: number, y: number }} */ at, /** @type {number} */ dx) => {
    for (let k = -4; k <= 4; k++) {
      await page.mouse.move(at.x + dx + 3 * k, at.y);
      await frames(page);
      if (/^handle:51$/.test((await probe(page)) ?? "")) return true;
    }
    return false;
  };
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.every((value, i) => Math.abs(value - b[i]) < 1e-6);
  const drag = async (/** @type {{ x: number, y: number }} */ from, /** @type {number} */ dx, /** @type {number} */ dy) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 16 });
    await frames(page);
    await page.mouse.up();
    await frames(page);
  };

  // A brick 40 long, twice in an assembly, the second 45 along X: 5 apart.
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
  for (let k = 0; k < 2; k++) {
    await button(page, "Add Component").click();
    await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name: "brick" }).click();
    await button(page, "OK").click();
    // Two copies of one part pack into a single row.
    if (k === 1) await unpackAll(page);
    await page.waitForFunction((count) => document.querySelectorAll("li[data-component-id]").length === count, k + 1);
  }
  const move = page.getByRole("dialog", { name: "Move Component" });
  await rows.nth(1).click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("delta");
  await move.getByLabel("XC").fill("45");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]")[1]?.getAttribute("data-origin")?.startsWith("45,"));
  await orient(page, "Top");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await settled(page);
  const start = await origin();

  // Dynamic: the brick goes with the X arrow; Cancel puts it back.
  await rows.first().click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("dynamic");
  await frames(page);
  const arrow = await hoverUntil(page, /^handle:51$/, 6);
  await drag(arrow, -60, 0);
  await shot("dynamic-dragged");
  check(await arrowAt(arrow, -60), `the X arrow should have gone with the brick, 60 pixels left of ${arrow.x}`);
  check(same(await origin(), start), "a drag should reach the engine only at Apply or OK");
  await move.getByRole("button", { name: "Cancel" }).click();
  await move.waitFor({ state: "detached" });
  await settled(page);
  check(same(await origin(), start), `Cancel should leave the brick where it was, it is at ${await origin()}`);
  await shot("dynamic-cancelled");

  // Move Handles Only: the handles move, the brick stays.
  await rows.first().click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("dynamic");
  await move.getByLabel("Move Handles Only").check();
  await frames(page);
  const handle = await hoverUntil(page, /^handle:51$/, 6);
  await drag(handle, -60, 0);
  await shot("only-move-handles");
  check(await arrowAt(handle, -60), `Move Handles Only should move the handles, the X arrow 60 pixels left of ${handle.x}`);
  check(await move.getByRole("button", { name: "Apply" }).isDisabled(), "Apply should wait for a motion of the brick, not of its handles");
  check(same(await origin(), start), "Move Handles Only should leave the brick where it is");
  await move.getByLabel("Move Handles Only").uncheck();

  // Stop Before Collision: a drag towards the second brick stops where they touch, at 5.
  await move.getByLabel("Collision Action").selectOption("stop");
  const towards = await hoverUntil(page, /^handle:51$/, 6);
  await drag(towards, 400, 0);
  await page.waitForTimeout(1500);
  await frames(page);
  await shot("stop-before-collision-drag");
  await button(page, "Apply").click();
  const stopped = await settledAt((at) => at[0] > start[0] + 0.5);
  check(stopped[0] > start[0] && stopped[0] <= 5 + 1e-6, `the drag should stop at the second brick, at 5, the brick is at ${stopped}`);

  // A typed motion stops there too.
  await move.getByLabel("Motion").selectOption("delta");
  await move.getByLabel("XC").fill("50");
  await button(page, "Apply").click();
  await expectStatus(page, /stopped before/);
  const typed = await origin();
  check(typed[0] <= 5 + 1e-6 && typed[0] > 4.9, `a typed motion should stop at 5, the brick is at ${typed}`);
  await move.getByLabel("XC").fill("-20");
  await move.getByLabel("Collision Action").selectOption("none");
  await button(page, "Apply").click();
  const away = await settledAt((at) => at[0] < 0);

  // The SpaceMouse pushes the brick into the other: held at the contact, sent at Apply only.
  await device("connect", ["SpaceMouse Compact"]);
  await move.getByLabel("SpaceMouse Move").check();
  await move.getByLabel("Collision Action").selectOption("stop");
  // Within `NOMINAL_RANGE`: a larger value widens the range to the int16 limit, and the push falls in the dead zone.
  await hold([300, 0, 0, 0, 0, 0], 2500);
  await page.waitForTimeout(1500);
  await settled(page);
  await shot("stop-before-collision-spacemouse");
  check(same(await origin(), away), "a push inside Move Component should reach the engine only at Apply");
  await button(page, "Apply").click();
  const pushed = await settledAt((at) => at[0] > away[0] + 0.5);
  check(pushed[0] > away[0] && pushed[0] <= 5 + 1e-6, `the push should stop at the second brick, at 5, the brick is at ${pushed}`);

  // A push cancelled: the brick stays, and one Undo takes back the push applied, not a cancelled one.
  await hold([-300, 0, 0, 0, 0, 0], 800);
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await move.waitFor({ state: "detached" });
  await settled(page);
  check(same(await origin(), pushed), `Cancel should leave the brick where Apply put it, it is at ${await origin()}`);
  await page.keyboard.press("Control+z");
  const undone = await settledAt((at) => Math.abs(at[0] - away[0]) < 1e-6);
  check(same(undone, away), `one Undo should take back the push applied, the brick is at ${undone}`);
  await shot("cancelled-push");
  await device("connect", [null]);
}
