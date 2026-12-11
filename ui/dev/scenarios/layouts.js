// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { autosaved, button, check, clickAt, field, finishSketch, hoverUntil, more, okAndWait, settled, sketchOn, tab, viewportBox } from "./helpers.js";

/**
 * View layouts: a block shown in L4, its four views in their default orientations (Top,
 * Isometric, Front, Right), each writing its name, WORK on the Work View; a click makes another
 * view the Work View, which alone takes Orient View, and Replace View turns it back; MB3 Work View
 * in another view; Expand and Unexpand; a double-click on the background fits one view; Replace
 * View with a saved view, and with a view already shown, named with #; a view zoomed out is framed again by Fit All Views; a
 * separator dragged; a face selected in a view that is not the first, highlighted in every view;
 * a sketch, the datum coordinate system, a selected face and a preselected one drawn in the views
 * that are not the Work View; L3, L6 and L9; a layout saved under a name, changed, reopened and
 * deleted, the engine keeping it with the part; back to one view with L1; a New Window of the
 * part beside the first, with its own layout and Expand; a layout an earlier
 * version kept in the browser given to the part after a reload.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function layouts(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);

  // A rectangle sketched on XY beside where the block will stand.
  await sketchOn(page, /^datum:XY/);
  const box = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, box.cx - 260, box.cy + 60);
  await clickAt(page, box.cx - 120, box.cy + 160);
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await page.getByLabel("Part Navigator").getByText("Sketch (1)", { exact: true }).waitFor();

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (2)");

  const area = page.getByLabel("Views", { exact: true });
  const cell = (/** @type {number} */ index) => area.locator(`section[data-view-index="${index}"]`);
  const host = (/** @type {number} */ index) => cell(index).locator("[data-view]");
  const eye = async (/** @type {number} */ index) => ((await host(index).getAttribute("data-eye")) ?? "").split(",").map(Number);
  const scale = async (/** @type {number} */ index) => Number(await host(index).getAttribute("data-scale"));
  const work = async () => Number(await area.locator('section[data-work="true"]').getAttribute("data-view-index"));
  const menuItem = (/** @type {string} */ name) => page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name, exact: true });
  const menuText = (/** @type {string} */ name) => page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: new RegExp(`${name}$`) });
  const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 0.02;
  const L4 = "L4: four views, Top, Isometric, Front and Right";
  const boxOf = async (/** @type {number} */ index) => (await cell(index).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  /** Replace View: the view to replace, then what replaces it, OK. */
  const replaceView = async (/** @type {number | null} */ target, /** @type {string} */ by) => {
    await button(page, "Fit All Views").click();
    await menuItem("Replace View…").click();
    const dialog = page.getByRole("dialog", { name: "Replace View" });
    if (target !== null) await dialog.getByLabel("View to Replace").selectOption(String(target));
    await dialog.getByRole("listbox", { name: "Replace View with" }).getByRole("option", { name: by, exact: true }).click();
    await dialog.getByRole("button", { name: "OK", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.waitForTimeout(300);
    await settled(page);
  };

  // New Layout L4: four views, each turned to its own orientation and fitted.
  await tab(page, "View");
  await button(page, "Layout").click();
  await menuItem(L4).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Views"] section canvas').length === 4);
  await page.waitForTimeout(300);
  await settled(page);
  const [top, trimetric, front, right] = await Promise.all([0, 1, 2, 3].map(eye));
  check(near(top[2], 1), `the first view should be Top, its eye is ${top}`);
  check(trimetric.every((value) => Math.abs(Math.abs(value) - 0.577) < 0.02), `the second view should be Isometric, its eye is ${trimetric}`);
  check(near(Math.abs(front[1]), 1), `the third view should be Front, its eye is ${front}`);
  check(near(Math.abs(right[0]), 1), `the fourth view should be Right, its eye is ${right}`);
  check((await work()) === 1, "the isometric view should be the Work View");
  // Show Model View Names: each view writes its name, the Work View WORK.
  const nameOf = async (/** @type {number} */ index) => ((await cell(index).locator("[data-view-name]").textContent()) ?? "").trim();
  check((await nameOf(0)) === "Top" && (await nameOf(1)) === "IsometricWORK" && (await nameOf(3)) === "Right", `the views should be named Top, Isometric WORK, Front, Right: ${await nameOf(0)}, ${await nameOf(1)}, ${await nameOf(3)}`);
  await shot("l4-four-orientations");

  // What is drawn in a view that is not the Work View: the sketch and the datum coordinate system, each taken away changes the Top view.
  const canvas = (/** @type {number} */ index) => cell(index).locator("canvas").screenshot();
  const differs = async (/** @type {number} */ index, /** @type {() => Promise<void>} */ change, /** @type {() => Promise<void>} */ undo) => {
    const before = await canvas(index);
    await change();
    await page.waitForTimeout(300);
    await settled(page);
    const after = await canvas(index);
    await undo();
    await page.waitForTimeout(300);
    await settled(page);
    return !before.equals(after);
  };
  const datums = page.getByLabel("Show DCS");
  check(await differs(0, () => datums.click(), () => datums.click()), "the datum coordinate system should be drawn in the Top view, which is not the Work View");
  const sketchShown = page.getByLabel("Suppress Sketch (1)");
  const sketchSuppressed = page.getByLabel("Unsuppress Sketch (1)");
  check(await differs(0, () => sketchShown.click().then(() => sketchSuppressed.waitFor()), () => sketchSuppressed.click().then(() => sketchShown.waitFor())), "the sketch should be drawn in the Top view, which is not the Work View");
  check(await differs(3, () => datums.click(), () => datums.click()), "the datum coordinate system should be drawn in the Right view, which is not the Work View");

  // A click in the Front view makes it the Work View: Orient View turns it alone.
  const frontBox = (await cell(2).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await clickAt(page, frontBox.x + 12, frontBox.y + 12);
  await page.waitForFunction(() => document.querySelector('[aria-label="Views"] section[data-work="true"]')?.getAttribute("data-view-index") === "2");
  await page.getByRole("group", { name: "Orient View" }).first().getByRole("button", { name: "Bottom", exact: true }).click();
  await page.waitForTimeout(400);
  await settled(page);
  check(near((await eye(2))[2], -1), `Orient View should turn the Work View to Bottom, its eye is ${await eye(2)}`);
  check((await eye(1)).every((value, index) => near(value, trimetric[index] ?? 0)), "the other views should keep their orientation");
  await shot("work-view-changed");

  // Replace View, the Work View proposed, turns it back to Front.
  await replaceView(null, "Front");
  check(near(Math.abs((await eye(2))[1]), 1), `Replace View should give back the Front view, its eye is ${await eye(2)}`);

  // MB3 in the background of the Right view, not the Work View: its popup makes it the Work View.
  const corner = async (/** @type {number} */ index) => ({ x: (await boxOf(index)).x + 14, y: (await boxOf(index)).y + 14 });
  let at = await corner(3);
  await page.mouse.click(at.x, at.y, { button: "right" });
  check((await work()) === 2, "MB3 alone should not change the Work View");
  await menuItem("Work View").click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Views"] section[data-work="true"]')?.getAttribute("data-view-index") === "3");
  check((await nameOf(3)) === "RightWORK" && (await nameOf(2)) === "Front", `WORK should move to the Right view: ${await nameOf(2)}, ${await nameOf(3)}`);

  // Expand from the popup of the Top view: it fills the window and becomes the Work View; Unexpand gives the layout back.
  const whole = (await area.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const topBefore = await boxOf(0);
  at = await corner(0);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menuItem("Expand").click();
  await page.waitForTimeout(300);
  await settled(page);
  const grown = await boxOf(0);
  check((await work()) === 0 && Math.abs(grown.width - whole.width) < 4 && Math.abs(grown.height - whole.height) < 4, `Expand should make the Top view fill the window as the Work View: ${grown.width}x${grown.height} of ${whole.width}x${whole.height}`);
  check((await area.getByRole("separator").count()) === 0, "no separator should show over an expanded view");
  await shot("top-view-expanded");
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menuItem("Unexpand").click();
  await page.waitForTimeout(300);
  await settled(page);
  const restored = await boxOf(0);
  check(Math.abs(restored.width - topBefore.width) < 4 && Math.abs(restored.height - topBefore.height) < 4, `Unexpand should give the layout back: ${topBefore.width} then ${restored.width}`);

  // Synchronize Views chosen in Top ties the orthogonal views: a wheel turn in Top zooms Front and Right with it, not Isometric.
  const scales = async () => [await scale(0), await scale(1), await scale(2), await scale(3)];
  const eyes = async () => [await eye(0), await eye(1), await eye(2), await eye(3)];
  const sameEye = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.every((value, axis) => Math.abs(value - (b[axis] ?? NaN)) < 0.011);
  const middleOf = async (/** @type {number} */ index) => {
    const cellBox = await boxOf(index);
    return { x: cellBox.x + cellBox.width / 2, y: cellBox.y + cellBox.height / 2 };
  };
  const turnIn = async (/** @type {number} */ index) => {
    const from = await middleOf(index);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button: "middle" });
    for (let step = 1; step <= 6; step++) await page.mouse.move(from.x + step * 12, from.y + step * 4);
    await page.mouse.up({ button: "middle" });
    await settled(page);
  };
  const syncScales = await scales();
  at = await corner(0);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menuText("Synchronize Views").click();
  const topMid = await middleOf(0);
  await page.mouse.move(topMid.x, topMid.y);
  for (let step = 0; step < 3; step++) await page.mouse.wheel(0, 200);
  await page.waitForTimeout(300);
  await settled(page);
  const synced = await scales();
  const ratio = synced[0] / syncScales[0];
  check(Math.abs(ratio - 1) > 0.05 && synced.every((value, index) => index === 1 || Math.abs(value / syncScales[index] - ratio) < 0.02) && Math.abs(synced[1] - syncScales[1]) < 0.001, `Synchronize Views should zoom the orthogonal views alike and leave Isometric: ${syncScales} then ${synced}`);
  at = await corner(1);
  await page.mouse.click(at.x, at.y, { button: "right" });
  check((await menuText("Synchronize Views").getAttribute("aria-checked")) !== "true", "Synchronize Views should not be checked in a view of the group that is not tied");
  await page.keyboard.press("Escape");
  const isoMid = await middleOf(1);
  await page.mouse.move(isoMid.x, isoMid.y);
  for (let step = 0; step < 2; step++) await page.mouse.wheel(0, -200);
  await page.waitForTimeout(300);
  await settled(page);
  const isoZoomed = await scales();
  check(Math.abs(isoZoomed[1] - synced[1]) > 0.001 && [0, 2, 3].every((index) => Math.abs(isoZoomed[index] - synced[index]) < 0.001), `a wheel turn in Isometric should leave the tied orthogonal views: ${synced} then ${isoZoomed}`);

  // A turn in Top turns Front and Right with it; Restore in Front goes back to Front as it was before the whole drag.
  const unturned = await eyes();
  await turnIn(0);
  const turned = await eyes();
  check(!sameEye(turned[0], unturned[0]) && !sameEye(turned[2], unturned[2]) && !sameEye(turned[3], unturned[3]) && sameEye(turned[1], unturned[1]), `a turn in Top should turn Front and Right, not Isometric: ${JSON.stringify(unturned)} then ${JSON.stringify(turned)}`);
  at = await corner(2);
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => document.querySelector('[aria-label="Views"] section[data-work="true"]')?.getAttribute("data-view-index") === "2");
  await button(page, "Restore").click();
  await settled(page);
  check(sameEye(await eye(2), unturned[2]), `Restore in Front should undo the synchronized turn at once: ${unturned[2]} then ${await eye(2)}`);

  // Lock Rotations on Front: named in its label, a turn in Front does nothing, a turn in Top leaves Front's orientation and still turns Right.
  at = await corner(2);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menuText("Lock Rotations").click();
  check((await nameOf(2)).replace(/WORK$/, "") === "Front Lock Rotations", `a locked view should say so: ${await nameOf(2)}`);
  const lockedEyes = await eyes();
  await turnIn(2);
  check(sameEye(await eye(2), lockedEyes[2]) && sameEye(await eye(0), lockedEyes[0]), `a locked view should refuse a turn: ${lockedEyes[2]} then ${await eye(2)}`);
  await turnIn(0);
  const afterLocked = await eyes();
  check(!sameEye(afterLocked[0], lockedEyes[0]) && !sameEye(afterLocked[3], lockedEyes[3]) && sameEye(afterLocked[2], lockedEyes[2]), `a locked view should keep its orientation when a tied view turns: ${JSON.stringify(lockedEyes)} then ${JSON.stringify(afterLocked)}`);
  await shot("views-synchronized-front-locked");
  at = await corner(2);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menuText("Lock Rotations").click();
  at = await corner(0);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menuText("Synchronize Views").click();
  check((await nameOf(2)).replace(/WORK$/, "") === "Front", `unlocking should drop the label: ${await nameOf(2)}`);
  for (const index of [0, 3]) {
    at = await corner(index);
    await page.mouse.dblclick(at.x, at.y);
    await settled(page);
  }
  at = await corner(2);
  await page.mouse.dblclick(at.x, at.y);
  await settled(page);

  // A double-click on the background of the Front view, zoomed out, fits that view alone.
  const frontFitted = await scale(2);
  const isoScale = await scale(1);
  const frontMid = await boxOf(2);
  await page.mouse.move(frontMid.x + frontMid.width / 2, frontMid.y + frontMid.height / 2);
  for (let step = 0; step < 4; step++) await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  at = await corner(2);
  await page.mouse.dblclick(at.x, at.y);
  await page.waitForTimeout(400);
  await settled(page);
  check(Math.abs((await scale(2)) - frontFitted) / frontFitted < 0.02 && (await work()) === 2, `a double-click on the background should fit the Front view: ${frontFitted} then ${await scale(2)}`);
  check(Math.abs((await scale(1)) - isoScale) < 0.001, "the double-click should leave the other views alone");

  // Replace View with a saved view, then with Top, which the layout shows already: named Top#.
  const savedEye = await eye(2);
  await button(page, "Named Views").click();
  await menuItem("Save View As…").click();
  const saveView = page.getByRole("dialog", { name: "Save View As" });
  await saveView.getByLabel("View name").fill("Detail");
  await saveView.getByRole("button", { name: "OK", exact: true }).click();
  await saveView.waitFor({ state: "hidden" });
  await replaceView(1, "Detail");
  check((await nameOf(1)) === "Detail", `the Isometric view replaced by the saved view should be named Detail: ${await nameOf(1)}`);
  const detailEye = await eye(1);
  check(detailEye.every((value, index) => near(value, savedEye[index] ?? 0)), `the view replaced by Detail should look as the Front view it was saved from: ${detailEye} against ${savedEye}`);
  await replaceView(3, "Top");
  check(near((await eye(3))[2], 1) && (await nameOf(3)) === "Top#", `Top put in the Right view should be named Top#: ${await nameOf(3)}, eye ${await eye(3)}`);
  await shot("replace-view-saved-and-hash");
  await replaceView(3, "Right");
  await replaceView(1, "Isometric");

  // The Right view zoomed out by the wheel; Fit All Views frames it again.
  const fitted = await scale(3);
  const rightBox = (await cell(3).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.move(rightBox.x + rightBox.width / 2, rightBox.y + rightBox.height / 2);
  for (let step = 0; step < 4; step++) await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  await settled(page);
  const zoomed = await scale(3);
  check(Math.abs(zoomed - fitted) / fitted > 0.1, `the wheel should zoom the Right view: ${fitted} then ${zoomed}`);
  await shot("right-view-zoomed");
  await button(page, "Fit All Views").click();
  await menuItem("Fit All Views").click();
  await page.waitForTimeout(600);
  await settled(page);
  const refitted = await scale(3);
  check(Math.abs(refitted - fitted) / fitted < 0.02, `Fit All Views should frame the Right view again: ${fitted}, ${zoomed}, then ${refitted}`);
  await shot("fit-all-views");

  // The column separator dragged 120 px to the right: the left views grow.
  const before = (await cell(0).boundingBox())?.width ?? 0;
  const separator = (await area.getByRole("separator", { name: "View separator column 1" }).first().boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.move(separator.x + separator.width / 2, separator.y + separator.height / 2);
  await page.mouse.down();
  await page.mouse.move(separator.x + separator.width / 2 + 120, separator.y + separator.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const after = (await cell(0).boundingBox())?.width ?? 0;
  check(Math.abs(after - before - 120) < 6, `the separator should move 120 px: ${before} became ${after}`);
  await shot("separator-dragged");

  // A face picked in the Top view: it becomes the Work View, and the face is highlighted in the trimetric view too.
  const topBox = (await cell(0).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await clickAt(page, topBox.x + 10, topBox.y + 10);
  await page.waitForFunction(() => document.querySelector('[aria-label="Views"] section[data-work="true"]')?.getAttribute("data-view-index") === "0");
  await settled(page);
  const plain = await cell(1).locator("canvas").screenshot();
  const face = await hoverUntil(page, /^face:/, 16);
  await clickAt(page, face.x, face.y);
  await page.mouse.move(topBox.x + 6, topBox.y + topBox.height - 6);
  await page.waitForTimeout(200);
  await settled(page);
  const highlighted = await cell(1).locator("canvas").screenshot();
  check(!plain.equals(highlighted), "the face selected in the Top view should show selected in the trimetric view");
  await shot("face-selected-in-top-view");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await settled(page);
  check(!(await cell(1).locator("canvas").screenshot()).equals(highlighted), "the selection cleared in the Top view should be cleared in the trimetric view");

  // A face under the pointer in the Top view is preselected in the trimetric view.
  const unlit = await cell(1).locator("canvas").screenshot();
  await page.mouse.move(face.x, face.y);
  await page.waitForTimeout(250);
  await settled(page);
  check(!(await cell(1).locator("canvas").screenshot()).equals(unlit), "the face preselected in the Top view should show preselected in the trimetric view");
  await page.mouse.move(topBox.x + 6, topBox.y + topBox.height - 6);
  await page.waitForTimeout(200);

  // The sketch edited from the Top view: the trimetric view writes its annotations too, at their places in its own camera.
  await page.getByLabel("Part Navigator").getByText("Sketch (1)", { exact: true }).dblclick();
  await button(page, "Finish Sketch").waitFor();
  await page.waitForTimeout(400);
  await settled(page);
  const elsewhere = cell(1).locator('[data-annotations] [aria-label="Sketch annotations"]');
  await elsewhere.waitFor({ state: "attached" });
  check((await elsewhere.getByText("XC", { exact: true }).count()) === 1, "the trimetric view should label the axes of the sketch edited in the Top view");
  const glyphs = await elsewhere.getByRole("button", { includeHidden: true }).count();
  check(glyphs > 0, "the trimetric view should show the constraints of the sketch edited in the Top view");
  const [workX, otherX] = await Promise.all([cell(0), cell(1)].map(async (each) => {
    const label = each.getByText("XC", { exact: true }).first();
    const [box, owner] = await Promise.all([label.boundingBox(), each.boundingBox()]);
    return (box?.x ?? 0) - (owner?.x ?? 0);
  }));
  check(Math.abs(workX - otherX) > 4, `the label XC should stand where each view sees it: ${workX} and ${otherX} from the left of their views`);
  await shot("sketch-annotations-in-every-view");
  await button(page, "Finish Sketch").click();
  await button(page, "Finish Sketch").waitFor({ state: "hidden" });
  await settled(page);
  await tab(page, "View");

  // L3, L6 and L9: three, six and nine views, each in its own orientation.
  for (const [name, count] of /** @type {[string, number][]} */ ([["L3", 3], ["L6", 6], ["L9", 9]])) {
    await button(page, "Layout").click();
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: new RegExp(`^${name}: `) }).click();
    await page.waitForFunction((expected) => document.querySelectorAll('[aria-label="Views"] section canvas').length === expected, count);
    await page.waitForTimeout(300);
    await settled(page);
    check((await area.getAttribute("data-layout")) === name, `the layout should be ${name}`);
    const eyes = await Promise.all(Array.from({ length: count }, (_, index) => eye(index)));
    check(new Set(eyes.map((each) => each.join(","))).size >= Math.min(count, 8), `the views of ${name} should have their own orientations: ${eyes.map((each) => each.join(",")).join(" | ")}`);
    await shot(`${name.toLowerCase()}-views`);
  }

  // L4 with Bottom in place of Front, saved as Review; L2 afterwards; Open Layout gives Review back as it was saved.
  await button(page, "Layout").click();
  await menuItem(L4).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Views"] section canvas').length === 4);
  await page.waitForTimeout(300);
  await settled(page);
  const frontCell = (await cell(2).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await clickAt(page, frontCell.x + 12, frontCell.y + 12);
  await page.waitForFunction(() => document.querySelector('[aria-label="Views"] section[data-work="true"]')?.getAttribute("data-view-index") === "2");
  await replaceView(null, "Bottom");
  const centreOf = async (/** @type {number} */ index) => (await host(index).getAttribute("data-centre")) ?? "";
  const savedTop = [await scale(0), await centreOf(0)];
  await button(page, "Layout").click();
  await menuItem("Save Layout As…").click();
  const saveDialog = page.getByRole("dialog", { name: "Save Layout As" });
  await saveDialog.getByLabel("Layout name").fill("Review");
  await saveDialog.getByRole("button", { name: "OK", exact: true }).click();
  await saveDialog.waitFor({ state: "hidden" });
  await button(page, "Layout").click();
  await menuItem("L2: two views side by side").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Views"] section canvas').length === 2);
  await settled(page);
  await shot("changed-to-l2");
  await button(page, "Layout").click();
  await menuItem("Open Review").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Views"] section canvas').length === 4);
  await page.waitForTimeout(400);
  await settled(page);
  check((await area.getAttribute("data-layout")) === "L4", "Review should open as L4");
  check(near((await eye(2))[2], -1), `the third view of Review should be Bottom, its eye is ${await eye(2)}`);
  check(near((await eye(0))[2], 1), `the first view of Review should be Top, its eye is ${await eye(0)}`);
  check((await work()) === 2, "the Work View of Review should be the one it was saved with");
  const reopenedTop = [await scale(0), await centreOf(0)];
  check(Math.abs(Number(reopenedTop[0]) - Number(savedTop[0])) < 0.01 && reopenedTop[1] === savedTop[1], `the Top view of Review should look from where it was saved: ${savedTop} then ${reopenedTop}`);
  check((await page.locator("[data-context-lost]").count()) === 0, "no view should have lost its drawing context after nine views and back");
  await shot("review-reopened");

  // Delete Layout: Review is no longer offered.
  await button(page, "Layout").click();
  await menuItem("Delete Review").click();
  await button(page, "Layout").click();
  await menuItem("Open Review").waitFor({ state: "detached", timeout: 5000 }).catch(() => undefined);
  check((await menuItem("Open Review").count()) === 0, "Review should no longer be offered once deleted");
  await page.keyboard.press("Escape");

  // L1: one view again.
  await button(page, "Layout").click();
  await menuItem("L1: one view").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Views"]').length === 0 && document.querySelector('[data-testid="viewport"] canvas') !== null);
  await settled(page);
  await shot("back-to-one-view");

  // New Window: a second window of the part, beside the first, has its own layout and its own Expand; the first keeps one view.
  const windowsArea = page.locator('[aria-label="Graphics windows"]');
  const groupOf = (/** @type {string} */ id) => windowsArea.locator(`section[data-group][data-window="${id}"]`);
  const activeId = async () => (await windowsArea.locator('section[data-group][data-active="true"]').getAttribute("data-window")) ?? "";
  const firstWindow = await activeId();
  await button(page, "New Window").click();
  await page.waitForFunction((first) => {
    const active = document.querySelector('[aria-label="Graphics windows"] section[data-group][data-active="true"]');
    return active !== null && active.getAttribute("data-window") !== first;
  }, firstWindow);
  const secondWindow = await activeId();
  await button(page, "Window Layout").click();
  await menuItem("2 Tabbed Groups, Side by Side").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section[data-group] canvas').length === 2);
  check((await activeId()) === secondWindow, "the new window should stay the active one after Window Layout");
  await button(page, "Layout").click();
  await menuItem(L4).click();
  const secondViews = groupOf(secondWindow).getByLabel("Views", { exact: true });
  const firstViews = groupOf(firstWindow).getByLabel("Views", { exact: true });
  await page.waitForFunction((id) => document.querySelectorAll(`section[data-group][data-window="${id}"] [aria-label="Views"] section canvas`).length === 4, secondWindow);
  await page.waitForTimeout(300);
  await settled(page);
  check((await firstViews.count()) === 0 && (await groupOf(firstWindow).locator("canvas").count()) === 1, "the first window should keep one view when the second takes L4");
  const viewCorner = async (/** @type {import("playwright").Locator} */ views, /** @type {number} */ index) => {
    const each = (await views.locator(`section[data-view-index="${index}"]`).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    return { x: each.x + 14, y: each.y + 14 };
  };
  at = await viewCorner(secondViews, 0);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menuItem("Expand").click();
  await secondViews.locator('section[data-view-index="0"][data-expanded="true"]').waitFor();
  await settled(page);
  await shot("second-window-expanded");

  // The first window, made active, takes L2; its Front view offers Expand, not Unexpand, and expands on its own.
  const firstBox = (await groupOf(firstWindow).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.click(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height - 20);
  await page.waitForFunction((id) => document.querySelector(`section[data-group][data-window="${id}"]`)?.getAttribute("data-active") === "true", firstWindow);
  await button(page, "Layout").click();
  await menuItem("L2: two views side by side").click();
  await page.waitForFunction((id) => document.querySelectorAll(`section[data-group][data-window="${id}"] [aria-label="Views"] section canvas`).length === 2, firstWindow);
  await page.waitForTimeout(300);
  await settled(page);
  check((await secondViews.getAttribute("data-layout")) === "L4" && (await secondViews.locator('section[data-expanded="true"]').count()) === 1, "the second window should keep L4 with its Top view expanded");
  at = await viewCorner(firstViews, 0);
  await page.mouse.click(at.x, at.y, { button: "right" });
  check((await menuItem("Unexpand").count()) === 0, "the first window should offer Expand, its layout not being expanded");
  await menuItem("Expand").click();
  await firstViews.locator('section[data-view-index="0"][data-expanded="true"]').waitFor();
  await settled(page);
  check((await secondViews.locator('section[data-view-index="0"][data-expanded="true"]').count()) === 1, "the second window should stay expanded on its Top view");
  await shot("both-windows-expanded");

  // The first window back to one view, the second window closed.
  await button(page, "Layout").click();
  await menuItem("L1: one view").click();
  await page.waitForFunction((id) => document.querySelectorAll(`section[data-group][data-window="${id}"] [aria-label="Views"]`).length === 0, firstWindow);
  await windowsArea.locator(`[role="tab"][data-window="${secondWindow}"]`).click({ button: "right" });
  await menuItem("Close").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section[data-group]').length === 1);
  await settled(page);

  // A layout an earlier version kept in this browser, by the identity of the part, is given to the part once after a reload.
  let id;
  for (let tries = 0; typeof id !== "string" && tries < 50; tries++) {
    id = (await autosaved(page))?.id;
    if (typeof id !== "string") await page.waitForTimeout(100);
  }
  check(typeof id === "string", "the part was not autosaved with its identity");
  await page.evaluate((id) => {
    const camera = { orientation: [0, 0, 0, 1], centre: [0, 0, 0], half: 80 };
    const layout = { name: "L2", views: ["front", "trimetric"], work: 1, columns: [0.5, 0.5], rows: [1] };
    window.localStorage.setItem("monge3d.layouts", JSON.stringify({ [id]: [{ name: "Kept", layout, cameras: [camera, camera] }] }));
  }, id);
  await page.reload();
  await page.getByLabel("Part Navigator").getByText("Block (2)", { exact: true }).waitFor();
  await page.waitForFunction(() => window.localStorage.getItem("monge3d.layouts") === null);
  await tab(page, "View");
  await button(page, "Layout").click();
  await menuItem("Open Kept").waitFor({ timeout: 5000 });
  await menuItem("Open Kept").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Views"] section canvas').length === 2);
  await settled(page);
  check((await area.getAttribute("data-layout")) === "L2", "the layout kept by the browser should open as L2");
  await shot("browser-layout-adopted");
}
