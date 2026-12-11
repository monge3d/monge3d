// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, finishSketch, frames, screenOf, settled, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * Dragging the ends of curves, free or joined to another curve, and the dimension Monge3D proposes for
 * the selected curves: shown as a preview, gone with a click elsewhere, made real by a click,
 * rounded to the power of ten nearest to a hundredth of its value when the sketch can take it,
 * the curves keeping the relations found on them.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchdrag(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const drag = async (/** @type {[number, number]} */ from, /** @type {[number, number]} */ to) => {
    await page.mouse.move(...at(...from));
    await page.mouse.down();
    await page.mouse.move(...at(...to), { steps: 8 });
    await page.mouse.up();
    await frames(page);
    await page.waitForTimeout(300);
    await shot(`dragged-to-${to.join("-")}`);
    // Clicks add to the selection in a sketch: start the next one afresh.
    await clickAt(page, cx + 250, cy - 150);
  };
  const proposed = page.getByRole("button", { name: /^Proposed Dimension / });
  /** The value proposed for the curve clicked at a position. */
  const proposal = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await click(x, y);
    await proposed.waitFor({ timeout: 4000 });
    return Number(Number(await proposed.getAttribute("data-measured")).toFixed(6));
  };
  const needs = async () => {
    await frames(page);
    await page.waitForTimeout(250);
    return /Sketch needs (\d+) constraint/.exec(await status(page))?.[1];
  };

  // A Profile of two joined lines, then a free line drawn with Alt held.
  await page.keyboard.press("z");
  await click(-220, -100);
  await click(-40, -100);
  await click(-40, 20);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await page.keyboard.down("Alt");
  await click(60, -120);
  await click(200, -60);
  await page.keyboard.up("Alt");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const before = await needs();

  // A click on a curve proposes its dimension; a click elsewhere takes it away.
  const free = await proposal(130, -90);
  await shot("proposed-dimension");
  await click(250, 150);
  check((await proposed.count()) === 0, "a click elsewhere did not take the proposed dimension away");

  // The free end of the line follows the pointer.
  await drag([200, -60], [240, 20]);
  check((await needs()) === before, "dragging an end changed the constraints");
  const longer = await proposal(150, -50);
  check(longer > free * 1.2, `the dragged end did not move the line: ${free} then ${longer}`);
  await click(250, 150);

  // The corner of the Profile, under its coincident symbol, moves too; Horizontal keeps the first line flat.
  const first = await proposal(-130, -100);
  await click(250, 150);
  await drag([-40, -100], [-10, -150]);
  check((await needs()) === before, "dragging a joined end changed the constraints");
  const stretched = await proposal(-115, -150);
  check(stretched > first, `the dragged corner did not move: ${first} then ${stretched}`);
  await click(250, 150);

  // An end of an arc.
  await page.keyboard.press("z");
  await click(-220, 120);
  await click(-120, 120);
  await page.mouse.move(...at(-120, 120));
  await page.mouse.down();
  await page.mouse.move(...at(-80, 120), { steps: 4 });
  await page.mouse.up();
  await expectCue(page, "Move out of the symbol");
  await page.mouse.move(...at(-80, 160));
  await frames(page);
  await click(-120, 200);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shot("arc-drawn");
  await drag([-120, 200], [-150, 230]);

  // A click on the proposed dimension makes it real, rounded to its own scale.
  const open = await needs();
  await proposal(150, -50);
  await proposed.click();
  const made = page.getByRole("button", { name: /^Dimension \d+$/ });
  await made.waitFor({ timeout: 4000 });
  check((await proposed.count()) === 0, "the proposed dimension stayed after being accepted");
  check((await needs()) === String(Number(open) - 1), "the accepted dimension did not remove a degree of freedom");
  await shot("proposed-dimension-accepted");

  /** Curves through points typed in Coordinate Mode, which makes no dimension. */
  const typed = async (/** @type {string} */ key, /** @type {[number, number][]} */ points) => {
    await page.keyboard.press(key);
    await page.getByRole("button", { name: "Coordinate Mode", exact: true }).click();
    await page.mouse.move(cx + 250, cy - 150);
    await frames(page);
    for (const [x, y] of points) {
      await page.keyboard.type(String(x));
      await page.keyboard.press("Tab");
      await page.keyboard.type(String(y));
      await page.keyboard.press("Enter");
      await frames(page);
    }
    await page.getByRole("button", { name: "Parameter Mode", exact: true }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await button(page, "Fit").click();
    await settled(page);
  };
  /** The value proposed for the curve through a point of the sketch, cleared of what was selected before. */
  const proposalOn = async (/** @type {[number, number]} */ point) => {
    await clickAt(page, cx + 250, cy - 150);
    const { x, y } = await screenOf(page, [point[0], point[1], 0]);
    await clickAt(page, x, y);
    await proposed.waitFor({ timeout: 4000 });
    return Number(Number(await proposed.getAttribute("data-measured")).toFixed(6));
  };
  const accepted = async (/** @type {string} */ value) => {
    await proposed.click();
    await page.getByRole("button", { name: `Dimension ${value}`, exact: true }).waitFor({ timeout: 4000 });
    await frames(page);
    await page.waitForTimeout(300);
  };
  const clear = async () => {
    await clickAt(page, cx + 250, cy - 150);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Delete");
    await frames(page);
  };

  // The step of the rounding follows the size: 5.25 becomes 5.3, 1007.55 becomes 1010.
  await clear();
  await typed("l", [[20, 20], [25.25, 20]]);
  const small = await proposalOn([22, 20]);
  check(small === 5.25, `the short line should propose 5.25, it proposes ${small}`);
  await accepted("5.3");
  await shot("accepted-5.25-as-5.3");
  await clear();
  await typed("l", [[-500, 100], [507.55, 100]]);
  const large = await proposalOn([0, 100]);
  check(large === 1007.55, `the long line should propose 1007.55, it proposes ${large}`);
  await accepted("1010");
  await shot("accepted-1007.55-as-1010");

  // A rectangle drawn as a Profile, its right angles only found: its side rounded from 49.6 to 50, the others follow.
  await clear();
  await typed("z", [[10, 10], [59.6, 10], [59.6, 40], [10, 40], [10, 10]]);
  const side = await proposalOn([30, 10]);
  check(side === 49.6, `the bottom side should propose 49.6, it proposes ${side}`);
  await shot("rectangle-before-rounding");
  await accepted("50");
  await shot("rectangle-side-rounded-right-angles-kept");
  const top = await proposalOn([30, 40]);
  check(Math.abs(top - 50) < 1e-6, `the top side should follow the bottom one to 50, it measures ${top}`);
  const right = await proposalOn([60, 25]);
  check(Math.abs(right - 30) < 1e-6, `the right side should keep its 30, it measures ${right}`);
  await clickAt(page, cx + 250, cy - 150);
  await finishSketch(page);
}
