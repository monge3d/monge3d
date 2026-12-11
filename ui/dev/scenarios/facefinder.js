// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, expectVolume, field, more, okAndWait, pick, settled, typePoint } from "./helpers.js";

/**
 * Face Finder in Move Face: the top of one boss picked, the top of the other boss found coplanar
 * with it and moved with it, checked by the volume of the part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function facefinder(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  const top = /^face:box:1:zmax/;
  const boss = Math.PI * 100;

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  for (const [k, at] of /** @type {[number, [number, number, number]][]} */ ([[2, [25, 25, 20]], [3, [75, 75, 20]]])) {
    await more(page, "Boss");
    await pick(page, top);
    await dialog.getByText("Select Placement Face (1)").waitFor();
    await typePoint(page, "Specify Location", at);
    await okAndWait(page, `Boss (${k})`);
  }
  await expectVolume(page, 200000 + 2 * boss * 10, 0.05);

  await button(page, "Move Face").click();
  await pick(page, /^face:boss:2:end/, 8);
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await field(page, "Distance", "5");
  await dialog.getByLabel("Find Related Face", { exact: true }).check();
  // The top of the other boss is in the plane of the one picked, the top of the block parallel below it.
  await dialog.getByLabel("Coplanar (1)", { exact: true }).waitFor();
  await dialog.getByLabel("Offset (1)", { exact: true }).waitFor();
  await dialog.getByLabel("Coplanar (1)", { exact: true }).check();
  await page.waitForTimeout(600);
  await shot("move-face-coplanar-found");
  await dialog.getByRole("tab", { name: "Settings" }).click();
  await dialog.getByLabel("Coplanar", { exact: true }).waitFor();
  await shot("face-finder-settings");
  await okAndWait(page, "Move Face (4)");
  await expectVolume(page, 200000 + 2 * boss * 15, 0.05);
  await shot("both-bosses-moved");

  // Edited, the dialog comes back with the relation checked.
  await navigator.getByText("Move Face (4)", { exact: true }).dblclick();
  await dialog.getByLabel("Find Related Face", { exact: true }).waitFor();
  if (!(await dialog.getByLabel("Find Related Face", { exact: true }).isChecked())) throw new Error("Find Related Face is not kept");
  await dialog.getByLabel("Coplanar (1)", { exact: true }).waitFor();
  if (!(await dialog.getByLabel("Coplanar (1)", { exact: true }).isChecked())) throw new Error("the coplanar relation is not kept");
  await button(page, "Cancel").click();
  await expectVolume(page, 200000 + 2 * boss * 15, 0.05);
}
