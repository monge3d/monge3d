// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, finishSketch, hoverUntil, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * The engine stops while a part is open, as it does when it is rebuilt under the application. The
 * application must say so, give the part back to the new engine as it was after the last completed
 * action, and work again: no command may be left doing nothing without a word.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function recovery(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const restart = () => page.evaluate(() => window.fetch("/engine/restart", { method: "POST" }).then((response) => response.status));
  const alert = page.getByRole("alertdialog", { name: "Alert" });
  const acknowledge = async () => {
    await alert.getByText("The modelling engine was restarted").waitFor();
    await alert.getByRole("button", { name: "OK" }).click();
  };

  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, cx + 40, cy - 30);
  await clickAt(page, cx + 220, cy - 150);
  await finishSketch(page);
  await navigator.getByText("Sketch (1)", { exact: true }).waitFor();
  // The part is autosaved a moment after each change.
  await page.waitForTimeout(600);

  // The engine stops; the next thing asked of it is the preview of an extrusion.
  check((await restart()) === 204, "the bench could not stop the engine");
  await button(page, "Extrude").click();
  const curve = await hoverUntil(page, /^sketch:1/, 10);
  await clickAt(page, curve.x, curve.y);
  await shot("engine-restarted");
  await acknowledge();
  await navigator.getByText("Sketch (1)", { exact: true }).waitFor();
  // The part came back with its history: what was done before the engine stopped can still be undone.
  await page.locator('button[aria-label="Undo"]:not([disabled])').waitFor();

  // Everything works again, from the part as it was.
  await button(page, "Extrude").click();
  const again = await hoverUntil(page, /^sketch:1/, 10);
  await clickAt(page, again.x, again.y);
  await page.getByText("Select Curve (1)").waitFor();
  await button(page, "OK").click();
  await navigator.getByText("Extrude (2)", { exact: true }).waitFor();
  await page.waitForTimeout(600);

  // The engine stops while a sketch is being drawn: finishing it says so, and the sketch can be drawn again.
  await sketchOn(page, /^face:extrude:2:end/);
  const face = await viewportBox(page);
  check((await restart()) === 204, "the bench could not stop the engine");
  await button(page, "Circle").click();
  await clickAt(page, face.cx + 10, face.cy + 10);
  await clickAt(page, face.cx + 40, face.cy + 10);
  await acknowledge();
  await navigator.getByText("Extrude (2)", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await button(page, "Finish Sketch").click();
  await navigator.getByText("Sketch (3)", { exact: true }).waitFor();
  await settled(page);
  await shot("working-again");
  check((await page.getByRole("alertdialog").count()) === 0, "an alert is still open");
}
