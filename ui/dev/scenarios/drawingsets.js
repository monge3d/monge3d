// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, pick, settled, newFile, typePoint } from "./helpers.js";

/**
 * Dimension sets and the chamfer dimension, as Linear (Chain and Baseline methods), Ordinate
 * and Chamfer dimensions: a drilled block chamfered on one vertical edge, seen from above. A chain
 * runs along the bottom edge through the hole, a baseline set stacks the hole and the far end from
 * the top left corner, an ordinate set reads the hole and the top from the bottom left corner, and
 * the chamfer is written 5 × 45°. One member of the chain is typed over by a double-click.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingsets(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "20");
  await typePoint(page, "Specify Point", ["50", "30", null], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await okAndWait(page, "Cylinder (2)");
  await button(page, "Chamfer").click();
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymax\)/, 8);
  await field(page, "Distance", "5");
  await okAndWait(page, "Chamfer (3)");

  await newFile(page, "A3 - Size", "Drawing");
  await sheet.waitFor();

  const at = async (/** @type {number} */ x, /** @type {number} */ y) =>
    page.evaluate(
      ([px, py]) => {
        const host = document.querySelector('[data-testid="drawing-sheet"]');
        const svg = host?.querySelector("svg");
        const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
        const point = svg.createSVGPoint();
        point.x = px;
        point.y = height - py;
        const screen = point.matrixTransform(svg.getScreenCTM());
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
  };
  const extent = async (/** @type {string} */ selector) =>
    page.evaluate((query) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      // From the box on the screen, so that whatever transform the groups carry is taken into account.
      const svg = host?.querySelector("svg");
      const rect = /** @type {SVGGraphicsElement} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBoundingClientRect();
      const inverse = svg.getScreenCTM().inverse();
      const toSheet = (/** @type {number} */ sx, /** @type {number} */ sy) => {
        const point = svg.createSVGPoint();
        point.x = sx;
        point.y = sy;
        return point.matrixTransform(inverse);
      };
      const low = toSheet(rect.left, rect.bottom);
      const high = toSheet(rect.right, rect.top);
      return { left: low.x, right: high.x, bottom: height - low.y, top: height - high.y };
    }, selector);
  /** A click on an object of the view once the command shows it under the cursor. */
  const pickAt = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await moveTo(x, y);
    await sheet
      .locator("[data-pick]")
      .first()
      .waitFor({ state: "attached", timeout: 8000 })
      .catch(() => {
        throw new Error(`nothing to pick at ${x}, ${y} in the view ${JSON.stringify(view)}`);
      });
    await clickSheet(x, y);
  };
  const members = (/** @type {string} */ set) => sheet.locator(`[data-set="${set}"]`);
  const texts = async (/** @type {string} */ set) => members(set).evaluateAll((all) => all.map((each) => each.getAttribute("data-text")));

  // The view from above, alone.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(200, 150);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(200, 150);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-category]').length > 2);
  const view = await extent('[data-view-name="TOP@1"] > g');
  const s = (view.right - view.left) / 100;
  check(s > 0.5 && Math.abs(view.top - view.bottom - 60 * s) < 0.5, `the top view should be 100 by 60, got ${view.right - view.left} by ${view.top - view.bottom}`);
  const x = (/** @type {number} */ mm) => view.left + mm * s;
  const y = (/** @type {number} */ mm) => view.bottom + mm * s;

  // Linear, Chain: the bottom left corner, the centre of the hole, the bottom right corner, placed below.
  await button(page, "Linear").click();
  await page.getByRole("dialog", { name: "Linear Dimension" }).waitFor();
  await dialog.getByLabel("Method").last().selectOption("chain");
  await pickAt(x(0), y(0));
  await pickAt(x(50), y(30));
  await pickAt(x(100), y(0));
  check((await dialog.locator("[data-set-count]").textContent()) === "2", "the chain should hold the corner and two points");
  await moveTo(x(50), y(0) - 12);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await shot("chain-preview");
  await clickSheet(x(50), y(0) - 12);
  await members("chain").nth(1).waitFor({ state: "attached" });
  check(JSON.stringify(await texts("chain")) === JSON.stringify(["50", "50"]), `the chain should read 50 and 50, got ${await texts("chain")}`);

  // Baseline from the top left corner: the hole, then the far end of the top edge, cut short by the chamfer.
  await dialog.getByLabel("Method").last().selectOption("baseline");
  await pickAt(x(0), y(60));
  await pickAt(x(50), y(30));
  await pickAt(x(95), y(60));
  await clickSheet(x(50), y(60) + 10);
  await members("baseline").nth(1).waitFor({ state: "attached" });
  check(JSON.stringify(await texts("baseline")) === JSON.stringify(["50", "95"]), `the baseline set should read 50 and 95, got ${await texts("baseline")}`);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Ordinate, vertical: origin at the bottom left corner, then the hole and the top, values left of the view.
  await button(page, "More").click();
  await page.getByRole("menuitem", { name: "Ordinate Dimension" }).click();
  await page.getByRole("dialog", { name: "Ordinate Dimension" }).waitFor();
  await dialog.getByLabel("Method").selectOption("vertical");
  await pickAt(x(0), y(0));
  await pickAt(x(50), y(30));
  await pickAt(x(0), y(60));
  // Placed by Enter at the cursor, as a set may end over the part.
  await moveTo(x(0) - 12, y(30));
  await page.keyboard.press("Enter");
  await members("ordinate").nth(2).waitFor({ state: "attached" });
  check(JSON.stringify(await texts("ordinate")) === JSON.stringify(["0", "30", "60"]), `the ordinate set should read 0, 30 and 60, got ${await texts("ordinate")}`);
  await page.keyboard.press("Escape");

  // Chamfer: the 45 degree line across the top right corner.
  await button(page, "More").click();
  await page.getByRole("menuitem", { name: "Chamfer Dimension" }).click();
  await page.getByRole("dialog", { name: "Chamfer Dimension" }).waitFor();
  await pickAt(x(97.5), y(57.5));
  await dialog.locator("[data-first-object]").getByText(/^Line in/).waitFor();
  await moveTo(x(110), y(72));
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await clickSheet(x(110), y(72));
  const chamfer = sheet.locator('[data-dimension-type="chamfer"]');
  await chamfer.waitFor({ state: "attached" });
  check((await chamfer.getAttribute("data-text")) === "5 × 45°", `the chamfer should read 5 × 45°, got ${await chamfer.getAttribute("data-text")}`);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  await shot("sets-and-chamfer");

  // A double-click on the second member of the chain types over its text alone.
  const second = members("chain").nth(1).locator("[data-dimension-text]");
  await second.dblclick();
  const input = page.getByLabel("Dimension text");
  await input.fill("50 TYP");
  await input.press("Enter");
  await page.waitForFunction(() => document.querySelector('[data-set="chain"][data-member="1"]')?.getAttribute("data-text") === "50 TYP");
  check((await members("chain").first().getAttribute("data-text")) === "50", "the first member of the chain should keep its value");
  await page.mouse.move(5, 300);
  await shot("member-text");
}
