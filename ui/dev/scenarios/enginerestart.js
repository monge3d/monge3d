// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, expectVolume, more, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * A block with a hole survives the engine twice. The engine stops under a request: the part comes
 * back with its undo history and an alert says so. The engine reports a fault it survived: at the
 * next idle moment the application restarts it, reloads the part and says so in the status bar.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function enginerestart(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const history = navigator.getByRole("list", { name: "Model History" });
  const bench = (/** @type {string} */ what) => page.evaluate((path) => window.fetch(`/engine/${path}`, { method: "POST" }).then((response) => response.status), what);
  const undo = page.locator('button[aria-label="Undo"]:not([disabled])');
  const redo = page.locator('button[aria-label="Redo"]:not([disabled])');
  const alert = page.getByRole("alertdialog", { name: "Alert" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await okAndWait(page, "Block (1)");
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", [50, 50, 100]);
  await okAndWait(page, "Point (2)");
  await tab(page, "Home");
  await history.getByText("Point (2)", { exact: true }).click();
  await button(page, "Hole").click();
  await page.getByRole("dialog").getByText("Specify Point (1)").waitFor();
  await okAndWait(page, "Simple Hole (3)");
  const block = 1_000_000;
  const holed = await page.getByLabel("Part Navigator").getByTestId("volume").innerText().then(Number.parseFloat);
  check(holed < block - 1000, `the hole took nothing away: ${holed}`);
  // The session is kept a moment after each change.
  await page.waitForTimeout(800);

  // The engine stops; the next thing asked of it, an undo, is not carried out.
  check((await bench("restart")) === 204, "the bench could not stop the engine");
  await undo.first().click();
  await alert.getByText("The modelling engine was restarted after a failure of the geometry engine.", { exact: false }).waitFor();
  check((await alert.innerText()).includes("with its undo history"), "the alert does not say the undo history was kept");
  await shot("engine-stopped");
  await alert.getByRole("button", { name: "OK" }).click();
  await history.getByText("Simple Hole (3)", { exact: true }).waitFor();
  await expectVolume(page, holed, 0.05);
  // The history came back with the part.
  await undo.first().click();
  await expectVolume(page, block, 0.05);
  await redo.first().click();
  await expectVolume(page, holed, 0.05);
  await settled(page);

  // The engine says it survived a fault: once nothing is under way it is restarted, without an alert.
  check((await bench("taint")) === 204, "the bench could not mark the engine tainted");
  await undo.first().click();
  await expectVolume(page, block, 0.05);
  await expectStatus(page, "The geometry engine was restarted after a failure; the part was reloaded with its undo history");
  check((await page.getByRole("alertdialog").count()) === 0, "a restart at an idle moment opened an alert");
  await settled(page);
  await shot("reloaded-when-idle");
  await expectVolume(page, block, 0.05);
  await redo.first().click();
  await expectVolume(page, holed, 0.05);
  await history.getByText("Simple Hole (3)", { exact: true }).waitFor();
  await settled(page);
  await shot("working-again");
}
