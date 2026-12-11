// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, expectVolume, field, more, okAndWait, pick, settled, typePoint } from "./helpers.js";

/**
 * The form features of the More gallery on a plate: Boss, Pad, rectangular Pocket and Slot, each
 * where its location says, a symbolic Thread on the boss, then a Groove turned in it; checked by
 * the volume of the part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function forms(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  const top = /^face:box:1:zmax/;
  let expected = 200000;

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  // A boss at the middle of the top face.
  await more(page, "Boss");
  await pick(page, top);
  await okAndWait(page, "Boss (2)");
  expected += Math.PI * 100 * 10;
  await expectVolume(page, expected, 0.05);

  const placed = async (/** @type {string} */ name, /** @type {[number, number, number]} */ at) => {
    await more(page, name);
    await pick(page, top);
    await dialog.getByText("Select Placement Face (1)").waitFor();
    await typePoint(page, "Specify Location", at);
  };
  await placed("Pad", [25, 80, 20]);
  await okAndWait(page, "Pad (3)");
  expected += 40 * 20 * 10;
  await expectVolume(page, expected, 0.05);

  await placed("Pocket", [75, 20, 20]);
  await dialog.getByLabel("Type", { exact: true }).selectOption("rectangular");
  await field(page, "Length", "30");
  await field(page, "Depth", "5");
  await okAndWait(page, "Pocket (4)");
  expected -= 30 * 20 * 5;
  await expectVolume(page, expected, 0.05);

  // A slot of a flat end mill: 40 long over its round ends, 10 wide, 8 deep.
  await placed("Slot", [75, 80, 20]);
  await okAndWait(page, "Slot (5)");
  expected -= 8 * (10 * 30 + Math.PI * 25);
  await expectVolume(page, expected, 0.05);

  // A symbolic thread on the boss: the body is left as it is.
  await more(page, "Thread");
  await pick(page, /^face:boss:2:wall/, 8);
  await page.waitForTimeout(400);
  await okAndWait(page, "Symbolic Thread (6)");
  await expectVolume(page, expected, 0.05);
  await shot("symbolic-thread");

  // A groove of 16 turned in the boss, 3 wide: a ring of material taken off.
  await more(page, "Groove");
  await pick(page, /^face:boss:2:wall/, 8);
  await field(page, "Groove Diameter", "16");
  await field(page, "Width", "3");
  await okAndWait(page, "Groove (7)");
  expected -= (Math.PI / 4) * (400 - 256) * 3;
  await expectVolume(page, expected, 0.05);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a form feature failed");
  await shot("form-features");
}
