// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, more, okAndWait, screenOf, settled, tab, typePoint } from "./helpers.js";

/**
 * Measure with Display Annotation keeps the measurement in the graphics window: listed under
 * Measurements in the Part Navigator, measured again when the part changes, hidden from its check
 * box, deleted from its menu, each one step of undo.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function measureannotation(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();

  const cylinder = async (/** @type {number} */ x, /** @type {number} */ height, /** @type {string} */ name) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", "20");
    await field(page, "Height", String(height));
    await typePoint(page, "Specify Point", [String(x), "0", "0"], dialog);
    if (x !== 0) await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
    await okAndWait(page, name);
  };
  await cylinder(0, 40, "Cylinder (1)");
  await cylinder(40, 10, "Cylinder (2)");
  await button(page, "Fit").click();
  await settled(page);

  await tab(page, "Analysis");
  await button(page, "Measure").click();
  const measure = page.getByRole("dialog", { name: "Measure" });
  await measure.waitFor();
  const list = measure.getByRole("list", { name: "List" });
  const results = measure.getByLabel("Results", { exact: true });
  const top = async (/** @type {[number, number, number]} */ at) => {
    const spot = await screenOf(page, at);
    await clickAt(page, spot.x, spot.y);
    await frames(page);
  };
  await top([0, 0, 40]);
  await list.getByText(/^1\. Face/).waitFor();
  await top([40, 0, 10]);
  await list.getByText(/^2\. Face/).waitFor();
  for (let k = 0; k < 80 && !/Minimum Distance\s*36\.0555/.test(await results.innerText()); k++) await page.waitForTimeout(100);
  check(/Minimum Distance\s*36\.0555/.test(await results.innerText()), `the tops should be 36.0555 apart: ${await results.innerText()}`);

  check((await measure.getByRole("button", { name: "OK" }).count()) === 0, "without Display Annotation Measure only closes");
  await measure.getByLabel("Associative").check();
  await measure.getByLabel("Display Annotation").check();
  await measure.getByRole("button", { name: "OK" }).click();
  await measure.waitFor({ state: "detached" });
  await settled(page);

  const folder = navigator.getByLabel("Measurements");
  await folder.getByText("Measure (1)").waitFor();
  const label = page.getByRole("note", { name: "Measure (1)" });
  await label.getByText(/Minimum Distance = 36\.0555 mm/).waitFor();
  check((await page.locator("[data-kept-line='Measure (1)']").count()) >= 1, "the kept measurement should draw its line");
  await shot("kept");

  // The second cylinder made as tall as the first: the tops are now 20 apart across.
  await navigator.getByText("Cylinder (2)").dblclick();
  await field(page, "Height", "40");
  await okAndWait(page, "Cylinder (2)");
  await settled(page);
  await label.getByText(/Minimum Distance = 20 mm/).waitFor();
  await label.getByText(/Delta X, Y, Z = 20, 0, 0 mm/).waitFor();
  await shot("updated");

  await folder.getByLabel("Show Measure (1)").click();
  await label.waitFor({ state: "detached" });
  await shot("hidden");
  await button(page, "Undo").click();
  await label.getByText(/Minimum Distance = 20 mm/).waitFor();

  await folder.getByText("Measure (1)").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await folder.waitFor({ state: "detached" });
  check((await label.count()) === 0, "a deleted measurement should leave the graphics window");
  await button(page, "Undo").click();
  await folder.getByText("Measure (1)").waitFor();
  await label.getByText(/Minimum Distance = 20 mm/).waitFor();
  await shot("restored");
}
