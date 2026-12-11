// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, newFile, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * Dimensions of a plate with four holes, its top view on the right of an A3 sheet: a chain and a
 * baseline set picked on the edges of the view and the hole centres, a bilateral tolerance that
 * opens on real values, a double-click that opens the edit dialog, the dimensions listed in the
 * Part Navigator, and a flatness frame that drops the Ø of the position it opened on.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingreviewdims(page, shot) {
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
  const points = [
    [15, 15],
    [105, 15],
    [15, 65],
    [105, 65],
  ];
  for (const [index, [x, y]] of points.entries()) {
    await tab(page, "Curve");
    await button(page, "Point").click();
    await typePoint(page, "Specify Point", [String(x), String(y), "15"]);
    await okAndWait(page, `Point (${index + 2})`);
  }
  await tab(page, "Home");
  await page.keyboard.press("Escape");
  for (let index = 0; index < 4; index++) await navigator.getByText(`Point (${index + 2})`, { exact: true }).click({ modifiers: index === 0 ? [] : ["Control"] });
  await button(page, "Hole").click();
  await field(page, "Diameter", "10");
  await dialog.getByLabel("Depth Limit").selectOption("throughBody");
  await okAndWait(page, "Simple Hole (6)");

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
  /** The texts of the members of the dimensions of a set, in order. */
  const setTexts = async (/** @type {string} */ set) =>
    sheet.locator(`[data-set="${set}"]`).evaluateAll((all) => all.map((each) => each.getAttribute("data-text") ?? ""));
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };

  // The top view at the right of the sheet, out of the reach of the dialogs.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(250, 210);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(250, 210);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-category]').length > 4, undefined, { timeout: 20000 });
  const top = await extent('[data-view-name="TOP@1"] > g');
  const hole = (/** @type {number} */ x, /** @type {number} */ y) => [top.left + (x * (top.right - top.left)) / 120, top.bottom + (y * (top.top - top.bottom)) / 80];

  // Chain then baseline: the left edge, two hole centres, the right edge; each edge stands for its end.
  for (const set of ["chain", "baseline"]) {
    await button(page, "Linear").click();
    await page.getByRole("dialog", { name: "Linear Dimension" }).waitFor();
    await dialog.getByLabel("Method").last().selectOption(set);
    const [ax, ay] = hole(15, 65);
    const [bx] = hole(105, 65);
    await clickSheet(top.left, top.top - 30);
    await clickSheet(ax, ay);
    await clickSheet(bx, ay);
    await clickSheet(top.right, top.top - 30);
    check((await dialog.getByRole("alert").count()) === 0, `${set}: no error after four picks on edges and centres`);
    await moveTo((top.left + top.right) / 2, set === "chain" ? top.top + 10 : top.top + 22);
    await page.waitForTimeout(400);
    await shot(`${set}-preview`);
    await page.keyboard.press("Enter");
    await page.waitForFunction((name) => document.querySelectorAll(`[data-testid="drawing-sheet"] [data-set="${name}"]`).length >= 3, set, { timeout: 15000 });
    await closeDialog();
    const texts = await setTexts(set);
    const expected = set === "chain" ? ["15", "90", "15"] : ["15", "105", "120"];
    check(JSON.stringify(texts.map(Number).sort((a, b) => a - b)) === JSON.stringify(expected.map(Number).sort((a, b) => a - b)), `${set} reads ${expected.join(", ")}, not ${texts.join(", ")}`);
    await shot(`${set}-placed`);
  }

  // A vertical dimension on the left edge, the tolerance of the next steps on it.
  await button(page, "Quick").click();
  await page.getByRole("dialog", { name: "Quick Dimension" }).waitFor();
  const mid = (top.bottom + top.top) / 2;
  await clickSheet(top.left, mid + 15);
  await clickSheet(top.left - 12, mid);
  await sheet.locator('[data-dimension-type="vertical"]').first().waitFor();
  await closeDialog();

  // Tolerance > Bilateral opens on 0.1 and -0.1, which OK applies as they read.
  const vertical = sheet.locator('[data-dimension-type="vertical"] [data-dimension-text]').first();
  await vertical.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Tolerance" }).hover();
  await page.getByRole("menuitem", { name: "Bilateral", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit Dimension" });
  await edit.waitFor();
  check((await edit.getByLabel("Upper").inputValue()) === "0.1", "the upper deviation opens on 0.1");
  check((await edit.getByLabel("Lower").inputValue()) === "-0.1", "the lower deviation opens on -0.1");
  check((await edit.getByLabel("Before").getAttribute("placeholder")) === null, "the appended text shows no example that reads as typed");
  await shot("tolerance-dialog");
  await button(page, "OK").click();
  await edit.waitFor({ state: "detached" });
  await page.waitForFunction(() => /0\.1/.test(document.querySelector('[data-testid="drawing-sheet"] [data-dimension-type="vertical"]')?.textContent ?? ""), undefined, { timeout: 10000 });

  // A double-click on a dimension opens its edit dialog, tolerance and precision included.
  await vertical.dblclick();
  await edit.waitFor();
  check((await edit.getByLabel("Type").inputValue()) === "bilateral", "the edit dialog shows the tolerance of the dimension");
  await shot("double-click-edit");
  await edit.getByRole("button", { name: "Cancel" }).click();
  await edit.waitFor({ state: "detached" });

  // The Part Navigator lists the dimensions.
  await navigator.getByRole("treeitem", { name: /^Chain Dimension "/ }).waitFor();
  await navigator.getByRole("treeitem", { name: /^Baseline Dimension "/ }).waitFor();
  await navigator.getByRole("treeitem", { name: /^Dimension "80/ }).waitFor();
  await shot("navigator-dimensions");

  // A flatness frame: the Ø of the position it opened on is dropped, and offered no more.
  await button(page, "Feature Control Frame").click();
  const frame = page.getByRole("dialog", { name: "Feature Control Frame" });
  await frame.waitFor();
  check((await frame.getByLabel("Tolerance Zone Shape").inputValue()) === "diameter", "a position opens on a Ø zone");
  await frame.getByLabel("Characteristic").selectOption("flatness");
  check((await frame.getByLabel("Tolerance Zone Shape").inputValue()) === "", "flatness has no zone shape");
  const offered = await frame.getByLabel("Tolerance Zone Shape").locator("option").evaluateAll((all) => all.map((each) => /** @type {HTMLOptionElement} */ (each).value));
  check(!offered.includes("diameter") && !offered.includes("sphericalDiameter"), `flatness offers no Ø, it offers ${offered.join(", ")}`);
  await shot("fcf-flatness");
  await clickSheet(top.right - 20, top.top);
  await moveTo(top.right - 10, top.top + 15);
  await page.waitForTimeout(300);
  await clickSheet(top.right - 10, top.top + 15);
  await sheet.locator('[data-annotation-kind="featureControlFrame"]').first().waitFor();
  await closeDialog();
  const written = (await sheet.locator('[data-annotation-kind="featureControlFrame"]').first().textContent()) ?? "";
  check(!written.includes("Ø"), `the flatness frame writes no Ø: ${written}`);
  await shot("fcf-placed");
}
