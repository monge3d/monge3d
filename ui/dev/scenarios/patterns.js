// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, expectVolume, field, more, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * The layouts of Pattern Feature added for this engine: Along an edge, and General to points; then
 * Pattern Geometry of the whole plate, each checked by the volume.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function patterns(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  const plate = 200000;
  const pocket = Math.PI * 100 * 10;

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await more(page, "Pocket");
  await pick(page, /^face:box:1:zmax/);
  await okAndWait(page, "Pocket (2)");

  // Along the front top edge: two pockets 30 apart.
  await row("Pocket (2)").click();
  await button(page, "Pattern Feature").click();
  await dialog.getByLabel("Layout").selectOption("along");
  await pick(page, /^edge:edge\(box:1:(ymin\|box:1:zmax|zmax\|box:1:ymin)\)/, 8);
  await dialog.getByLabel("Count P").fill("2");
  await dialog.getByLabel("Span Distance P").fill("30");
  await page.waitForTimeout(400);
  await shot("pattern-along");
  await okAndWait(page, "Pattern Feature [Along] (3)");
  await expectVolume(page, plate - 2 * pocket, 0.05);

  // General: from the middle of the plate to a point feature.
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", [50, 80, 20]);
  await okAndWait(page, "Point (4)");
  await tab(page, "Home");
  await row("Pocket (2)").click();
  await button(page, "Pattern Feature").click();
  await dialog.getByLabel("Layout").selectOption("general");
  await typePoint(page, "Specify Point", [50, 50, 20]);
  await row("Point (4)").click();
  await dialog.getByText(/^Points of Feature \(1\) of Point \(4\)/).waitFor();
  await okAndWait(page, "Pattern Feature [General] (5)");
  await expectVolume(page, plate - 3 * pocket, 0.05);

  // Pattern Geometry: the whole plate twice more along XC, 150 apart, as bodies of their own.
  await more(page, "Pattern Geometry");
  await dialog.getByLabel("Specify Vector Type").selectOption("xc");
  await dialog.getByLabel("Count 1").fill("3");
  await dialog.getByLabel("Pitch Distance 1").fill("150");
  await okAndWait(page, "Pattern Geometry [Linear] (6)");
  await expectVolume(page, 3 * (plate - 3 * pocket), 0.2);
  await shot("pattern-geometry");
}
