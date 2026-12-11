// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * The Combine group of the Surface tab, driven as a user does: a planar sheet trimmed by Trim and
 * Extend at the face of a block that crosses it, then a cup set into it by Patch in place of the
 * disc its rim encloses. The Sew dialog is shown with its settings. Each result is checked by the
 * area Measure Body gives.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function surfacecombine(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  /** The area Measure Body gives for the body of a face, in mm². */
  const areaOf = async (/** @type {RegExp} */ face) => {
    await tab(page, "Analysis");
    await button(page, "Measure Body").click();
    await pick(page, face, 8);
    const results = page.getByRole("dialog", { name: "Measure Body" }).getByLabel("Results", { exact: true });
    await results.getByText(/mm²/).first().waitFor({ timeout: 8000 });
    const text = await results.innerText();
    await page.keyboard.press("Escape");
    await tab(page, "Surface");
    const found = /([\d.]+) mm²/.exec(text.replace(/,/g, ""));
    check(found !== null, `Measure Body gives no area: ${text}`);
    return Number(found?.[1]);
  };
  const near = (/** @type {number} */ actual, /** @type {number} */ expected, /** @type {string} */ what) => check(Math.abs(actual - expected) < 0.05, `${what}: ${actual} mm² instead of ${expected}`);

  // A planar sheet 40 x 30, and a block from x = -15 to 15 across it.
  await tab(page, "Curve");
  await more(page, "Rectangle");
  await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
  await typePoint(page, "Specify Origin", [0, 0, 0]);
  await field(page, "Width", "40");
  await field(page, "Height", "30");
  await okAndWait(page, "Rectangle (1)");
  await row("Rectangle (1)").click();
  await tab(page, "Surface");
  await button(page, "Bounded Plane").click();
  await okAndWait(page, "Bounded Plane (2)");
  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "30");
  await field(page, "Width (YC)", "50");
  await field(page, "Height (ZC)", "20");
  await typePoint(page, "Specify Point", [-15, -10, -10]);
  await okAndWait(page, "Block (3)");
  await button(page, "Fit").click();
  await tab(page, "Surface");
  await settled(page);
  await shot("surface-tab");

  // Trim and Extend, Until Selected: the sheet as target, the side of the block at x = 15 as tool, reversed; the part out of the block kept, 25 x 30.
  await button(page, "Trim and Extend").click();
  await pick(page, /^face:boundedPlane:2:face/, 8);
  await dialog.getByText("Select Face or Edge (1)").waitFor();
  await dialog.getByRole("button", { name: /^Select Face or Edge/ }).nth(1).click();
  await pick(page, /^face:box:3:xmax/, 8);
  await dialog.getByText("Select Face or Edge (1)").nth(1).waitFor();
  // The face of the block looks out toward +x: kept as is, the part inside the block would stay.
  await dialog.getByText("Reverse Direction", { exact: true }).click();
  await page.waitForTimeout(1500);
  await shot("trim-and-extend-dialog");
  await okAndWait(page, "Trim and Extend (4)");
  near(await areaOf(/^face:boundedPlane:2:face/), 750, "the sheet trimmed at the block");
  await navigator.getByLabel("Timestamp Order").uncheck();
  await navigator.getByRole("button", { name: /^Hide .*Body "Block \(3\)"/ }).click();
  await navigator.getByLabel("Timestamp Order").check();
  await settled(page);

  // A cup: a cylinder standing on the sheet, its base unsewn along its rim.
  await tab(page, "Home");
  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "5");
  await typePoint(page, "Specify Point", ["27", "15", null], dialog);
  await okAndWait(page, "Cylinder (5)");
  await tab(page, "Surface");
  await button(page, "Unsew").click();
  await pick(page, /^edge:edge\(cylinder:5:(start\|cylinder:5:wall|wall\|cylinder:5:start)\)/, 6);
  await okAndWait(page, "Unsew (6)");

  // Patch: the disc of the sheet inside the rim replaced by the cup, 750 - 25 pi + 75 pi.
  await button(page, "Patch").click();
  await row("Bounded Plane (2)").click();
  await dialog.getByText("Select Body (1)").waitFor();
  await pick(page, /^face:cylinder:5:wall/, 8);
  await dialog.getByText("Select Sheet Body (1)").waitFor();
  await page.waitForTimeout(1500);
  await shot("patch-dialog");
  await okAndWait(page, "Patch (7)");
  near(await areaOf(/^face:boundedPlane:2:face/), 750 + 50 * Math.PI, "the patched sheet");
  await shot("patched");

  // The Sew dialog, with its settings.
  await button(page, "Sew").click();
  await dialog.getByText("Keep Target").waitFor();
  check(await dialog.getByText("Optimize Faces").isVisible(), "the Sew dialog has no Optimize Faces");
  await shot("sew-dialog");
  await page.keyboard.press("Escape");
}
