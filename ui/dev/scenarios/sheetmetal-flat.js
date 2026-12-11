// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectVolume, field, more, okAndWait, pick, settled, tab, typePoint, volume } from "./helpers.js";

/**
 * The flat pattern of a bent part: a base Tab 40 x 30, 1 thick, and a Flange with the default values on a top
 * edge; Flat Solid unbends it into a body of its own, each bend a flat strip (R + K x T) x pi / 2 long; Flat
 * Pattern draws its outline, bend centre and tangent lines; Export Flat Pattern writes them to a DXF.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sheetmetalFlat(page, shot) {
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
  await okAndWait(page, "SB Tab (2)");
  await button(page, "Flange").click();
  await pick(page, /^edge:edge\(.*tab:2:end/, 8);
  await dialog.getByText("Bend Relief").waitFor();
  await okAndWait(page, "SB Flange (3)");
  // Per mm of edge: the web loses 2, the bend is a quarter ring pi / 4 x 3, the web of the flange 24.
  const formed = await volume(page);
  const width = [30, 40].find((w) => Math.abs(formed - (1200 + w * (-2 + (Math.PI / 4) * 3 + 24))) < 0.05);
  check(width !== undefined, `the flanged part weighs ${formed}, which no top edge of the plate gives`);

  await button(page, "Flat Solid").click();
  await dialog.getByText("Stationary Face").waitFor();
  await page.waitForTimeout(400);
  await shot("sheetmetal-flat-solid-dialog");
  await okAndWait(page, "Flat Solid (4)");
  // The flat body beside the formed one: its bend a strip (1 + 0.33) x pi / 2 long in place of the quarter ring.
  const flat = formed + (width ?? 0) * ((1.33 * Math.PI) / 2 - (Math.PI / 4) * 3);
  await expectVolume(page, formed + flat, 0.05);
  await shot("sheetmetal-flat-solid");

  await button(page, "Flat Pattern").click();
  await dialog.getByText("Upward Face").waitFor();
  await okAndWait(page, "Flat Pattern (5)");
  await shot("sheetmetal-flat-pattern");

  await button(page, "Export Flat Pattern").click();
  await dialog.getByText("FLAT-PATTERN#1").waitFor();
  await shot("sheetmetal-export-flat-pattern");
  const [download] = await Promise.all([page.waitForEvent("download"), button(page, "OK").click()]);
  check(download.suggestedFilename().endsWith(".dxf"), `the flat pattern was saved as ${download.suggestedFilename()}`);
  await settled(page);
}
