// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, more, okAndWait, probe, screenOf, settled, tab, typePoint, volume } from "./helpers.js";

/**
 * A plate 40 x 30 x 1 with a flange on each top edge at its corner (40, 0), whose second edge the first
 * wall leaves in sight, their corner closed with the default circular relief, then laid flat.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheetmetalCorner(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  /** Clicks what matches `what` close to where `at` is drawn. */
  const pickNear = async (/** @type {number[]} */ at, /** @type {RegExp} */ what) => {
    const centre = await screenOf(page, at);
    for (let ring = 0; ring <= 8; ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          await page.mouse.move(centre.x + i * 3, centre.y + j * 3);
          await frames(page);
          if (what.test((await probe(page)) ?? "")) {
            await clickAt(page, centre.x + i * 3, centre.y + j * 3);
            return;
          }
        }
      }
    }
    throw new Error(`nothing matching ${what} near ${at.join(", ")}`);
  };

  await tab(page, "Curve");
  await more(page, "Rectangle");
  await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
  await typePoint(page, "Specify Origin", [0, 0, 0]);
  await field(page, "Width", "40");
  await field(page, "Height", "30");
  await okAndWait(page, "Rectangle (1)");

  await tab(page, "Application");
  await button(page, "Sheet Metal").click();
  await page.getByRole("tab", { name: "Sheet Metal", exact: true, selected: true }).waitFor();
  await row("Rectangle (1)").click();
  await button(page, "Tab").click();
  await dialog.getByText("1 mm (Sheet Metal Preferences)").waitFor();
  await okAndWait(page, "SB Tab (2)");

  await button(page, "Flange").click();
  await pickNear([20, 0, 1], /^edge:edge\(.*tab:2:end/);
  await dialog.getByText("Bend Relief").waitFor();
  await okAndWait(page, "SB Flange (3)");
  await button(page, "Flange").click();
  await pickNear([40, 15, 1], /^edge:edge\(.*tab:2:end/);
  await dialog.getByText("Bend Relief").waitFor();
  await okAndWait(page, "SB Flange (4)");
  const flanged = await volume(page);
  await shot("sheetmetal-corner-open");

  await button(page, "Closed Corner").click();
  await dialog.getByText("Bends to Close").waitFor();
  // The curved faces of a bend are the sweeps of its section's sides 1 and 3; sides 2 and 4 are its flat ends.
  await pickNear([20, 0, 1], /^face:flange:3:bend:side:[13](?![0-9])/);
  await pickNear([40, 15, 1], /^face:flange:4:bend:side:[13](?![0-9])/);
  await dialog.getByText("Relief Properties").waitFor();
  await page.waitForTimeout(400);
  await shot("sheetmetal-corner-dialog");
  await okAndWait(page, "SB Closed Corner (5)");
  await shot("sheetmetal-corner");
  const closed = await volume(page);
  check(Math.abs(closed - flanged) > 0.01, `the closed corner weighs ${closed}, as the open one did`);

  await button(page, "Flat Solid").click();
  await dialog.getByText("Stationary Face").waitFor();
  await okAndWait(page, "Flat Solid (6)");
  await shot("sheetmetal-corner-flat");
}
