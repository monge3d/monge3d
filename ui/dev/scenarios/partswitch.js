// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, orient, settled, tab, typePoint } from "./helpers.js";

/**
 * Two parts open, a block seen from the top and a cylinder in the trimetric view. Each switch,
 * by a tab of one tabbed group and then between two tabbed groups side by side, shows the part
 * made active in the first frame its window is drawn, never the part left, each with its own
 * camera. Every frame between the click and the end of the switch is recorded by the page.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function partswitch(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const windowsArea = page.locator('[aria-label="Graphics windows"]');
  const tabs = windowsArea.locator('[role="tab"]');
  const triangles = async () => page.evaluate(() => /** @type {any} */ (window).__monge3dView.stats()?.bodyTriangles ?? null);
  const eye = async () => (await page.locator('[data-testid="viewport"]').getAttribute("data-eye")) ?? "";
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "120");
  await field(page, "Width (YC)", "80");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await orient(page, "Top");
  await settled(page);
  const block = await triangles();
  const blockEye = await eye();

  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await more(page, "Cylinder");
  await field(page, "Diameter", "60");
  await field(page, "Height", "90");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await settled(page);
  const cylinder = await triangles();
  const cylinderEye = await eye();
  check(typeof block === "number" && typeof cylinder === "number" && block > 0 && cylinder > block, `the block and the cylinder should draw different solids, ${block} and ${cylinder} triangles`);
  check(blockEye !== cylinderEye, "the block was seen from the top, the cylinder in the trimetric view");

  /**
   * A click on `target`, every frame recorded until the view has settled: in the frames where its window is the active one, the solid drawn is that of its part, seen from its own camera.
   *
   * @param {import("playwright").Locator} target
   * @param {number} shown triangles of the part made active
   * @param {number} left triangles of the part left
   * @param {string} seenFrom the eye of the part made active when it was left
   * @param {string} label
   */
  const switchTo = async (target, shown, left, seenFrom, label) => {
    const doc = await target.getAttribute("data-window");
    await page.evaluate(() => {
      const log = /** @type {{ active: string | null, triangles: number | null, eye: string | null }[]} */ ([]);
      const view = /** @type {any} */ (window).__monge3dView;
      Object.assign(window, { __switchLog: log, __switchOn: true });
      const record = () => {
        if (!(/** @type {any} */ (window).__switchOn)) return;
        const host = document.querySelector('[data-testid="viewport"]');
        log.push({ active: host?.getAttribute("data-window") ?? null, triangles: view.stats()?.bodyTriangles ?? null, eye: host?.getAttribute("data-eye") ?? null });
        requestAnimationFrame(record);
      };
      requestAnimationFrame(record);
    });
    await target.click();
    await page.waitForFunction((id) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-window") === id, doc);
    await shot(`${label}-switched`);
    await settled(page);
    const log = /** @type {{ active: string | null, triangles: number | null, eye: string | null }[]} */ (await page.evaluate(() => {
      Object.assign(window, { __switchOn: false });
      return /** @type {any} */ (window).__switchLog;
    }));
    const after = log.filter((frame) => frame.active === doc);
    check(after.length > 0, `${label}: no frame was drawn with the window made active`);
    check(after.every((frame) => frame.triangles !== left), `${label}: a frame of the window made active showed the part left`);
    const first = after.findIndex((frame) => frame.triangles === shown);
    check(first >= 0 && first <= 1, `${label}: the part made active should be drawn within one frame, it took ${first < 0 ? "more than the switch" : first + 1} frames`);
    check(after.slice(first).every((frame) => frame.triangles === shown), `${label}: once drawn, the part should stay drawn`);
    const away = after.find((frame) => frame.eye !== seenFrom);
    check(away === undefined, `${label}: every frame of the window made active should look from ${seenFrom}, one looked from ${away?.eye}`);
  };

  // One tabbed group: the block's tab, then the cylinder's again.
  check((await tabs.count()) === 2, `two tabs should be open, there are ${await tabs.count()}`);
  await switchTo(tabs.nth(0), block, cylinder, blockEye, "block-tab");
  check((await eye()) === blockEye, "the block should come back seen from the top");
  await shot("block-tab");
  await switchTo(tabs.nth(1), cylinder, block, cylinderEye, "cylinder-tab");
  check((await eye()) === cylinderEye, "the cylinder should come back in its own trimetric view");

  // Two tabbed groups side by side: both windows drawn, the click on the other tab swaps which one the commands act in.
  await tab(page, "View");
  await button(page, "Window Layout").click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "2 Tabbed Groups, Side by Side", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section[data-group] canvas').length === 2);
  await tab(page, "Home");
  await settled(page);
  const groups = windowsArea.locator("section[data-group]");
  const inFirst = await groups.nth(0).locator('[role="tab"]').getAttribute("data-window");
  const cylinderWindow = await page.locator('[data-testid="viewport"]').getAttribute("data-window");
  const other = inFirst === cylinderWindow ? groups.nth(1) : groups.nth(0);
  await switchTo(other.locator('[role="tab"]').first(), block, cylinder, blockEye, "block-group");
  await shot("block-group");
  await switchTo(windowsArea.locator(`[role="tab"][data-window="${cylinderWindow}"]`), cylinder, block, cylinderEye, "cylinder-group");
  await shot("cylinder-group");
}
