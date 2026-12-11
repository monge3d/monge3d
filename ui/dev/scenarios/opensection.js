// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, finishSketch, okAndWait, settled, sketchOn, viewportBox, volume } from "./helpers.js";

/**
 * An open profile extruded: the dialog says it makes a sheet and the graphics window marks where
 * the profile is open; the sheet is named so in the navigator.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function opensection(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await sketchOn(page, /^datum:XY/);
  const box = await viewportBox(page);
  const [a, b, c] = [[box.cx - 120, box.cy + 60], [box.cx + 120, box.cy + 60], [box.cx + 120, box.cy - 80]];
  await page.keyboard.press("z");
  for (const [x, y] of [a, b, c]) await clickAt(page, x, y);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);

  await row("Sketch (1)").click();
  await button(page, "Extrude").click();
  await dialog.getByText(/^Open section \(2 ends\): sheet body/).waitFor();
  await page.waitForTimeout(500);
  await shot("open-section-marked");
  await okAndWait(page, "Extrude (2)");
  check((await volume(page)) === 0, "an open profile did not make a sheet");
  await navigator.getByLabel("Timestamp Order").uncheck();
  await navigator.getByText('Sheet Body "Extrude (2)"', { exact: false }).first().waitFor();
  await navigator.getByLabel("Timestamp Order").check();

  await shot("open-section-sheet");
}
