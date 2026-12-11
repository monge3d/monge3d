// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, expectVolume, finishSketch, frames, screenOf, settled, sketchOn, typeDimension, viewportBox } from "./helpers.js";

/** The sketch object under the pointer, published by the graphics window.
 * @param {import("playwright").Page} page */
const sketchProbe = (page) => page.locator('[data-testid="viewport"]').getAttribute("data-sketch-hover");

/**
 * Ellipse in a sketch: one typed whole about the origin, its radii and rotation kept as
 * dimensions, its major radius edited, extruded to pi a b h at the end. In a second sketch an ellipse is crossed by a line and
 * trimmed by Quick Trim to a part, its ends held on the line, and the part offset as a spline; the Limits of the dialog
 * are shown, and the same start and end with Closed unticked are refused.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchellipse(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const { cx, cy } = await viewportBox(page);
  /** Types the boxes of one position, Tab between them, and places it. */
  const typed = async (/** @type {string[]} */ values) => {
    await page.mouse.move(cx + 30, cy - 40);
    await frames(page);
    for (const [k, value] of values.entries()) {
      if (k > 0) await page.keyboard.press("Tab");
      await page.keyboard.type(value);
    }
    await page.keyboard.press("Enter");
    await frames(page);
  };

  const tree = page.getByRole("region", { name: "Sketch Navigator" }).getByRole("tree", { name: "Sketch Objects" });
  /** The number of the k-th curve of a kind in the Sketch Navigator, which the pick id of that curve ends with. */
  const idOf = async (/** @type {string} */ kind, k = 0) => {
    const text = (await tree.getByRole("treeitem").allTextContents()).join("\n");
    const found = [...text.matchAll(new RegExp(`${kind} (\\d+)`, "g"))][k];
    if (!found) throw new Error(`no ${kind} ${k} in the Sketch Navigator: ${text}`);
    return found[1];
  };
  /** Moves the pointer to the first of the targets, within a few pixels, where the curve is under it, and leaves it there. */
  const onCurve = async (/** @type {string} */ id, /** @type {{ x: number, y: number }[]} */ targets) => {
    const offsets = [];
    for (let i = -10; i <= 10; i += 2) for (let j = -10; j <= 10; j += 2) offsets.push([i, j]);
    offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    const seen = new Set();
    for (const target of targets) {
      for (const [i, j] of offsets) {
        await page.mouse.move(target.x + i, target.y + j);
        await frames(page);
        const under = await sketchProbe(page);
        seen.add(under);
        if (under === `entity:${id}`) return { x: target.x + i, y: target.y + j };
      }
    }
    throw new Error(`curve ${id} is not under the pointer near ${targets.map((t) => `(${Math.round(t.x)}, ${Math.round(t.y)})`).join(" ")}: saw ${[...seen].join(" ")}`);
  };

  await sketchOn(page, /^datum:XY/);
  await button(page, "Ellipse").click();
  const dialog = page.getByRole("dialog", { name: "Ellipse" });
  await dialog.waitFor();
  await expectCue(page, "Select the center point of the ellipse");
  await typed(["0", "0"]);
  await expectCue(page, "Select the end of the major radius, which gives the rotation");
  await typed(["30", "20"]);
  await expectCue(page, "Select a point at the minor radius");
  await page.mouse.move(cx - 20, cy - 60);
  await frames(page);
  await shot("ellipse-preview");
  await typed(["15"]);
  await settled(page);
  await shot("ellipse-dimensioned");
  for (const value of ["30", "15", "20"]) {
    check((await page.getByRole("button", { name: `Dimension ${value}`, exact: true }).count()) > 0, `the ellipse should carry the dimension ${value}`);
  }
  check((await tree.getByRole("treeitem", { name: /^Ellipse \d+$/ }).count()) === 1, "the Sketch Navigator should list the ellipse");

  await dialog.getByRole("checkbox", { name: "Closed" }).uncheck();
  await dialog.getByLabel("End Angle").waitFor();
  await shot("ellipse-limits");
  await dialog.getByRole("checkbox", { name: "Closed" }).check();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // The major radius edited: the ellipse grows to it.
  await page.getByRole("button", { name: "Dimension 30", exact: true }).dblclick();
  await typeDimension(page, "40");
  await settled(page);
  check((await page.getByRole("button", { name: "Dimension 40", exact: true }).count()) > 0, "the major radius should read 40 once edited");
  await shot("ellipse-major-edited");

  // With Closed unticked, the same start and end are refused rather than read as a whole ellipse.
  await button(page, "Ellipse").click();
  await dialog.getByRole("checkbox", { name: "Closed" }).uncheck();
  await dialog.getByLabel("Start Angle").fill("90");
  await dialog.getByLabel("End Angle").fill("90");
  // Placed by clicks, which take the focus back from the dialog.
  await clickAt(page, cx - 300, cy + 150);
  await clickAt(page, cx - 240, cy + 150);
  await clickAt(page, cx - 270, cy + 125);
  await expectStatus(page, "Start Angle and End Angle are the same: tick Closed for a whole ellipse");
  await shot("ellipse-limits-refused");
  check((await tree.getByRole("treeitem", { name: /^Ellipse \d+$/ }).count()) === 1, "an ellipse of no sweep should not be made");
  await dialog.getByLabel("Start Angle").fill("0");
  await dialog.getByLabel("End Angle").fill("180");
  await dialog.getByRole("checkbox", { name: "Closed" }).check();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);

  // A second sketch, made before the body hides the datum plane: a small ellipse beside the first, in view, crossed by a vertical line through its centre.
  await sketchOn(page, /^datum:XY/);
  await button(page, "Ellipse").click();
  await typed(["44", "-24"]);
  await typed(["10", "30"]);
  await page.mouse.move(cx + 60, cy - 60);
  await typed(["5"]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await button(page, "Line").click();
  await typed(["44", "-34"]);
  await typed(["20", "90"]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await settled(page);

  // The left portion goes, picked below its middle where no dimension is drawn; found before Quick Trim, which lights the portion and not the curve.
  const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  /** The point of the ellipse at a parameter, on the screen. */
  const onEllipse = (/** @type {number} */ degrees) => {
    const t = (degrees * Math.PI) / 180;
    const [u, v] = [10 * Math.cos(t), 5 * Math.sin(t)];
    return screenOf(page, [44 + u * c - v * s, -24 + u * s + v * c, 0]);
  };
  const ellipse = await idOf("Ellipse");
  const onTrim = await onCurve(ellipse, [await onEllipse(-150), await onEllipse(150), await onEllipse(-165)]);
  await button(page, "Quick Trim").click();
  await page.mouse.move(onTrim.x, onTrim.y);
  await frames(page);
  await shot("ellipse-trim-preview");
  await clickAt(page, onTrim.x, onTrim.y);
  await page.keyboard.press("Escape");
  await settled(page);
  await shot("ellipse-trimmed-to-part");

  // The offset of the part is a spline through points of the true offset. The part is picked where the pointer
  // reports the ellipse, the part being the right half of the ellipse.
  const part = await onCurve(await idOf("Ellipse"), [await onEllipse(-60), await onEllipse(-80), await onEllipse(60), await onEllipse(-40)]);
  await clickAt(page, part.x, part.y);
  await button(page, "Offset Curve").click();
  const offsetDialog = page.getByRole("dialog", { name: "Offset Curve" });
  await offsetDialog.getByText("Select Curve (1)").waitFor();
  await offsetDialog.getByLabel("Distance").fill("2");
  await frames(page);
  await shot("ellipse-offset-preview");
  await offsetDialog.getByRole("button", { name: "OK", exact: true }).click();
  await settled(page);
  check((await tree.getByRole("treeitem", { name: /^Studio Spline \d+$/ }).count()) === 1, "the offset of the ellipse should be a spline");
  await shot("ellipse-offset-spline");
  await finishSketch(page);

  // A third sketch: a half ellipse, a line extended to it, and a line filleted to it.
  await sketchOn(page, /^datum:XY/);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => screenOf(page, [x, y, 0]);
  const clickModel = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const p = await at(x, y);
    await clickAt(page, p.x, p.y);
  };
  await button(page, "Ellipse").click();
  await dialog.getByRole("checkbox", { name: "Closed" }).uncheck();
  await dialog.getByLabel("Start Angle").fill("0");
  await dialog.getByLabel("End Angle").fill("180");
  await clickModel(-25, 25);
  await clickModel(-15, 25);
  await clickModel(-25, 30);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await button(page, "Line").click();
  await clickModel(-25, 10);
  await clickModel(-25, 20);
  await page.keyboard.press("Escape");
  await button(page, "Line").click();
  await clickModel(-8, 15);
  await clickModel(-8, 35);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await settled(page);

  const lineBelow = await idOf("Line", 0);
  const lineBeside = await idOf("Line", 1);
  await button(page, "Quick Extend").click();
  const end = await onCurve(lineBelow, [await at(-25, 18)]);
  await shot("ellipse-extend-preview");
  await clickAt(page, end.x, end.y);
  await settled(page);
  await shot("ellipse-extended");
  await page.keyboard.press("Escape");

  await button(page, "Fillet").click();
  const onLine = await onCurve(lineBeside, [await at(-8, 20)]);
  await clickAt(page, onLine.x, onLine.y);
  const onArc = await onCurve(await idOf("Ellipse"), [await at(-17.3, 28.2)]);
  await clickAt(page, onArc.x, onArc.y);
  const radius = await at(-12, 28);
  await page.mouse.move(radius.x, radius.y);
  await frames(page);
  await shot("ellipse-fillet-preview");
  await clickAt(page, radius.x, radius.y);
  await settled(page);
  await shot("ellipse-filleted");
  check((await tree.getByRole("treeitem", { name: /^Arc \d+$/ }).count()) === 1, "the fillet should be an arc");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);

  await navigator.getByText("Sketch (1)", { exact: true }).click();
  await page.keyboard.press("x");
  await page.getByLabel("End Distance").fill("5");
  await button(page, "OK").click();
  await navigator.getByText("Extrude (4)", { exact: true }).waitFor();
  await settled(page);
  await expectVolume(page, Math.PI * 40 * 15 * 5, 1);
  await shot("ellipse-extruded");
}
