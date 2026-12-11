// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, field, frames, more, okAndWait, openDcs, settled } from "./helpers.js";

/**
 * One axis of the Datum Coordinate System hidden from the Part Navigator, the other axes and the
 * planes kept; an axis and a plane hidden are saved with the part and still hidden after the engine
 * forgot the part and the page was reloaded; Show All (Ctrl+Shift+U) draws them again.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function datumAxisHide(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await settled(page);

  const places = async () => JSON.parse((await viewport.getAttribute("data-datum-places")) ?? "{}");
  await navigator.getByRole("button", { name: "Expand DCS" }).waitFor();
  check((await navigator.getByRole("button", { name: /Datum Axis/ }).count()) === 0, "the components of the DCS should be folded while it is not selected");
  await shot("dcs-folded");
  await navigator.getByText("DCS (0)").click();
  await navigator.getByRole("button", { name: "Hide Datum Axis Y" }).waitFor();
  await shot("dcs-selected");
  await navigator.getByRole("button", { name: "Hide Datum Axis Y" }).click();
  await navigator.getByRole("button", { name: "Show Datum Axis Y" }).waitFor();
  await settled(page);
  let now = await places();
  check(now.absoluteAxes.join("") === "XZ" && now.absolute.length === 3, `Y hidden alone: ${JSON.stringify(now)}`);
  await shot("axis-y-hidden");

  await navigator.getByRole("button", { name: "Hide Datum Plane XZ" }).click();
  await navigator.getByRole("button", { name: "Show Datum Plane XZ" }).waitFor();
  await page.waitForTimeout(2500);
  check((await page.evaluate(() => window.fetch("/engine/restart", { method: "POST" }).then((response) => response.status))) === 204, "the bench could not stop the engine");
  await page.reload();
  await navigator.getByText("Block (1)", { exact: true }).waitFor({ timeout: 60000 });
  await settled(page);
  now = await places();
  check(now.absoluteAxes.join("") === "XZ" && now.absolute.join(",") === "XY,YZ", `Y and XZ should still be hidden after reopening: ${JSON.stringify(now)}`);
  await openDcs(page);
  await navigator.getByRole("button", { name: "Show Datum Axis Y" }).waitFor();
  await shot("reopened");

  await page.keyboard.press("Control+Shift+U");
  await frames(page);
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-datum-places")?.includes('"absoluteAxes":["X","Y","Z"]'));
  await settled(page);
  now = await places();
  check(now.absoluteAxes.join("") === "XYZ" && now.absolute.length === 3, `Show All should draw them again: ${JSON.stringify(now)}`);
  await shot("axes-shown");
}
