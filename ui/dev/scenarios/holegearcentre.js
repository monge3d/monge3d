// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectVolume, field, okAndWait, orient, screenOf, settled, sketchOn, volume } from "./helpers.js";

/**
 * A hole at the centre of a gear: an 18 tooth gear sketched about the origin and extruded, then Hole
 * with the pointer near the centre. The snap shows one point there, not every point of the gear's
 * sketch, and a click gives one hole.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function holegearcentre(page, shot) {
  const viewport = page.locator('[data-testid="viewport"]');
  await sketchOn(page, /^datum:XY/);
  await button(page, "Gear").click();
  const gear = page.getByRole("dialog", { name: "Gear" });
  await gear.waitFor();
  await gear.getByLabel("Number of Teeth").fill("18");
  const origin = await screenOf(page, [0, 0, 0]);
  await clickAt(page, origin.x, origin.y);
  await settled(page);
  await gear.getByRole("button", { name: "OK" }).click();
  await settled(page);
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);

  await orient(page, "Top");
  await button(page, "Fit").click();
  await settled(page);
  let found = false;
  for (let angle = 0; angle <= 13.5 && !found; angle += 1.5) {
    for (const radius of [19.2, 18.6, 19.6, 17.5, 17]) {
      await button(page, "Extrude").click();
      await expectCue(page, "Select section geometry");
      await page.getByLabel("Curve Rule").selectOption("connected");
      const turn = (angle * Math.PI) / 180;
      const q = await screenOf(page, [-radius * Math.cos(turn), radius * Math.sin(turn), 0]);
      await clickAt(page, q.x, q.y);
      await settled(page);
      await page.waitForTimeout(400);
      found = (await page.getByRole("dialog").getByText("Select Curve (1)").isVisible()) && (await button(page, "OK").isEnabled());
      if (found) break;
      await button(page, "Cancel").click();
      await settled(page);
    }
  }
  check(found, "no tooth flank found on the gear");
  await field(page, "End Distance", "10");
  await okAndWait(page, "Extrude (2)");
  await orient(page, "Top");
  await button(page, "Fit").click();
  await settled(page);
  await shot("gear-extruded");
  const before = await volume(page);

  await button(page, "Hole").click();
  const dialog = page.getByRole("dialog", { name: "Hole" });
  await dialog.waitFor();
  await settled(page);
  // Near the centre, a few pixels off: the snap finds the origin of the gear, alone.
  const centre = await screenOf(page, [0, 0, 10]);
  await page.mouse.move(centre.x + 8, centre.y + 6);
  await page.mouse.move(centre.x + 3, centre.y + 2);
  await page.waitForTimeout(600);
  await settled(page);
  const bounds = (await viewport.getAttribute("data-highlight-bounds")) ?? "";
  console.log(`hover ${await viewport.getAttribute("data-hover")} highlight ${bounds}`);
  await shot("hole-hover-centre");
  const box = bounds ? bounds.split(",").map(Number) : [];
  check(/^sketch:\d+:point:/.test((await viewport.getAttribute("data-hover")) ?? ""), "the centre of the gear's sketch should be under the pointer");
  check(box.length === 6 && box.every((value) => Math.abs(value) < 0.5), `the preview spans ${bounds}, not the centre alone`);

  await clickAt(page, centre.x + 3, centre.y + 2);
  await settled(page);
  await page.waitForTimeout(400);
  const text = (await dialog.innerText()).replace(/\s+/g, " ");
  console.log(`after the click: ${text.slice(0, 300)}`);
  await shot("hole-picked-centre");
  check(!(await button(page, "Finish Sketch").isVisible()), "the click started a sketch instead of taking the centre");
  check(/Specify Point \(1\)/.test(text) && /\b1 hole\b/.test(text), "one click should give one point");
  await field(page, "Diameter", "8");
  await okAndWait(page, "Simple Hole (3)");
  // A bore of 8 through the 10 of the gear.
  await expectVolume(page, before - Math.PI * 16 * 10, 1);
  await shot("hole-at-centre");
}
