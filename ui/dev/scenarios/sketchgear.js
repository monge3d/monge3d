// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, field, okAndWait, orient, screenOf, settled, sketchOn, volume } from "./helpers.js";

/**
 * Gear in a sketch: an 18 tooth gear of module 2 about the origin, its pitch diameter a dimension;
 * a 27 tooth gear meshed with it to its right, reopened by a double-click; each gear extruded by its outline as its own body
 * (meshed without backlash, the two outlines touch on both flanks of the teeth in mesh).
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchgear(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await sketchOn(page, /^datum:XY/);
  // The pair spans 94 mm: zoomed about the middle of it so that both gears and their teeth are readable.
  const middle = await screenOf(page, [27, 0, 0]);
  await page.mouse.move(middle.x, middle.y);
  for (let turn = 0; turn < 3; turn++) await page.mouse.wheel(0, -120);
  await settled(page);
  await button(page, "Gear").click();
  const dialog = page.getByRole("dialog", { name: "Gear" });
  await dialog.waitFor();
  await dialog.getByLabel("Number of Teeth").fill("18");
  await shot("gear-dialog");
  const origin = await screenOf(page, [0, 0, 0]);
  await clickAt(page, origin.x, origin.y);
  await settled(page);
  await shot("gear-preview");
  await dialog.getByRole("button", { name: "OK" }).click();
  await settled(page);
  check((await page.getByRole("button", { name: "Dimension 36", exact: true }).count()) > 0, "the gear should carry its pitch diameter 36");
  await shot("gear-placed");

  // A closer look at the teeth: flanks, tips and root fillets.
  await page.mouse.move(origin.x, origin.y);
  for (let turn = 0; turn < 6; turn++) await page.mouse.wheel(0, -120);
  await settled(page);
  await shot("gear-teeth");
  for (let turn = 0; turn < 6; turn++) await page.mouse.wheel(0, 120);
  await settled(page);

  await button(page, "Gear").click();
  await dialog.waitFor();
  await dialog.getByLabel("Number of Teeth").fill("27");
  await dialog.getByRole("button", { name: /Select Gear to Mesh With/ }).click();
  // The pitch circle of the first gear is one of its curves, wherever its teeth fall.
  const first = await screenOf(page, [0, 18, 0]);
  await clickAt(page, first.x, first.y);
  await dialog.getByLabel("Angle").fill("0");
  await settled(page);
  await shot("gear-mesh-preview");
  const began = Date.now();
  await dialog.getByRole("button", { name: "OK" }).click();
  await settled(page);
  check(Date.now() - began < 20000, `placing the meshed gear took ${Date.now() - began} ms`);
  check((await page.getByRole("button", { name: "Dimension 54", exact: true }).count()) > 0, "the meshed gear should carry its pitch diameter 54");
  await shot("gears-meshed");

  // A double-click on the second gear opens its values again.
  const second = await screenOf(page, [45, 27, 0]);
  await page.mouse.dblclick(second.x, second.y);
  await dialog.waitFor();
  check((await dialog.getByLabel("Number of Teeth").inputValue()) === "27", "the dialog should reopen on the gear's 27 teeth");
  await shot("gear-reopened");
  await page.keyboard.press("Escape");
  await settled(page);
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);

  await orient(page, "Top");
  await button(page, "Fit").click();
  await settled(page);
  // Finished, the sketch shows the teeth and no pitch, base, tip or root circle.
  await shot("gears-finished");
  // The outlines touch in the mesh, so each gear is its own section and its own body.
  // A point on a tooth flank is found by trying, the dialog taking the section only where OK is enabled.
  const flanks = /** @type {[number, number, number[]][]} */ ([[2, 0, [19.2, 18.6, 19.6, 17.5, 17]], [3, 45, [28.5, 27.8, 27.2, 26.5, 25.8, 25.2]]]);
  for (const [n, centre, radii] of flanks) {
    const sign = centre === 0 ? -1 : 1;
    await button(page, "Fit").click();
    await settled(page);
    const middle = await screenOf(page, [27, 0, 0]);
    await page.mouse.move(middle.x, middle.y);
    for (let turn = 0; turn < 4; turn++) await page.mouse.wheel(0, 120);
    await settled(page);
    let found = false;
    for (let angle = 0; angle <= 13.5 && !found; angle += 1.5) {
      for (const radius of radii) {
        await button(page, "Extrude").click();
        await expectCue(page, "Select section geometry");
        await page.getByLabel("Curve Rule").selectOption("connected");
        const turn = (angle * Math.PI) / 180;
        const q = await screenOf(page, [centre + sign * radius * Math.cos(turn), radius * Math.sin(turn), 0]);
        await clickAt(page, q.x, q.y);
        await settled(page);
        await page.waitForTimeout(400);
        found = (await page.getByRole("dialog").getByText("Select Curve (1)").isVisible()) && (await button(page, "OK").isEnabled());
        if (found) break;
        await button(page, "Cancel").click();
        await settled(page);
      }
    }
    check(found, `no tooth flank found on gear ${n - 1}`);
    await page.getByRole("dialog").getByText("Select Curve (1)").waitFor();
    await field(page, "End Distance", "10");
    await page.getByRole("dialog").getByLabel("Boolean", { exact: true }).selectOption("none");
    await page.waitForTimeout(600);
    await okAndWait(page, `Extrude (${n})`);
  }
  await orient(page, "Trimetric");
  await button(page, "Fit").click();
  await settled(page);
  check((await navigator.getByTestId("bodies").innerText()).trim() === "2", "each gear should be a body of its own");
  // Pitch discs of 36 and 54 mm, 10 thick, give 33 070 mm3; teeth and roots move it by a few percent.
  const found = await volume(page);
  check(found > 30000 && found < 36000, `two gears 10 thick should hold about 33000 mm3, not ${found}`);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
  await shot("gears-extruded");
}
