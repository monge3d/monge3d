// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectVolume, field, more, okAndWait, screenOf, settled, status } from "./helpers.js";

/**
 * A countersunk hole placed by a click on the top face of a plate: the click starts an internal sketch
 * of the face with a point where it was made, another point is added in the sketcher, and Finish Sketch
 * returns to the Hole with both as its positions. The sketch is folded under the hole in the tree. The
 * plate made taller carries both holes up, the plate made shorter than the first point makes the hole
 * fail in the tree instead of grooving the end face. The status names the form of the hole created.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function holeonface(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const history = navigator.getByRole("list", { name: "Model History" });
  const dialog = page.getByRole("dialog");
  const failed = () => navigator.locator('[data-state="failed"]').count();
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);

  await button(page, "Hole").click();
  await page.getByRole("dialog", { name: "Hole" }).waitFor();
  await settled(page);
  const at = await screenOf(page, [80, 15, 20]);
  await page.mouse.move(at.x - 2, at.y);
  await page.mouse.move(at.x, at.y);
  await page.waitForTimeout(600);
  await clickAt(page, at.x, at.y);
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await page.waitForTimeout(600);
  await shot("hole-sketch-first-point");

  // The sketcher looks at the face: the second point is clicked where the face is now drawn.
  const second = await screenOf(page, [20, 45, 20]);
  await clickAt(page, second.x, second.y);
  await page.waitForTimeout(300);
  await button(page, "Finish Sketch").click();
  await dialog.getByText("2 holes", { exact: true }).waitFor();
  await settled(page);
  await dialog.getByLabel("Form", { exact: true }).selectOption("countersunk");
  await field(page, "Diameter", "6.6");
  await dialog.getByLabel("Depth Limit", { exact: true }).selectOption("throughBody");
  await okAndWait(page, "Countersunk Hole (3)");
  check(/Countersunk Hole created/.test(await status(page)), `the status says "${await status(page)}"`);
  const drilled = Number.parseFloat(await navigator.getByTestId("volume").innerText());
  check(drilled < 120000 - 2 * Math.PI * 3.3 * 3.3 * 20 + 1, `the holes removed too little: the volume is ${drilled}`);
  await shot("hole-on-top-face");

  // The sketch of the points belongs to the hole: no row of its own until the hole is expanded.
  check((await history.getByText("Sketch (2)", { exact: true }).count()) === 0, "the internal sketch has a row of its own in the tree");
  await navigator.getByRole("button", { name: "Expand Countersunk Hole (3)", exact: true }).click();
  await history.getByText("Sketch (2)", { exact: true }).waitFor();
  await shot("hole-internal-sketch-in-tree");
  await history.getByText("Countersunk Hole (3)", { exact: true }).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: /^Edit Sketch/ }).waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });

  // Taller: the top face rises and the holes go with it.
  await history.getByText("Block (1)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await field(page, "Height (ZC)", "30");
  await button(page, "OK").click();
  await settled(page);
  check((await failed()) === 0, "the hole failed on a taller plate");
  const taller = Number.parseFloat(await navigator.getByTestId("volume").innerText());
  check(Math.abs(180000 - taller - (120000 - drilled) - 2 * Math.PI * 3.3 * 3.3 * 10) < 1, `the holes did not follow the top face: the volume is ${taller}`);

  // Shorter than the first point: the hole fails, and the plate keeps its whole volume.
  await history.getByText("Block (1)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await field(page, "Length (XC)", "70");
  await field(page, "Height (ZC)", "20");
  await button(page, "OK").click();
  await settled(page);
  await expectVolume(page, 84000, 0.5);
  check((await failed()) === 1, `${await failed()} features failed, not the hole alone`);
  await shot("plate-shortened-hole-failed");
}
