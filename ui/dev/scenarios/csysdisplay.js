// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, frames, hoverUntil, more, okAndWait, probe, settled, tab, typePoint, viewportBox } from "./helpers.js";

/**
 * Coordinate systems keep their size on screen whatever the zoom: the absolute one,
 * a Datum CSYS and the WCS, seen close up and from far away, still designated where they are drawn.
 * Then CSYS Display gives the Datum CSYS another size, axis width and colour, which a reload keeps.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function csysdisplay(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  await button(page, "DCS").first().click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("originXPointYPoint");
  await typePoint(page, "Specify Origin", [80, 0, 0]);
  await typePoint(page, "Specify X-Axis Point", [90, 0, 0]);
  await typePoint(page, "Specify Y Point", [80, 10, 0]);
  await okAndWait(page, "DCS (2)");
  await button(page, "Fit").click();
  await settled(page);
  await shot("fit");

  const { cx, cy } = await viewportBox(page);
  // Close up on the absolute CSYS: the wheel zooms about the pointer, left where the CSYS is found;
  // the CSYS keeps its size on screen while its origin moves away from the pointer, so it is looked for again.
  await hoverUntil(page, /^(datum:(XY|XZ|YZ)|axis:[XYZ])$/, 12);
  await page.mouse.wheel(0, -400);
  await frames(page);
  await hoverUntil(page, /^(datum:(XY|XZ|YZ)|axis:[XYZ])$/, 8).catch(() => null);
  const under = (await probe(page)) ?? "";
  check(/^(datum:(XY|XZ|YZ)|axis:[XYZ])$/.test(under), `the absolute CSYS is designated where it is drawn close up, not ${under}`);
  await shot("zoomed-in");

  await page.mouse.move(cx, cy);
  for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, 400);
  await frames(page);
  await shot("zoomed-out");
  // The planes of the Datum CSYS are designated where they are drawn, at their size on screen.
  await hoverUntil(page, /^datum:feature:2:XY/, 6);
  await shot("zoomed-out-hover");

  await button(page, "Fit").click();
  await settled(page);
  await tab(page, "View");
  await button(page, "CSYS Display").click();
  await navigator.getByText("DCS (2)", { exact: true }).click();
  await dialog.getByText("Select CSYS (1)").first().waitFor();
  await field(page, "Size (pixels)", "150");
  await field(page, "Axis Width (pixels)", "4");
  await dialog.getByLabel("Color").selectOption("red");
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await expectStatus(page, "CSYS display changed");
  await settled(page);
  await shot("custom-display");

  await page.mouse.move(cx, cy);
  for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, 400);
  await frames(page);
  await shot("custom-display-zoomed-out");

  // The settings are saved in the part: the autosave and a reload bring the CSYS back as it was set.
  await page.waitForTimeout(700);
  await page.reload();
  await navigator.getByText("DCS (2)", { exact: true }).waitFor();
  await button(page, "Fit").click();
  await settled(page);
  await shot("reloaded");
}
