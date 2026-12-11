// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, frames, persistentRelations, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * Sketch Fillet beyond two lines: a line and an arc, two arcs, the alternate fillet toggled by
 * Page Down, and a fillet tangent to three lines that deletes the middle one.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchfillet(page, shot) {
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, cx + x, cy - y);
  const move = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await page.mouse.move(cx + x, cy - y);
    await frames(page);
  };
  const method = (/** @type {string} */ name) => page.getByRole("button", { name, exact: true }).click();
  const line = async (/** @type {[number, number]} */ from, /** @type {[number, number]} */ to) => {
    await click(...from);
    await click(...to);
  };
  const arc = async (/** @type {[number, number]} */ start, /** @type {[number, number]} */ end, /** @type {[number, number]} */ through) => {
    await expectCue(page, "Select the start point of the arc");
    await click(...start);
    await click(...end);
    await click(...through);
  };
  const ready = "Select two curves, or the corner where they meet, to fillet";
  /** The fillet was made: the command waits for new curves, and the status line refuses nothing. */
  const filleted = async (/** @type {string} */ what) => {
    await expectCue(page, ready);
    await page.waitForTimeout(300);
    const text = await status(page);
    check(!/No arc|No fillet|Select |cannot|too large/.test(text), `${what}: the status line says "${text}"`);
  };

  // A line, and an arc by 3 points above its right end, that do not meet.
  await button(page, "Line").click();
  await line([-300, -100], [-100, -100]);
  await page.keyboard.press("a");
  await method("Arc by 3 Points");
  await arc([-150, -30], [-100, -80], [-135, -65]);

  // Two arcs side by side, bulging towards each other.
  await arc([150, -100], [100, -50], [135, -65]);
  await arc([220, -50], [170, -100], [185, -65]);

  // Two lines that would meet at a corner.
  await button(page, "Line").click();
  await line([-300, 150], [-160, 150]);
  await line([-150, 160], [-150, 280]);

  // Three lines in a U, the bottom running past both sides.
  await line([100, 140], [100, 265]);
  await line([200, 140], [200, 265]);
  await line([75, 165], [225, 165]);
  await shot("curves-to-fillet");

  // Line and arc: the fillet passes through the cursor.
  await page.keyboard.press("f");
  await expectCue(page, ready);
  await click(-250, -100);
  await click(-140, -60);
  await expectCue(page, "Move the cursor to set the radius");
  await move(-150, -80);
  await shot("line-arc-preview");
  await click(-150, -80);
  await filleted("Line and arc");
  await shot("line-arc-filleted");

  // Two arcs: the fillet between them, from outside both.
  await click(130, -60);
  await click(190, -60);
  await move(160, -75);
  await shot("arc-arc-preview");
  await click(160, -75);
  await filleted("Two arcs");
  await shot("arc-arc-filleted");

  // Two lines, then Page Down: the complementary arc of the same circle.
  const alternate = page.getByLabel("Create Alternate Fillet");
  await click(-250, 150);
  await click(-150, 250);
  await move(-170, 170);
  await shot("corner-preview");
  await page.keyboard.press("PageDown");
  await frames(page);
  check(await alternate.isChecked(), "Page Down should check Create Alternate Fillet");
  await move(-171, 171);
  await shot("corner-alternate-preview");
  await click(-171, 171);
  await filleted("Alternate fillet");
  await shot("corner-alternate-filleted");
  await page.keyboard.press("PageDown");
  await frames(page);
  check(!(await alternate.isChecked()), "Page Down again should clear Create Alternate Fillet");

  // Delete Third Curve: tangent to both sides and to the bottom, which goes.
  await page.getByLabel("Delete Third Curve").check();
  await click(100, 240);
  await click(200, 240);
  await expectCue(page, "Select the third curve: the fillet is tangent to it, and it is deleted");
  await move(150, 165);
  await shot("three-curves-preview");
  await click(150, 165);
  await filleted("Three curves");
  await shot("three-curves-filleted");
  await page.getByLabel("Delete Third Curve").uncheck();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
}
