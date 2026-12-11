// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, newFile, okAndWait, settled, status } from "./helpers.js";

/**
 * Views of a 120 x 80 x 15 plate, its top view on the right of an A3 sheet: a half section from the
 * view's menu, its cut point, its bend point, a placement on the parent refused, then placed below;
 * a detail view refused on the title block; a double-click on a view opening its settings; Cut
 * without the bin of Delete; a new sheet clearing what the status line said of the first.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingreviewviews(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "120");
  await field(page, "Width (YC)", "80");
  await field(page, "Height (ZC)", "15");
  await okAndWait(page, "Block (1)");

  await newFile(page, "A3 - Size", "Drawing");
  await sheet.waitFor();

  const at = async (/** @type {number} */ x, /** @type {number} */ y) =>
    page.evaluate(
      ([px, py]) => {
        const host = document.querySelector('[data-testid="drawing-sheet"]');
        const svg = /** @type {SVGSVGElement} */ (host?.querySelector("svg"));
        const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
        const point = svg.createSVGPoint();
        point.x = px;
        point.y = height - py;
        const screen = point.matrixTransform(svg.getScreenCTM() ?? undefined);
        return { x: screen.x, y: screen.y };
      },
      [x, y],
    );
  const moveTo = async (/** @type {number} */ x, /** @type {number} */ y) => {
    const point = await at(x, y);
    await page.mouse.move(point.x - 6, point.y - 4);
    await page.mouse.move(point.x, point.y, { steps: 3 });
  };
  const clickSheet = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await moveTo(x, y);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(250);
  };
  const extent = async (/** @type {string} */ selector) =>
    page.evaluate((query) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const box = /** @type {SVGGraphicsElement} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBBox();
      return { left: box.x, right: box.x + box.width, bottom: height - box.y - box.height, top: height - box.y };
    }, selector);
  const alert = () => dialog.getByRole("alert").first().innerText();

  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(250, 210);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(250, 210);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-category]').length > 0, undefined, { timeout: 20000 });
  const top = await extent('[data-view-name="TOP@1"] > g');
  const cx = (top.left + top.right) / 2;
  const cy = (top.bottom + top.top) / 2;

  // The view's menu: Add Half Section View, and Cut drawn apart from Delete.
  await clickSheet(top.left + 2, top.bottom + 2);
  await moveTo(top.left + 2, top.bottom + 2);
  const point = await at(top.left + 2, top.bottom + 2);
  await page.mouse.click(point.x, point.y, { button: "right" });
  await menu.waitFor();
  const icon = async (/** @type {RegExp} */ name) => menu.getByRole("menuitem", { name }).locator("svg").first().innerHTML();
  const cutIcon = await icon(/^Cut\b/);
  check(cutIcon !== "" && cutIcon !== (await icon(/^Delete\b/)), "Cut has an icon of its own, not the bin of Delete");
  await shot("view-menu");
  await menu.getByRole("menuitem", { name: "Add Half Section View" }).click();
  const section = page.getByRole("dialog", { name: "Section View" });
  await section.waitFor();
  check((await section.locator("select").evaluateAll((all) => all.map((each) => /** @type {HTMLSelectElement} */ (each).value))).includes("half"), "the dialog opens on the Half method");

  // Cut point, then bend point, both on the parent; a click on the parent then places nothing.
  await clickSheet(cx, cy);
  await section.getByText("Specify Bend Point or Location").waitFor();
  await clickSheet(cx + 30, cy);
  await section.getByText("Specify Location", { exact: true }).first().waitFor();
  await clickSheet(cx - 20, cy + 10);
  check(/on TOP@1|Too close/.test(await alert()), "a section placed on its parent is refused");
  check((await sheet.locator('[data-view-type="section"]').count()) === 0, "no section view on the parent");
  await moveTo(cx, top.bottom - 40);
  await page.waitForTimeout(500);
  await shot("half-preview");
  await clickSheet(cx, top.bottom - 40);
  await sheet.locator('[data-view-type="section"] [data-category]').first().waitFor({ state: "attached", timeout: 20000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  const cut = await extent('[data-view-type="section"] > g');
  check(cut.top < top.bottom, `the half section lies below its parent: ${JSON.stringify(cut)} under ${JSON.stringify(top)}`);
  await shot("half-placed");

  // A detail view placed on the title block is refused, then placed in free space.
  await button(page, "Detail View").click();
  const detail = page.getByRole("dialog", { name: "Detail View" });
  await detail.waitFor();
  await clickSheet(top.left + 5, top.bottom + 5);
  await clickSheet(top.left + 15, top.bottom + 5);
  await clickSheet(330, 40);
  check(/title block/.test(await alert()), "a detail view on the title block is refused");
  await clickSheet(150, top.bottom - 90);
  await sheet.locator('[data-view-type="detail"]').first().waitFor({ timeout: 20000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  await shot("detail-placed");

  // A double-click on a view opens its settings.
  const inside = await at(top.left + 3, cy);
  await page.mouse.dblclick(inside.x, inside.y);
  await page.getByRole("dialog", { name: "Settings: TOP@1" }).waitFor();
  await shot("view-settings");
  await page.getByRole("dialog", { name: "Settings: TOP@1" }).getByRole("button", { name: "Cancel" }).click();

  // A new sheet: the status line speaks of it, not of the first.
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await button(page, "New Sheet").click();
  await page.getByRole("dialog", { name: "Sheet" }).waitFor();
  await button(page, "OK").click();
  await page.getByLabel("Status", { exact: true }).getByText(/Sheet 2 added/).waitFor();
  check(/Sheet 2 added/.test(await status(page)), "the status line names the new sheet");
  await shot("second-sheet");
}
