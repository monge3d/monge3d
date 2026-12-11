// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, hoverUntil, measure, more, okAndWait, pick, settled, tab, viewportBox } from "./helpers.js";

/**
 * View Section and the measures on a bracket of two united blocks: Ctrl+H without a solid does
 * nothing, Escape and Cancel give back the section the dialog opened on, OK keeps it; Measure Body
 * lists its results with a section clipped; the distance and the angle between two faces; a
 * double-click on a face edits its feature; Apply keeps the dialog and its values, which the next
 * Block offers again; a click on an axis of the view triad locks rotation about it.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sectionmeasure(page, shot) {
  const viewport = page.locator('[data-testid="viewport"]');
  const navigator = page.getByLabel("Part Navigator");
  const section = page.getByRole("dialog", { name: "View Section" });
  const clip = async () => (await viewport.getAttribute("data-clip-section")) ?? "";
  await navigator.getByText("The part is empty").waitFor({ timeout: 60000 });
  await settled(page);

  // Without a solid Ctrl+H does what the greyed Edit Section button does: nothing is clipped.
  await page.mouse.move(700, 450);
  await page.keyboard.press("Control+h");
  await frames(page);
  check((await section.count()) === 0, "Ctrl+H without a solid should not open View Section");
  check((await clip()) === "", `nothing should be clipped without a solid, it is ${await clip()}`);

  // Block with Apply: the dialog stays, with its values, and the next Block offers them again.
  await more(page, "Block");
  const block = page.getByRole("dialog", { name: "Block" });
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "10");
  await page.waitForTimeout(350);
  await block.getByRole("button", { name: "Apply", exact: true }).click();
  await navigator.getByText("Block (1)", { exact: true }).waitFor();
  check((await block.count()) === 1, "Apply should keep the Block dialog open");
  const kept = await block.getByLabel("Length (XC)", { exact: true }).inputValue();
  check(kept === "100", `Apply should keep the values in the dialog, Length is ${kept}`);
  await shot("block-after-apply");
  await page.keyboard.press("Escape");
  await block.waitFor({ state: "detached" });
  await more(page, "Block");
  const offered = await block.getByLabel("Height (ZC)", { exact: true }).inputValue();
  check(offered === "10", `Block should offer the values last applied, Height is ${offered}`);
  await field(page, "Length (XC)", "10");
  await field(page, "Height (ZC)", "50");
  await block.getByLabel("Boolean", { exact: true }).selectOption("unite");
  await okAndWait(page, "Block (2)");

  // Hide with nothing selected asks for the objects to hide.
  await page.keyboard.press("Escape");
  await tab(page, "View");
  await button(page, "Hide").click();
  const classes = page.getByRole("dialog", { name: "Advanced Selection" });
  await classes.waitFor();
  check((await classes.getByRole("button", { name: "Hide", exact: true }).count()) === 1, "Hide with nothing selected should open Advanced Selection with a Hide button");
  await shot("hide-asks-objects");
  await page.keyboard.press("Escape");
  await classes.waitFor({ state: "detached" });
  await tab(page, "Home");
  await page.keyboard.press("Control+f");
  await settled(page);

  // View Section: Escape gives back the part whole, OK keeps the section.
  await page.keyboard.press("Control+h");
  await section.waitFor();
  check((await clip()) !== "", "View Section should clip the part");
  for (const name of ["Cancel", "Apply", "OK"]) check((await section.getByRole("button", { name, exact: true }).count()) === 1, `View Section should have ${name}`);
  await shot("section-open");
  await page.keyboard.press("Escape");
  await section.waitFor({ state: "detached" });
  await frames(page);
  check((await clip()) === "", `Escape should give back the part unclipped, it is ${await clip()}`);
  await page.keyboard.press("Control+h");
  await section.waitFor();
  await section.getByLabel("Section offset").click();
  await page.keyboard.press("Escape");
  await section.waitFor({ state: "detached" });
  await page.keyboard.press("Control+h");
  await section.waitFor();
  const made = await clip();
  await section.getByRole("button", { name: "OK", exact: true }).click();
  await section.waitFor({ state: "detached" });
  check((await clip()) === made, `OK should keep the section, it is ${await clip()}`);

  // Measure Body on the bracket, cut by the section: its volume and box, no error.
  await tab(page, "Analysis");
  await button(page, "Measure Body").click();
  const body = page.getByRole("dialog", { name: "Measure Body" });
  await body.waitFor();
  await pick(page, /^face:/);
  await body.getByText("Bounding Box").waitFor({ timeout: 15000 });
  const read = (await body.innerText()).replace(/\s+/g, " ");
  check((await body.getByRole("alert").count()) === 0, `Measure Body should show no error: ${read.slice(0, 300)}`);
  check(/Volume/.test(read) && /84[ ,.]?000/.test(read), `Measure Body should give the volume 84000 mm³: ${read.slice(0, 300)}`);
  await shot("measure-body");
  await page.keyboard.press("Escape");
  await body.waitFor({ state: "detached" });
  await tab(page, "View");
  await button(page, "Clip Section").click();
  await frames(page);
  check((await clip()) === "", "Clip Section should unclip the section");
  await tab(page, "Home");

  // The distance and the angle between two opposite faces of the long block.
  await page.keyboard.press("End");
  await settled(page);
  const between = await measure(page, [/^face:box:1:zmax$/, /^face:box:1:ymin$/], /Angle/);
  check(/90/.test(between), `the angle between the top and the front should be 90°: ${between.replace(/\s+/g, " ")}`);
  await shot("measure-angle");

  // A double-click on a face edits the feature it comes from.
  const at = await hoverUntil(page, /^face:box:2:/, 24);
  await page.mouse.dblclick(at.x, at.y);
  const edit = page.getByRole("dialog").first();
  await edit.waitFor({ timeout: 5000 });
  const title = (await edit.getAttribute("aria-label")) ?? "";
  check(/Block/.test(title), `a double-click on a face of the second block should edit it, opened ${title}`);
  await shot("double-click-edit");
  await page.keyboard.press("Escape");

  await page.getByRole("dialog").first().waitFor({ state: "detached" });

  // The view triad: a click on Z locks rotation about it, so that a drag keeps the eye's height; Escape frees it.
  await page.keyboard.press("Home");
  await settled(page);
  await page.getByRole("button", { name: "Lock Rotation Z" }).click();
  check((await viewport.getAttribute("data-rotation-lock")) === "0,0,1", `the triad's Z should lock rotation, the lock is ${await viewport.getAttribute("data-rotation-lock")}`);
  check((await page.getByRole("dialog").count()) === 0, "a click on the triad should not reach the graphics window behind it");
  const eye = async () => ((await viewport.getAttribute("data-eye")) ?? "").split(",").map(Number);
  const before = await eye();
  const { cx, cy } = await viewportBox(page);
  await page.mouse.move(cx + 200, cy + 150);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(cx + 320, cy + 230, { steps: 8 });
  await page.mouse.up({ button: "middle" });
  await settled(page);
  const after = await eye();
  check(Math.abs(after[2] - before[2]) < 0.02 && Math.abs(after[0] - before[0]) > 0.1, `a drag locked about Z should turn about Z alone: eye ${before} then ${after}`);
  await shot("triad-locked-z");
  await page.keyboard.press("Escape");
  check((await viewport.getAttribute("data-rotation-lock")) === null, "Escape should free the rotation");
}
