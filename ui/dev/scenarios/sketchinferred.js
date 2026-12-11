// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, frames, screenOf, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * Relations found in the geometry and sizes inferred while drawing. Relation Finder Settings lists
 * the kinds found and the sizes inferred. A second horizontal line on the first one's line is found
 * collinear with it; the status line
 * adds the freedoms left with the found relations. A line drawn about as long as another takes its
 * length and stores Equal Length; a circle drawn about as large as another takes its radius, found
 * Equal Radius. Two points typed mirrored across the Y axis are found symmetric about it.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchinferred(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };
  const escape = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle();
  };
  const background = async () => {
    await click(300, -200);
    await settle();
  };
  const inferred = (/** @type {string} */ name) => page.getByRole("status", { name: `Inferred: ${name}` });

  // The settings: every kind is found and both sizes are inferred by default.
  await button(page, "Relation Finder Settings").click();
  const settings = page.getByRole("dialog", { name: "Relation Finder Settings" });
  await settings.waitFor();
  for (const name of ["Collinear", "Equal Radius", "Symmetric about the Sketch Axes", "Infer Equal Length", "Infer Equal Radius"]) {
    check(await settings.getByRole("checkbox", { name, exact: true }).isChecked(), `${name} should be on by default`);
  }
  await shot("finder-settings");
  await button(page, "Relation Finder Settings").click();
  await settings.waitFor({ state: "detached" });

  // Two horizontal lines on one line: the second starts aligned with the first by the helper line.
  await page.keyboard.press("l");
  await click(-220, -80);
  await click(-140, -80);
  await escape();
  await page.keyboard.press("l");
  await click(-90, -83);
  await click(-20, -82);
  await escape();
  await click(-55, -80);
  await settle();
  await page.getByRole("button", { name: "Found Collinear relation" }).first().waitFor({ timeout: 4000 });
  const told = await status(page);
  check(/if the found relations are kept/.test(told), `the status line should count the freedoms left with the found relations: ${told}`);
  await shot("found-collinear-arrows");
  await background();

  // A line about as long as the first: Equal Length shows while drawing and is stored.
  await page.keyboard.press("l");
  await click(-200, 20);
  await page.mouse.move(...at(-200, 101), { steps: 4 });
  await settle();
  await inferred("equal length").waitFor({ timeout: 4000 });
  await shot("inferred-equal-length");
  await click(-200, 101);
  await escape();
  check((await page.getByRole("button", { name: "Equal Length constraint" }).count()) >= 1, "the line drawn as long as another should store Equal Length");

  // A circle about as large as another takes its radius, then found Equal Radius.
  await page.keyboard.press("o");
  await click(100, 60);
  await click(130, 60);
  await escape();
  await page.keyboard.press("o");
  await click(200, 60);
  // Within the three hundredths of the size drawn that decision 657 allows.
  await page.mouse.move(...at(230.6, 61), { steps: 4 });
  await settle();
  await inferred("equal radius").waitFor({ timeout: 4000 });
  await shot("inferred-equal-radius");
  await click(230.6, 61);
  await escape();
  await click(230, 60);
  await settle();
  await page.getByRole("button", { name: "Found Equal Radius relation" }).first().waitFor({ timeout: 4000 });
  await shot("found-equal-radius");
  await background();

  // Two points typed mirrored across the Y axis.
  for (const x of ["-20", "20"]) {
    await page.getByRole("button", { name: "Point", exact: true }).click();
    await page.mouse.move(...at(40, -150));
    await frames(page);
    await page.keyboard.type(x);
    await page.keyboard.press("Tab");
    await page.keyboard.type("-35");
    await page.keyboard.press("Enter");
    await escape();
  }
  const left = await screenOf(page, [-20, -35, 0]);
  await clickAt(page, left.x, left.y);
  await settle();
  await page.getByRole("button", { name: "Found Symmetric relation" }).first().waitFor({ timeout: 4000 });
  await shot("found-symmetric");
  await background();
}
