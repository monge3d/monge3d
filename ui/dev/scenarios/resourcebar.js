// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, file, frames, settled, viewportBox } from "./helpers.js";

/**
 * The resource bar docked on the right: dragged from an empty part of the Part
 * Navigator past the middle of the window, with a drop indicator on the target side. The graphics
 * window, a dialog and a right-button menu keep their place relative to it, the choice outlives a
 * reload, and the bar goes back to the left the same way.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function resourcebar(page, shot) {
  const panel = page.getByLabel("Part Navigator");
  await panel.getByText("The part is empty").waitFor();
  await settled(page);
  const width = page.viewportSize()?.width ?? 0;
  const indicator = page.getByTestId("dock-indicator");

  /** @param {number} toX */
  const dragBar = async (toX) => {
    // The note of an empty part: text, not a row or a control.
    const note = await panel.getByText("The part is empty").boundingBox();
    if (!note) throw new Error("the Part Navigator has no empty-part note");
    const from = { x: note.x + 10, y: note.y + note.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(toX, from.y, { steps: 12 });
    await frames(page);
  };

  // Pressed on an enabled control, the drag moves nothing.
  const rowBox = await panel.getByLabel("Timestamp Order").boundingBox();
  if (!rowBox) throw new Error("the checkbox has no box");
  await page.mouse.move(rowBox.x + 4, rowBox.y + 4);
  await page.mouse.down();
  await page.mouse.move(width - 100, rowBox.y + 4, { steps: 8 });
  check((await indicator.count()) === 0, "a drag from a control should show no drop indicator");
  await page.mouse.up();
  check(((await panel.boundingBox())?.x ?? 1) < width / 2, "a drag from a control should not move the bar");

  // From an empty area: the indicator shows on the side the pointer is on.
  await dragBar(width - 120);
  await indicator.waitFor();
  check((await indicator.getAttribute("data-side")) === "right", "the drop indicator should be on the right");
  await shot("dragging-right");
  await page.mouse.up();
  await frames(page);
  await settled(page);

  const docked = await panel.boundingBox();
  const view = await viewportBox(page);
  check(docked !== null && docked.x + docked.width > width - 2, `the bar should touch the right edge, it ends at ${docked && docked.x + docked.width} of ${width}`);
  check(view.x < 4 && view.x + view.width <= docked.x + 2, `the graphics window should fill the left, it spans ${view.x} to ${view.x + view.width}, the bar starts at ${docked.x}`);
  check((await indicator.count()) === 0, "the drop indicator should be gone after the drop");
  await shot("docked-right");

  // The resize handle sits on the inner edge and widens the bar outwards.
  const grip = await page.getByRole("separator", { name: "Resize Navigator" }).boundingBox();
  if (!grip) throw new Error("the resize handle has no box");
  check(Math.abs(grip.x + grip.width / 2 - docked.x) <= 4, "the resize handle should be on the inner edge, the left one");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 200);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 60, grip.y + 200, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  const wider = await panel.boundingBox();
  check(wider !== null && Math.abs(wider.width - docked.width - 60) <= 2, `dragging the handle left should widen the bar by 60, it went from ${docked.width} to ${wider?.width}`);
  await page.mouse.move(wider.x, grip.y + 200);
  await page.mouse.down();
  await page.mouse.move(wider.x + 60, grip.y + 200, { steps: 6 });
  await page.mouse.up();
  await frames(page);

  // A dialog opens inside the graphics window, a context menu under the pointer.
  const main = await page.locator("main").boundingBox();
  if (!main) throw new Error("main has no box");
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.waitFor();
  const box = await preferences.boundingBox();
  check(box !== null && box.x >= main.x - 1 && box.x + box.width <= main.x + main.width + 1, `the dialog should lie inside the graphics window (${main.x} to ${main.x + main.width}), it spans ${box?.x} to ${box && box.x + box.width}`);
  check((await preferences.getByLabel("Resource Bar").inputValue()) === "right", "Preferences should show the Resource Bar on the right");
  await shot("dialog-right");
  await preferences.getByRole("button", { name: "Close" }).last().click();
  await clickAt(page, view.x + view.width - 80, view.y + 80, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: "Fit" }).waitFor();
  const menuBox = await menu.boundingBox();
  check(menuBox !== null && menuBox.x + menuBox.width <= main.x + main.width + 1 && menuBox.x >= main.x, `the menu should lie inside the graphics window, it spans ${menuBox?.x} to ${menuBox && menuBox.x + menuBox.width}`);
  await shot("menu-right");
  await page.keyboard.press("Escape");

  // Remembered after a reload.
  await page.reload();
  await panel.waitFor();
  await settled(page);
  const reloaded = await panel.boundingBox();
  check(reloaded !== null && reloaded.x > width / 2, "the bar should stay on the right after a reload");
  await shot("reloaded-right");

  // Back to the left by the same gesture.
  await dragBar(120);
  check((await indicator.getAttribute("data-side")) === "left", "the drop indicator should be on the left");
  await page.mouse.up();
  await frames(page);
  await settled(page);
  const back = await panel.boundingBox();
  check(back !== null && back.x < 2, `the bar should be back on the left edge, it starts at ${back?.x}`);
  await shot("docked-left");
}
