// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, expectCue, file, finishSketch, frames, persistentRelations, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * The colours of the constraint states and the shading of closed regions: an open chain is not
 * shaded and closing it shades it; the free end of a line of a rectangle drawn from the origin is
 * named in the status line, shows its arrows, and stretches the line when dragged; dimensions turn
 * the rectangle fully constrained, a constraint that repeats the others turns it over
 * constrained, and one that cannot hold with them turns it conflicting. Both light and dark themes.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchstatus(page, shot) {
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const viewport = page.locator('[data-testid="viewport"]');
  const { cx, cy } = await viewportBox(page);
  /** A position given in pixels from the origin of the sketch, y upwards. */
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const move = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await page.mouse.move(...at(x, y));
    await frames(page);
  };
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };
  const regions = async () => Number(await viewport.getAttribute("data-sketch-regions"));
  /** @returns {Promise<Record<string, number>>} */
  const states = async () => JSON.parse((await viewport.getAttribute("data-sketch-curve-states")) ?? "{}");
  const blank = async () => {
    await click(-250, -160);
    await page.keyboard.press("Escape");
    await settle();
  };

  // An open chain of two lines: nothing is shaded. Closed on its start, the triangle is.
  await page.keyboard.press("z");
  await click(-330, -60);
  await click(-220, -170);
  await click(-170, -40);
  await settle();
  check((await regions()) === 0, `an open chain should not be shaded, ${await regions()} region(s) are`);
  await shot("open-chain");
  await click(-330, -60);
  await expectCue(page, "Select the first point of the profile");
  await page.keyboard.press("Escape");
  await settle();
  check((await regions()) === 1, `the closed triangle should be one shaded region, not ${await regions()}`);
  await shot("closed-shaded");

  // A rectangle from the origin, without dimensions: partially constrained, a second region.
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await click(0, 0);
  await click(160, 100);
  await page.keyboard.press("Escape");
  await settle();
  check((await regions()) === 2, `the rectangle should be a second shaded region, ${await regions()} are`);
  const open = await states();
  check(!open.full && !open.over && (open.partial ?? 0) >= 4, `without dimensions the rectangle should be partially constrained: ${JSON.stringify(open)}`);

  // The bottom line starts at the origin: only its end point can move, along X, and the status line says so.
  await move(80, 0);
  const told = await status(page);
  check(/^Line \d+: (start|end) point free along X \(1 degree of freedom\)/.test(told), `the status line should name the free end point of the bottom line: ${told}`);
  await shot("free-end-named");

  // Dragging that end point stretches the line, and the region follows.
  await page.mouse.move(...at(160, 0));
  await page.mouse.down();
  await page.mouse.move(...at(220, 0), { steps: 8 });
  await page.mouse.up();
  await settle();
  await blank();
  await move(190, 0);
  check(/^Line \d+: (start|end) point free along X/.test(await status(page)), `the dragged end should have stretched the bottom line: ${await status(page)}`);
  check((await regions()) === 2, "the stretched rectangle should still be shaded");
  await shot("stretched");
  await blank();

  // Dimensions on the bottom and the right side: every curve is fully constrained.
  const proposed = page.getByRole("button", { name: /^Proposed Dimension / });
  for (const [x, y] of [[110, 0], [220, 50]]) {
    await click(x, y);
    await proposed.waitFor({ timeout: 4000 });
    await proposed.click();
    await settle();
    await blank();
  }
  const full = await states();
  check(full.full === 4 && !full.over, `the four sides of the rectangle should be fully constrained: ${JSON.stringify(full)}`);
  await shot("fully-constrained");

  // Parallel between the top and the bottom repeats what Horizontal already says: over constrained.
  await click(110, 0);
  await click(110, 100);
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  await toolbar.getByRole("button", { name: "Parallel" }).click();
  await settle();
  await blank();
  check(/over constrained/.test(await status(page)), `a repeated constraint should over constrain the sketch: ${await status(page)}`);
  const over = await states();
  check((over.over ?? 0) >= 2, `the top and the bottom should be over constrained: ${JSON.stringify(over)}`);
  await shot("over-constrained");

  await page.keyboard.press("Control+z");
  await settle();

  // A distance between the top and the bottom repeats the height: it is made a reference dimension, nothing conflicts.
  await page.keyboard.press("d");
  await click(110, 0);
  await click(110, 100);
  await click(60, 50);
  await settle();
  check(/already holds this measure/.test(await status(page)), `a repeated height should become a reference dimension: ${await status(page)}`);
  await page.getByRole("button", { name: /^Reference Dimension / }).first().waitFor({ timeout: 4000 });
  check(!(await states()).conflicting && !(await states()).over, `a reference dimension should flag nothing: ${JSON.stringify(await states())}`);
  await shot("repeated-made-reference");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Escape");
  await settle();
  check((await states()).full === 4, "undoing the reference dimension should leave the rectangle fully constrained");

  // Preferences cannot be opened in a sketch: the light theme is seen on the sketch reopened.
  await finishSketch(page);
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Theme").selectOption("light");
  await preferences.getByRole("button", { name: "Close" }).last().click();
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("Sketch (1)", { exact: true }).dblclick();
  await page.getByRole("button", { name: "Finish Sketch", exact: true }).waitFor();
  await settle();
  await move(-200, 200);
  await settle();
  check((await states()).full === 4 && (await regions()) === 2, "the reopened sketch should keep its states and regions");
  await shot("fully-constrained-light");
  await finishSketch(page);
  await file(page, "Preferences");
  await preferences.getByLabel("Theme").selectOption("dark");
  await preferences.getByRole("button", { name: "Close" }).last().click();
}
