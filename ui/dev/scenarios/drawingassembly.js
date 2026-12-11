// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * A drawing of an assembly: a housing with a hole and a shaft standing in it, an explosion lifting
 * the shaft; on the drawing a top view, a section through the shaft and a front view. The front
 * view's Settings choose the explosion, which lifts the shaft on the sheet; the section's Settings
 * mark the shaft Non-Sectioned, which draws it whole, without hatching.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingassembly(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await (await saved).path();
  };
  const cylinder = async (/** @type {number[]} */ [x, y, z], /** @type {number} */ diameter, /** @type {number} */ height, /** @type {string} */ name, subtract = false) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", String(diameter));
    await field(page, "Height", String(height));
    await typePoint(page, "Specify Point", [String(x), String(y), String(z)], dialog);
    if (subtract) await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
    await okAndWait(page, name);
  };
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // The housing, 100 x 60 x 20 with a hole of 10 at (50, 30); the shaft of 8 from z = -10 to 30 in it.
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await cylinder([50, 30, 0], 10, 20, "Cylinder (2)", true);
  await saveAs("housing");
  await file(page, "New");
  await navigator.getByText("The part is empty").waitFor();
  await cylinder([50, 30, -10], 8, 40, "Cylinder (1)");
  await saveAs("shaft");

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  for (const name of ["housing", "shaft"]) {
    await button(page, "Add Component").click();
    await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  // Explosion 1 lifts the shaft by 50.
  await button(page, "Exploded Views").click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "New Explosion" }).click();
  await page.getByRole("dialog", { name: "New Explosion" }).waitFor();
  await button(page, "OK").click();
  await row("shaft").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Explosion…" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Explosion" });
  await edit.getByLabel("Motion").selectOption("distance");
  await edit.getByLabel("Specify Vector").selectOption("+Z");
  await edit.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await page.getByLabel("Work View Explosion").selectOption({ label: "(No Explosion)" });
  await saveAs("pump");

  await newFile(page, "A3 - Size", "Drawing", { part: "pump" });
  await sheet.waitFor();

  /** Window coordinates of a point of the sheet, in millimetres from its lower left corner. */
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
      const box = /** @type {SVGGraphicsElement} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBBox();
      return { left: box.x, right: box.x + box.width, bottom: height - box.y - box.height, top: height - box.y };
    }, selector);
  const settingsOf = async (/** @type {string} */ view) => {
    const outline = await extent(`[data-view-name="${view}"] > g`);
    await moveTo(outline.left + 3, outline.top + 2);
    const point = await at(outline.left + (outline.right - outline.left) / 2, outline.top - 2);
    await page.mouse.move(point.x, point.y, { steps: 3 });
    await page.mouse.click(point.x, point.y, { button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Settings…" }).click();
    await page.getByRole("dialog", { name: /^Settings/ }).waitFor();
    await dialog.getByLabel("Exploded View").waitFor({ timeout: 15000 });
  };
  const hatchLines = () => sheet.locator('[data-view-type="section"] [data-layer="HATCH"]').count();

  // The top view of the assembly, then the section through the shaft below it, then a front view.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(130, 220);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(130, 220);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-category]').length > 4);
  const top = await extent('[data-view-name="TOP@1"] > g');
  await page.mouse.click(5, 300);
  await clickSheet(top.left + 5, top.bottom + 5);
  await button(page, "Section View").click();
  await page.getByRole("dialog", { name: "Section View" }).waitFor();
  const axis = [top.left + 50, top.bottom + 30];
  await moveTo(axis[0] + 0.4, axis[1] - 0.3);
  await sheet.locator('[data-section-preview] [data-snap="center"]').waitFor({ state: "attached" });
  await clickSheet(axis[0] + 0.4, axis[1] - 0.3);
  await moveTo(130, 135);
  await moveTo(130, 140);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(130, 140);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] [data-layer="HATCH"]').length > 10, undefined, { timeout: 20000 });
  await page.keyboard.press("Escape");

  await page.mouse.click(5, 300);
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await moveTo(310, 180);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(310, 180);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@3"] [data-category]').length > 4);
  await page.mouse.move(5, 300);
  await settled(page);
  const still = await extent('[data-view-name="FRONT@3"] > g');
  check(Math.abs(still.top - still.bottom - 40) < 0.5, `the front view should be 40 high, the shaft over the housing, got ${still.top - still.bottom}`);

  // Settings of the front view: Exploded View, Explosion 1.
  await settingsOf("FRONT@3");
  const exploded = dialog.getByLabel("Exploded View");
  check((await exploded.locator("option").allTextContents()).join(",") === "None,Explosion 1", "Exploded View should offer None and Explosion 1");
  check((await exploded.locator("option:checked").textContent()) === "None", "a new view should show no explosion");
  await exploded.selectOption({ label: "Explosion 1" });
  await shot("settings-exploded-view");
  await dialog.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(
    () => {
      const box = /** @type {SVGGraphicsElement | null} */ (document.querySelector('[data-testid="drawing-sheet"] [data-view-name="FRONT@3"] > g'))?.getBBox();
      return box !== undefined && box.height > 75;
    },
    undefined,
    { timeout: 20000 },
  );
  await page.mouse.move(5, 300);
  await settled(page);
  const lifted = await extent('[data-view-name="FRONT@3"] > g');
  check(Math.abs(lifted.top - lifted.bottom - 80) < 0.5, `the exploded view should be 80 high, the shaft lifted by 50, got ${lifted.top - lifted.bottom}`);
  await shot("exploded-drawing-view");

  // Settings of the section: the shaft Non-Sectioned, drawn whole.
  const hatched = await hatchLines();
  await settingsOf("SECTION@2");
  const list = dialog.getByRole("list", { name: "Non-Sectioned" });
  await list.getByLabel("shaft").check();
  await shot("settings-non-sectioned");
  await dialog.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(
    (before) => {
      const count = document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] [data-layer="HATCH"]').length;
      return count > 0 && count < before;
    },
    hatched,
    { timeout: 20000 },
  );
  await page.mouse.move(5, 300);
  await settled(page);
  check((await hatchLines()) < hatched, "the shaft drawn whole should take its hatching away");
  await shot("section-whole-shaft");
}
