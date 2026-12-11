// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, frames, hoverUntil, more, okAndWait, settled } from "./helpers.js";

/**
 * The buttons of the shortcut toolbar next to a selected plane do what their names say, with the
 * plane as their reference, on each fixed plane and on a datum plane made by the part, whose MB3
 * menu starts a sketch on it too. With Face priority a click on the block selects the face and the
 * toolbar sketches on it. While the part updates the buttons are greyed, not dropped.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function shortcutbar(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  const select = async (name = "XY") => {
    const at = await hoverUntil(page, new RegExp(`^datum:${name}`), 12);
    await clickAt(page, at.x, at.y);
    await toolbar.waitFor();
    if (name === "XY") await shot("plane-selected");
  };
  const create = page.getByRole("dialog", { name: "Create Sketch" });

  for (const name of ["XZ", "YZ"]) {
    await select(name);
    await toolbar.getByRole("button", { name: "Sketch", exact: true }).click();
    await create.waitFor();
    await page.getByText("Select Planar Face or Plane (1)").waitFor();
    await page.keyboard.press("Escape");
    await create.waitFor({ state: "detached" });
  }

  await select();
  await toolbar.getByRole("button", { name: "Sketch", exact: true }).click();
  await create.waitFor();
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await shot("sketch-from-bar");
  await button(page, "OK").click();
  await page.getByRole("button", { name: "Finish Sketch", exact: true }).waitFor();
  await settled(page);
  await shot("sketch-on-plane");
  await page.getByRole("button", { name: "Finish Sketch", exact: true }).click();
  await settled(page);

  await select();
  await toolbar.getByRole("button", { name: "Datum Plane", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Datum Plane/ });
  await dialog.waitFor();
  await page.waitForTimeout(400);
  await shot("datum-plane-from-bar");
  await dialog.getByText("XY Plane of DCS (0)").waitFor();
  await field(page, "Distance", "25");
  await okAndWait(page, "Datum Plane (2)");
  await button(page, "Fit").click();
  await settled(page);

  // A datum plane made by the part is a plane as well: the same two buttons start from it.
  const made = async () => {
    const at = await hoverUntil(page, /^datum:feature:2/, 12);
    await clickAt(page, at.x, at.y);
    await toolbar.getByRole("button", { name: "Sketch", exact: true }).waitFor();
    return at;
  };
  await made();
  await shot("made-plane-selected");
  await toolbar.getByRole("button", { name: "Sketch", exact: true }).click();
  await create.waitFor();
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await shot("sketch-on-made-plane");
  await page.keyboard.press("Escape");
  await made();
  await toolbar.getByRole("button", { name: "Datum Plane", exact: true }).click();
  await dialog.getByText("Datum Plane (2)").first().waitFor();
  await shot("datum-plane-from-made-plane");
  check((await dialog.getByLabel("Distance").count()) > 0, "the datum plane dialog should offer the offset of the selected plane");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  // Its MB3 menu has the same Sketch, which starts on it.
  const at = await hoverUntil(page, /^datum:feature:2/, 12);
  await clickAt(page, at.x, at.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: "Sketch", exact: true }).click();
  await create.waitFor();
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await shot("sketch-from-menu");
  await page.keyboard.press("Escape");
  await create.waitFor({ state: "detached" });

  // Face priority: the click selects the face, not the block, and the toolbar sketches on it.
  await page.keyboard.press("Shift+G");
  await expectStatus(page, "Top Selection Priority: Face");
  const face = await hoverUntil(page, /^face:/, 12);
  await clickAt(page, face.x, face.y);
  await toolbar.getByRole("button", { name: "Offset Face", exact: true }).waitFor();
  await shot("face-priority-bar");
  await toolbar.getByRole("button", { name: "Sketch", exact: true }).click();
  await create.waitFor();
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await page.keyboard.press("Escape");
  await create.waitFor({ state: "detached" });
  await page.keyboard.press("Shift+F");
  await expectStatus(page, "Top Selection Priority: Feature");
  await clickAt(page, face.x, face.y);
  await toolbar.getByRole("button", { name: "Edit with Rollback", exact: true }).waitFor();

  // While the part updates, the buttons are greyed with the reason, never a click dropped in silence.
  await page.keyboard.press("Escape");
  await toolbar.waitFor({ state: "detached" });
  await select();
  /** @type {(route: import("playwright").Route) => Promise<void>} */
  const slowUndo = async (route) => {
    if ((route.request().postDataBuffer()?.toString("latin1") ?? "").includes("doc.undo")) await page.waitForTimeout(1500);
    await route.continue();
  };
  await page.route("**/engine", slowUndo);
  await page.keyboard.press("Control+z");
  await page.locator('[role="toolbar"][aria-label="Shortcut toolbar"][aria-busy="true"]').waitFor();
  const sketch = toolbar.getByRole("button", { name: "Sketch", exact: true });
  check(await sketch.isDisabled(), "the toolbar's Sketch should be greyed while the part updates");
  check(((await sketch.getAttribute("title")) ?? "").includes("Wait for the part to update"), "the greyed button should say why");
  await frames(page);
  await shot("busy-bar");
  await expectStatus(page, "Undo");
  await page.unroute("**/engine", slowUndo);
  await settled(page);
}
