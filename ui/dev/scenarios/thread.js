// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, more, okAndWait, pick, settled, volume } from "./helpers.js";

/**
 * The Thread dialog: a symbolic thread on a boss leaves the part as it is, then edited into a
 * rolled thread chamfered at its free end, the chamfer alone taking material off, then made detailed.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function thread(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await okAndWait(page, "Block (1)");
  await more(page, "Boss");
  await pick(page, /^face:box:1:zmax/);
  await okAndWait(page, "Boss (2)");
  const solid = await volume(page);

  await more(page, "Thread");
  await pick(page, /^face:boss:2:wall/, 8);
  await page.waitForTimeout(400);
  await shot("thread-dialog");
  await okAndWait(page, "Symbolic Thread (3)");
  check(Math.abs((await volume(page)) - solid) < 1e-6 * solid, "a symbolic thread changed the volume");
  await shot("thread-symbolic");

  // M20 x 2.5 on the boss, 20 across: a 45 degree chamfer down to the root at its free end.
  await navigator.getByText("Symbolic Thread (3)").dblclick();
  await dialog.getByLabel("Method", { exact: true }).selectOption("rolled");
  await dialog.getByLabel("Chamfer", { exact: true }).check();
  // The thread starts at the lower end, on the block: the chamfer needs it started at the top.
  await dialog.getByRole("checkbox", { name: "Reverse Direction" }).click();
  await shot("thread-dialog-chamfer");
  await page.waitForTimeout(350);
  const before = await page.getByLabel("Part Navigator").getByTestId("volume").textContent();
  await button(page, "OK").click();
  // The engine's busy mark comes only after a delay: the volume itself says the update is in.
  await page.waitForFunction((was) => document.querySelector('[aria-label="Part Navigator"] [data-testid="volume"]')?.textContent !== was, before, { timeout: 60000 });
  await settled(page);
  const depth = 10 - (20 - 1.226869 * 2.5) / 2;
  const chamfered = await volume(page);
  check(Math.abs(solid - chamfered - Math.PI * depth * depth * (10 - depth / 3)) < 0.5, `the chamfer left ${chamfered} of ${solid}`);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "the thread failed");
  await shot("thread-chamfered");

  // Detailed: the helical groove is cut as well, stopping short of the block.
  await navigator.getByText("Symbolic Thread (3)").dblclick();
  await dialog.getByLabel("Thread Type", { exact: true }).selectOption("detailed");
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await navigator.getByText("Detailed Thread (3)").waitFor({ timeout: 60000 });
  await settled(page);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "the detailed thread failed");
  const detailed = await volume(page);
  check(detailed < chamfered - 50, `the detailed thread left ${detailed} of ${chamfered}`);
  await shot("thread-detailed");
}
