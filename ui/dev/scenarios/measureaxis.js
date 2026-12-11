// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, more, okAndWait, probe, screenOf, settled, status, tab, typePoint } from "./helpers.js";

/**
 * Measure takes the axis of a round face: over a cylinder its axis is drawn dashed, near the dashes
 * a click takes the axis, and the distance between the axes of two parallel cylinders is their
 * spacing. Away from the dashes the click still takes the face.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function measureaxis(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();

  // Two cylinders of diameter 20 and height 40, standing on XY, 40 apart.
  const cylinder = async (/** @type {number} */ x, /** @type {string} */ name) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", "20");
    await field(page, "Height", "40");
    await typePoint(page, "Specify Point", [String(x), "0", "0"], dialog);
    if (x !== 0) await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
    await okAndWait(page, name);
  };
  await cylinder(0, "Cylinder (1)");
  await cylinder(40, "Cylinder (2)");
  await button(page, "Fit").click();
  await settled(page);

  await tab(page, "Analysis");
  await button(page, "Measure").click();
  const measure = page.getByRole("dialog", { name: "Measure" });
  await measure.waitFor();
  const list = measure.getByRole("list", { name: "List" });
  const results = measure.getByLabel("Results", { exact: true });

  /** Hovers the middle of a cylinder's axis, over its wall, and waits for the axis to be offered. */
  const overAxis = async (/** @type {[number, number, number]} */ at, /** @type {RegExp} */ wall) => {
    const spot = await screenOf(page, at);
    await page.mouse.move(spot.x + 30, spot.y);
    await frames(page);
    for (let k = 0; k < 40 && !/^Axis of/.test(await status(page)); k++) {
      await page.mouse.move(spot.x + (k % 2), spot.y);
      await frames(page);
    }
    check(wall.test((await probe(page)) ?? ""), `the middle of the axis is not drawn over the wall: ${await probe(page)}`);
    check(/^Axis of/.test(await status(page)), `no axis offered near the dashes: ${await status(page)}`);
    return spot;
  };

  const first = await overAxis([0, 0, 20], /cylinder:1:wall/);
  await shot("axis-offered");
  await clickAt(page, first.x, first.y);
  await list.getByText(/Axis of/).first().waitFor();
  await results.getByText("Point on Axis").waitFor();

  const second = await overAxis([40, 0, 20], /cylinder:2:wall/);
  await clickAt(page, second.x, second.y);
  await results.getByText("Minimum Distance").waitFor({ timeout: 8000 });
  const text = await results.innerText();
  check(/Minimum Distance\s*40(\.0+)? mm/.test(text), `the axes of the two cylinders are not measured 40 apart: ${text}`);
  check(/Angle\s*0(\.0+)? deg/.test(text), `parallel axes are not measured at 0 degrees: ${text}`);
  await shot("axis-to-axis");

  // Away from the dashes, still over the wall, the click takes the face: the List starts again with it.
  const spot = await screenOf(page, [0, 0, 20]);
  let away = null;
  for (let dx = 12; dx <= 80 && !away; dx += 4) {
    for (const sign of [1, -1]) {
      await page.mouse.move(spot.x + sign * dx, spot.y);
      await frames(page);
      if (/cylinder:1:wall/.test((await probe(page)) ?? "") && !/^Axis of/.test(await status(page))) {
        away = { x: spot.x + sign * dx, y: spot.y };
        break;
      }
    }
  }
  check(away !== null, "no place on the wall away from the dashes of its axis");
  await clickAt(page, away.x, away.y);
  await results.getByText("Radius").waitFor({ timeout: 8000 });
  check(!/Axis of/.test(await list.innerText()), `a click away from the dashes took the axis: ${await list.innerText()}`);
  await shot("face-away-from-axis");
  await page.keyboard.press("Escape");
}
