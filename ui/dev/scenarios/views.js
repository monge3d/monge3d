// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, expectStatus, finishSketch, frames, hoverUntil, orient, probe, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * The conventions of the graphics window: named views reached by an animated change, Snap View,
 * Fit, the mouse on the view, preselection and selection with feature priority, QuickPick, the
 * shortcut toolbar, the context menus, the Part Navigator in step with the graphics window, and
 * the handle of Extrude.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function views(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  const selectedRows = navigator.locator('li[aria-selected="true"]');

  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, cx, cy);
  await clickAt(page, cx + 220, cy - 140);
  await finishSketch(page);
  await navigator.getByText("Sketch (1)", { exact: true }).click();
  await page.keyboard.press("x");
  await page.getByText("Select Curve (1)").waitFor();

  // The handle of Extrude is dragged: the End distance follows.
  const end = page.getByLabel("End Distance");
  await end.fill("20");
  await page.waitForTimeout(400);
  const handle = await hoverUntil(page, /^handle:1$/, 10);
  await expectStatus(page, "Limit handle");
  await shot("extrude-handle");
  await page.mouse.down();
  await page.mouse.move(handle.x, handle.y - 60, { steps: 6 });
  await page.mouse.up();
  const dragged = Number(await end.inputValue());
  check(dragged > 22, `dragging the handle along the arrow should lengthen the extrusion, End reads ${dragged}`);
  await end.fill("20");
  await button(page, "OK").click();
  await navigator.getByText("Extrude (2)", { exact: true }).waitFor();
  await settled(page);

  // Named views: the change is animated, never a jump.
  // Watched from before the click: under load the animation may be over before a single read.
  await viewport.evaluate((element) => {
    element.dataset.wasAnimated = "false";
    new window.MutationObserver(() => {
      if (element.getAttribute("data-animating") === "true") element.dataset.wasAnimated = "true";
    }).observe(element, { attributes: true, attributeFilter: ["data-animating"] });
  });
  await orient(page, "Front");
  const animated = await page.waitForFunction((element) => element?.dataset.wasAnimated === "true", await viewport.elementHandle(), { timeout: 5000 }).then(
    () => true,
    () => false,
  );
  check(animated, "a change of view should be animated");
  await settled(page);
  await shot("front");
  for (const view of ["Top", "Right", "Back", "Bottom", "Left", "Isometric", "Trimetric"]) {
    await orient(page, view);
    await settled(page);
    if (view === "Left" || view === "Isometric") await shot(view.toLowerCase());
  }
  await page.keyboard.press("F8");
  await settled(page);
  await shot("snap-view-from-trimetric");
  await page.keyboard.press("Home");
  await settled(page);
  await page.keyboard.press("Control+f");
  await settled(page);

  // The mouse on the view: MB2 rotates, held still it sets the rotation point, the wheel zooms.
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(cx + 120, cy + 40, { steps: 6 });
  await page.mouse.up({ button: "middle" });
  await frames(page);
  await shot("rotated-with-mb2");
  await page.mouse.down({ button: "middle" });
  await page.getByTestId("rotation-point").waitFor({ state: "visible" });
  await shot("rotation-point");
  await page.mouse.move(cx + 60, cy + 80, { steps: 4 });
  await page.mouse.up({ button: "middle" });
  await page.mouse.wheel(0, 300);
  await frames(page);
  await shot("zoomed-with-the-wheel");
  await page.keyboard.press("Home");
  await page.keyboard.press("Control+f");
  await settled(page);

  // Preselection names what a click would select; with no command active it is the feature.
  const top = await hoverUntil(page, /^face:extrude:2:end/);
  await expectStatus(page, "Extrude (2)");
  await expectCue(page, "Select objects and use MB3, or double-click an object");
  await shot("feature-preselected");
  await clickAt(page, top.x, top.y);
  await selectedRows.getByText("Extrude (2)").waitFor();
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  await toolbar.getByRole("button", { name: "Edit Parameters" }).waitFor();
  await page.mouse.move(top.x + 150, top.y + 220);
  await frames(page);
  await shot("feature-selected");
  // Shift+click deselects; Escape clears.
  await page.keyboard.down("Shift");
  await clickAt(page, top.x, top.y);
  await page.keyboard.up("Shift");
  check((await selectedRows.count()) === 0, "Shift+click should deselect");
  await navigator.getByText("Extrude (2)", { exact: true }).click();
  await selectedRows.getByText("Extrude (2)").waitFor();
  await page.keyboard.press("Escape");
  check((await selectedRows.count()) === 0, "Escape should clear the selection");

  // QuickPick: resting where several objects lie, then a click, lists them.
  const edge = await hoverUntil(page, /^edge:edge\(extrude:2:end\|extrude:2:side/, 12);
  await expectCue(page, "Several objects are here");
  await clickAt(page, edge.x, edge.y);
  const quickPick = page.getByRole("dialog", { name: "Pick List" });
  await quickPick.getByRole("button", { name: /Extrude \(2\)$/ }).first().waitFor();
  await quickPick.getByRole("button", { name: /Edge of Extrude/ }).hover();
  await shot("quickpick");
  await quickPick.getByRole("button", { name: /Edge of Extrude/ }).click();
  await toolbar.getByRole("button", { name: "Edge Blend" }).waitFor();
  await page.keyboard.press("Escape");

  // The context menu of the background holds the view commands.
  const box = await viewportBox(page);
  await clickAt(page, box.x + box.width - 60, box.y + 60, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: "Fit" }).waitFor();
  await shot("view-context-menu");
  check((await menu.getByRole("menuitem", { name: /^Orient View: / }).count()) === 0, "the orientations belong to the toolbox of the left click, not to the context menu");
  const menuBox = await menu.boundingBox();
  check(menuBox !== null && (await menu.evaluate((element) => element.scrollHeight <= element.clientHeight)), "the context menu scrolls");
  check(menuBox !== null && menuBox.y >= 0 && menuBox.y + menuBox.height <= (page.viewportSize()?.height ?? 0), "the context menu leaves the window");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await orient(page, "Top");
  await settled(page);

  // F8 with a planar face selected looks straight at it.
  await orient(page, "Trimetric");
  await settled(page);
  await button(page, "Sketch").click();
  const side = await hoverUntil(page, /^face:extrude:2:side/);
  check(/^face:extrude:2:side/.test((await probe(page)) ?? ""), "no side face under the pointer");
  await clickAt(page, side.x, side.y);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await shot("sketch-plane-on-a-side-face");
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await shot("sketch-on-a-side-face");
  // The view was turned to the sketch; turned away by hand, Shift+F8 brings it back.
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(cx + 90, cy - 50, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.press("Shift+F8");
  await settled(page);
  await shot("oriented-back-to-the-sketch");
  await finishSketch(page);
  await shot("view-restored-after-the-sketch");
}
