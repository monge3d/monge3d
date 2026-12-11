// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab, viewportBox } from "./helpers.js";

/**
 * Where the graphics window draws the first text of a PMI, in viewport pixels; null when it is not drawn.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 * @returns {Promise<[number, number] | null>}
 */
async function drawnAt(page, name) {
  const published = await page.locator('[data-testid="viewport"]').getAttribute("data-pmi-at");
  return JSON.parse(published ?? "{}")[name] ?? null;
}

/**
 * Waits until a PMI is drawn within `within` pixels of a viewport point, or farther than `beyond` from it.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 * @param {[number, number]} point
 * @param {{ within?: number; beyond?: number }} reach
 */
async function drawnNear(page, name, point, reach) {
  await page.waitForFunction(
    ([pmi, [x, y], { within, beyond }]) => {
      const at = JSON.parse(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-pmi-at") ?? "{}")[pmi];
      if (!at) return false;
      const distance = Math.hypot(at[0] - x, at[1] - y);
      return within !== undefined ? distance <= within : distance > (beyond ?? 0);
    },
    [name, point, reach],
  );
}

/**
 * PMI placed, picked and read in the graphics window, on a block of 40 x 25 x 20 seen from the
 * front. Rapid on an edge follows the cursor on its plane and a click off the model places and
 * keeps it there, the dialog staying for the next. With no command, the dimension is preselected
 * under the cursor, selected by a click (its navigator row too), dragged on its plane and the drag
 * undone in one step, edited by a double-click, deleted from its shortcut menu and by the Delete
 * key, each undone. Seen from the back its text still reads; seen from the top its plane is
 * edge-on and it is not drawn.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pmiplace(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "25");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await orient(page, "Front");
  await settled(page);
  await tab(page, "Application");
  await button(page, "PMI").click();
  const navigator = page.getByLabel("PMI Navigator", { exact: true });
  await navigator.getByText("Trimetric (Work)").waitFor();

  await tab(page, "PMI");
  await button(page, "Rapid").click();
  const rapid = page.getByRole("dialog", { name: "Rapid Dimension" });
  await pick(page, /^edge:/, 8);
  await page.waitForFunction(() => /^(40|25|20)$/.test(document.querySelector('[aria-label="Measured value"]')?.textContent ?? ""));
  const box = await viewportBox(page);
  const target = { x: box.x + box.width * 0.82, y: box.y + box.height * 0.18 };
  await page.mouse.move(target.x - 40, target.y + 30);
  await page.mouse.move(target.x, target.y, { steps: 4 });
  await settled(page);
  await shot("following-cursor");
  await page.mouse.down();
  await page.mouse.up();
  const name = "Linear (1)";
  const row = navigator.getByRole("treeitem", { name: /^Linear \(1\)/ });
  await row.waitFor();
  check(await rapid.isVisible(), "the dialog should stay open for the next dimension once a click has placed one");
  await page.keyboard.press("Escape");
  await rapid.waitFor({ state: "detached" });
  await settled(page);
  const placed = await drawnAt(page, name);
  if (!placed) throw new Error("the dimension placed should be drawn");
  check(Math.hypot(placed[0] - (target.x - box.x), placed[1] - (target.y - box.y)) < 60, `the dimension should be placed where it was clicked, not at ${JSON.stringify(placed)}`);
  const [px, py] = [box.x + placed[0], box.y + placed[1]];

  await page.mouse.move(box.cx, box.cy);
  await page.mouse.move(px, py, { steps: 3 });
  await page.waitForFunction((pmi) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-pmi-hover") === pmi, name);
  await settled(page);
  await shot("preselected");

  await page.mouse.click(px, py);
  await page.waitForFunction(() => document.querySelector('[aria-label="PMI"] [role="treeitem"][aria-selected="true"]')?.textContent?.startsWith("Linear (1)") === true);
  await settled(page);
  await shot("selected");

  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.mouse.move(px - 30, py + 45, { steps: 8 });
  await page.mouse.up();
  await drawnNear(page, name, placed, { beyond: 25 });
  await settled(page);
  await shot("dragged");
  await page.keyboard.press("Control+z");
  await drawnNear(page, name, placed, { within: 6 });

  await page.mouse.dblclick(px, py);
  const editing = page.getByRole("dialog", { name });
  await editing.waitFor();
  await editing.getByRole("button", { name: "Cancel" }).click();
  await editing.waitFor({ state: "detached" });
  await settled(page);

  await page.mouse.click(px, py, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: "Display in all Views" }).waitFor();
  await shot("menu");
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  await row.waitFor({ state: "detached" });
  await page.keyboard.press("Control+z");
  await row.waitFor();
  await settled(page);

  await page.mouse.click(px, py);
  await page.waitForFunction(() => document.querySelector('[aria-label="PMI"] [role="treeitem"][aria-selected="true"]') !== null);
  await page.keyboard.press("Delete");
  await row.waitFor({ state: "detached" });
  await page.keyboard.press("Control+z");
  await row.waitFor();

  await orient(page, "Back");
  await settled(page);
  check((await drawnAt(page, name)) !== null, "seen from behind its plane, the dimension should still be drawn");
  await shot("from-behind");
  await orient(page, "Top");
  await settled(page);
  check((await drawnAt(page, name)) === null, "a dimension whose plane is seen edge-on should not be drawn");
  await shot("edge-on");
  await orient(page, "Isometric");
  await settled(page);
  await shot("isometric");
  await tab(page, "Home");
}
