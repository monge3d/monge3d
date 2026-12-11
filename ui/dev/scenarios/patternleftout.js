// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, cue, expectCue, field, frames, hoverUntil, more, okAndWait, pick, probe, settled, status, typePoint, volume } from "./helpers.js";

/**
 * Pattern Feature and Mirror Feature on a plate with a pocket. A row of pockets whose last instances fall off the
 * plate is made without them, the dialog and then the status line saying which and how to suppress them. A circular
 * pattern about ZC asks for the point its axis passes through. Mirror Feature takes a face for its plane once its
 * feature is chosen, and its Plane option tells an existing plane from a new one. A dialog keeps the cue of its step
 * where several objects lie under the pointer.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function patternLeftOut(page, shot) {
  const dialog = page.getByRole("dialog").first();
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByText(name, { exact: true }).first();
  const okEnabled = async (/** @type {boolean} */ wanted) => {
    for (let i = 0; i < 60 && (await button(page, "OK").isDisabled()) === wanted; i++) await page.waitForTimeout(250);
    return !(await button(page, "OK").isDisabled());
  };
  await navigator.getByText("The part is empty").waitFor();
  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await more(page, "Pocket");
  await pick(page, /^face:box:1:zmax/);
  await okAndWait(page, "Pocket (2)");
  const plate = await volume(page);

  // Five pockets 25 apart along XC: those off the plate are left out and named, OK stays the way on.
  await row("Pocket (2)").click();
  await button(page, "Pattern Feature").click();
  await dialog.getByText("Select Feature (1)").waitFor();
  await dialog.getByLabel("Specify Vector Type").selectOption("xc");
  await dialog.getByLabel("Count 1", { exact: true }).fill("5");
  await dialog.getByLabel("Pitch Distance 1", { exact: true }).fill("25");
  const leftOut = dialog.getByRole("note", { name: "Left Out" });
  await leftOut.waitFor({ timeout: 30000 });
  const said = await leftOut.innerText();
  check(/instance \(\d,0\) cannot be built/.test(said), `the dialog should name the instance left out: ${said}`);
  check(/Click the instance point of an instance to suppress it/.test(said), `the dialog should say how to remove an instance: ${said}`);
  check(await okEnabled(true), "OK should stay enabled with instances left out");
  await shot("pattern-left-out");
  await button(page, "OK").click();
  await navigator.getByText(/^Pattern Feature \[Linear\] \(3\)/).waitFor();
  await settled(page);
  const after = await status(page);
  check(/copies? left out, cannot be built: edit it and click their instance points to suppress them/.test(after), `the status line should say instances were left out: ${after}`);
  const patterned = await volume(page);
  check(patterned < plate - 1, `the instances on the plate should be cut: ${plate} before, ${patterned} after`);
  await shot("pattern-made");

  // The instances fold under the pattern; one is suppressed there and restored.
  await navigator.getByRole("button", { name: /^Expand Instances of Pattern Feature/ }).click();
  const instances = navigator.locator("[data-instance]");
  check((await instances.count()) === 4, `the pattern should list its four instances besides the original: ${await instances.count()}`);
  check((await navigator.locator('[data-instance][data-state="left out"]').count()) >= 1, "the instances left out should be listed as such");
  const first = navigator.locator('[data-instance][data-state="built"]').first();
  const index = await first.getAttribute("data-instance");
  await first.getByRole("checkbox").click();
  await navigator.locator(`[data-instance="${index}"][data-state="suppressed"]`).waitFor();
  await settled(page);
  const fewer = await volume(page);
  check(fewer > patterned + 1, `suppressing an instance should fill its pocket back: ${patterned} before, ${fewer} after`);
  await shot("pattern-instance-suppressed");
  await navigator.locator(`[data-instance="${index}"]`).getByRole("checkbox").click();
  await navigator.locator(`[data-instance="${index}"][data-state="built"]`).waitFor();
  await settled(page);
  const restored = await volume(page);
  check(Math.abs(restored - patterned) < 1e-6 * plate, `the instance restored should be cut again: ${patterned} before, ${restored} after`);

  // About ZC the axis needs its point: the origin is not taken in silence.
  await page.keyboard.press("Escape");
  await row("Pocket (2)").click();
  await button(page, "Pattern Feature").click();
  await dialog.getByText("Select Feature (1)").waitFor();
  await dialog.getByLabel("Layout").selectOption("circular");
  await dialog.getByLabel("Specify Vector Type").selectOption("zc");
  await expectCue(page, "Specify the point the rotation axis passes through");
  check(!(await okEnabled(false)), "OK should wait for the point of the rotation axis");
  await shot("circular-asks-point");
  await typePoint(page, "Specify Point", [50, 50, 20], dialog);
  check(await okEnabled(true), "OK should be offered once the point of the axis is given");
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "hidden" });

  // An edge, where several objects lie under the pointer, found before the dialog: its steps take no edges.
  const edge = await hoverUntil(page, /^edge:/, 12);

  // Mirror Feature: Existing Plane offers no types; once the pocket is chosen, a face is the plane the cue asks for.
  await button(page, "Mirror Feature").click();
  await dialog.waitFor();
  check((await dialog.getByLabel("Select Plane Type", { exact: true }).count()) === 0, "Existing Plane should offer no type of plane to build");
  await row("Pocket (2)").click();
  await dialog.getByText("Select Feature (1)").waitFor();
  await expectCue(page, "Select the mirror plane");
  await pick(page, /^face:box:1:xmax/);
  await dialog.getByText("Select Plane (1)").waitFor();
  check((await dialog.getByText("Select Feature (1)").count()) === 1, "the face should be the plane, not add the block to the features");
  await shot("mirror-face-plane");

  // The cue of the step stays where several objects lie under the pointer.
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.move(edge.x + 0.5, edge.y);
  await page.waitForTimeout(1300);
  await frames(page);
  check(/^face:/.test((await probe(page)) ?? ""), `the pointer should rest on the part in the dialog: ${await probe(page)}`);
  const inDialog = await cue(page);
  check(!/^Several objects are here/.test(inDialog), `a dialog should keep the cue of its step first: ${inDialog}`);
  await shot("mirror-cue-kept");

  await dialog.getByLabel("Plane", { exact: true }).selectOption("new");
  await dialog.getByLabel("Specify Plane Type", { exact: true }).waitFor();
  await shot("mirror-new-plane");
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "hidden" });

  // Without a dialog the same rest offers the Pick List.
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.move(edge.x + 0.5, edge.y);
  await page.waitForTimeout(1300);
  await expectCue(page, "Several objects are here");
}
