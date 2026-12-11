// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectVolume, field, frames, more, okAndWait, pick, probe, screenOf, settled, tab, typePoint, volume } from "./helpers.js";

/**
 * A plate 40 x 30 x 1 hemmed along a top edge, then one corner of its outline broken by a blend of radius 5.
 * Per mm of the hemmed edge, the web loses (R + T) x T, the half ring of the bend weighs pi / 2 x ((R + T)^2 - R^2)
 * and the hem 10 x T; the blend takes off (1 - pi / 4) x 25 x T.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheetmetalHem(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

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

  await button(page, "Hem Flange").click();
  await pick(page, /^edge:edge\(.*tab:2:end/, 8);
  await dialog.getByText("Edge to Hem").waitFor();
  await page.waitForTimeout(400);
  await shot("sheetmetal-hem-dialog");
  await okAndWait(page, "SB Hem Flange (3)");
  await shot("sheetmetal-hem");
  const perWidth = -2 + (Math.PI / 2) * 3 + 10;
  const hemmed = await volume(page);
  const width = [30, 40].find((w) => Math.abs(hemmed - (1200 + w * perWidth)) < 0.05);
  check(width !== undefined, `the hemmed part weighs ${hemmed}, which no top edge of the plate gives`);

  await button(page, "Break Corner").click();
  await pickCorner(page, /^edge:edge\(tab:2:side:[^|]+\|tab:2:side:[^|]+\)$/);
  await dialog.getByText("Break Corner Properties").waitFor();
  await page.waitForTimeout(400);
  await shot("sheetmetal-break-corner-dialog");
  await okAndWait(page, "SB Break Corner (4)");
  await expectVolume(page, hemmed - (1 - Math.PI / 4) * 25, 0.05);
  await shot("sheetmetal-break-corner");
}

/**
 * Clicks an edge across the 1 mm thickness at a corner of the 40 x 30 outline: a few pixels long, the
 * search over the whole graphics window steps over it, so it is looked for pixel by pixel around each corner.
 *
 * @param {import("playwright").Page} page
 * @param {RegExp} expected
 */
async function pickCorner(page, expected) {
  for (const [x, y] of [[40, 30], [0, 30], [40, 0], [0, 0]]) {
    for (const z of [0.5, -0.5]) {
      const centre = await screenOf(page, [x, y, z]);
      for (let i = -3; i <= 3; i++) {
        for (let j = -3; j <= 3; j++) {
          await page.mouse.move(centre.x + i, centre.y + j);
          await frames(page);
          if (expected.test((await probe(page)) ?? "")) return clickAt(page, centre.x + i, centre.y + j);
        }
      }
    }
  }
  throw new Error(`no corner edge matching ${expected} under the pointer`);
}
