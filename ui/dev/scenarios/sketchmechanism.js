// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, frames, sketchOn, status, typeDimension, viewportBox } from "./helpers.js";

/**
 * A four-bar linkage in Mechanism Mode: a ground line held Fixed, a crank and a coupler of Constant
 * Length, a bent rocker of two lines made one Rigid Set. Dragging the crank moves the whole linkage;
 * an angle on the crank then drives it through Animate Dimension, shown at several steps, and Stop
 * gives the sketch back as it was.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchmechanism(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };
  const background = async () => {
    await page.keyboard.press("Escape");
    await click(260, 160);
    await settle();
  };
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  /** Selects the curves clicked and applies a constraint from the shortcut toolbar. */
  const constrain = async (/** @type {string} */ name, /** @type {[number, number][]} */ picks) => {
    for (const pick of picks) await click(...pick);
    const offered = toolbar.getByRole("button", { name, exact: true });
    await offered.waitFor({ timeout: 4000 });
    await offered.click();
    await settle();
    await background();
  };
  const needs = async () => {
    await settle();
    const shown = await status(page);
    return /Sketch is fully constrained/.test(shown) ? "0" : (/Sketch needs (\d+) constraint/.exec(shown)?.[1] ?? shown);
  };

  // Mechanism Mode asks whether to store the relations found; there is nothing yet.
  const mode = button(page, "Mechanism Mode");
  check((await mode.getAttribute("aria-pressed")) === "false", "Mechanism Mode should be off in a new sketch");
  await mode.click();
  const asked = page.getByRole("alertdialog", { name: "Mechanism Mode" });
  await asked.waitFor();
  await shot("mechanism-mode-asked");
  await asked.getByRole("button", { name: "No" }).click();
  check((await mode.getAttribute("aria-pressed")) === "true", "Mechanism Mode did not turn on");
  check((await button(page, "Create Persistent Relations").getAttribute("aria-pressed")) === "true", "Mechanism Mode should turn Create Persistent Relations on");

  // Ground A-D, crank A-B, coupler B-C, rocker C-D, and a second arm C-E of the rocker. The ground
  // slopes past the horizontal snap: a horizontal kept on it would repeat its Fixed. The crank is the
  // shortest link and crank + ground < coupler + rocker, so it turns all the way round. It stays clear
  // of the axes, and no link length is near another's, so nothing is inferred equal.
  const A = /** @type {[number, number]} */ ([-450, -280]);
  const B = /** @type {[number, number]} */ ([-410, -190]);
  const C = /** @type {[number, number]} */ ([-200, -90]);
  const D = /** @type {[number, number]} */ ([-230, -255]);
  const E = /** @type {[number, number]} */ ([-115, -205]);
  const middle = (/** @type {[number, number]} */ p, /** @type {[number, number]} */ q) => /** @type {[number, number]} */ ([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
  await page.keyboard.press("z");
  for (const corner of [A, B, C, D, A]) await click(...corner);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("l");
  await click(...C);
  await click(...E);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await settle();

  await constrain("Fixed", [middle(A, D)]);
  await constrain("Constant Length", [middle(A, B)]);
  await constrain("Constant Length", [middle(B, C)]);
  await constrain("Rigid Set", [middle(C, D), middle(C, E)]);
  const left = await needs();
  check(left === "1", `the linkage should keep one freedom, it needs ${left}`);
  await shot("linkage");

  // Dragging the crank's end turns the linkage; the rocker's arm follows as one body.
  await page.mouse.move(...at(...B));
  await page.mouse.down();
  const crank = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const turned = /** @type {[number, number]} */ ([A[0] + crank * Math.cos((110 * Math.PI) / 180), A[1] + crank * Math.sin((110 * Math.PI) / 180)]);
  await page.mouse.move(...at(...turned), { steps: 10 });
  await settle();
  await shot("crank-dragged");
  await page.mouse.up();
  await settle();
  check((await needs()) === "1", "the drag changed the freedoms of the linkage");
  // The dragged point stays selected, and Quick Dimension would take it as its first object.
  await background();

  // The angle of the crank from the ground drives it.
  await page.keyboard.press("d");
  await click(...middle(A, turned));
  await click(...middle(A, D));
  await click(A[0] + 30, A[1] + 40);
  await typeDimension(page, "70");
  await page.keyboard.press("Escape");
  await background();
  check((await needs()) === "0", "the crank angle should hold the linkage");
  await shot("crank-angle");

  await button(page, "Animate Dimension").click();
  const dialog = page.getByRole("dialog", { name: "Animate Dimension" });
  await dialog.waitFor();
  await dialog.getByLabel("Lower Limit").fill("40");
  await dialog.getByLabel("Upper Limit").fill("140");
  await dialog.getByLabel("Steps/Cycle").fill("4");
  await shot("animate-dialog");
  await dialog.getByRole("button", { name: "OK", exact: true }).click();
  const step = dialog.getByLabel("Step");
  for (const reached of ["0 / 4", "2 / 4", "4 / 4"]) {
    await step.filter({ hasText: reached }).waitFor({ timeout: 20000 });
    await shot(`animated-step-${reached.split(" ")[0]}`);
  }
  await dialog.getByRole("button", { name: "Stop" }).click();
  await settle();
  check((await dialog.count()) === 0, "Stop after OK should close Animate Dimension");
  check((await needs()) === "0", "the animation changed the sketch");
  await shot("animation-stopped");
}
