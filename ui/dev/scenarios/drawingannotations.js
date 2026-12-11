// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * The Annotation group of Drafting on a drilled block: tolerances on dimensions (a fit H7 with its
 * deviations, a bilateral one), a note on the sheet and one with a leader to the hole, feature
 * control frames attached to a dimension and on a leader, datum feature symbols, a surface finish,
 * a weld symbol, a centre mark and a 2D centreline; a note dragged and edited, one deleted and
 * undone, and the sheet exported to SVG with every symbol.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingannotations(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "24");
  await field(page, "Height", "40");
  await typePoint(page, "Specify Point", ["50", "30", null], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await okAndWait(page, "Cylinder (2)");

  await newFile(page, "A3 - Size", "Drawing");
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
  const dimensionOf = (/** @type {string} */ type) => sheet.locator(`[data-dimension-type="${type}"]`);
  const annotations = sheet.locator("[data-annotation]");
  const annotationOf = (/** @type {string} */ kind) => sheet.locator(`[data-annotation-kind="${kind}"]`);
  const count = async (/** @type {number} */ expected) => page.waitForFunction((n) => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation]').length === n, expected, { timeout: 15000 });
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };

  // A front view and, first angle, the view from above below it.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await moveTo(150, 205);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 205);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await moveTo(150, 105);
  await page.waitForTimeout(400);
  await moveTo(150, 110);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 110);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"] [data-category]').length > 4);
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  const front = await extent('[data-view-name="FRONT@1"] > g');
  const top = await extent('[data-view-type="projected"] > g');
  const across = (top.bottom + top.top) / 2;
  const centre = [(top.left + top.right) / 2, across];

  // Two dimensions: the hole and the length.
  await button(page, "Quick").click();
  await page.getByRole("dialog", { name: "Quick Dimension" }).waitFor();
  await clickSheet(centre[0] + 12, centre[1]);
  await moveTo(centre[0] + 30, centre[1] + 20);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await clickSheet(centre[0] + 30, centre[1] + 20);
  await dimensionOf("diameter").waitFor({ state: "attached" });
  const middle = (front.left + front.right) / 2;
  await clickSheet(middle + 10, front.top);
  await moveTo(middle, front.top + 14);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await clickSheet(middle, front.top + 14);
  await dimensionOf("horizontal").waitFor({ state: "attached" });
  await closeDialog();

  // Right-click the diameter > Tolerance > Limits and Fits: H7 with its deviations.
  await dimensionOf("diameter").locator("[data-dimension-text]").click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Tolerance/ }).hover();
  await shot("tolerance-menu");
  await page.getByRole("menuitem", { name: "Limits and Fits" }).click();
  await page.getByRole("dialog", { name: "Edit Dimension" }).waitFor();
  await dialog.getByLabel("Fit Class").fill("H7");
  await dialog.getByLabel("Fit Display").selectOption("classDeviations");
  await shot("tolerance-dialog");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelector('[data-dimension-type="diameter"]')?.getAttribute("data-text") === "Ø24H7");
  const parts = await dimensionOf("diameter").locator("[data-dimension-part]").allTextContents();
  check(parts.join(" ") === "+0.021 0", `the fit H7 of 24 should read +0.021 / 0, got ${parts.join(" / ")}`);

  // The length: Bilateral +0.1 / -0.05.
  await dimensionOf("horizontal").locator("[data-dimension-text]").click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Tolerance/ }).hover();
  await page.getByRole("menuitem", { name: "Bilateral", exact: true }).click();
  await field(page, "Upper", "0.1");
  await field(page, "Lower", "-0.05");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelectorAll('[data-dimension-type="horizontal"] [data-dimension-part]').length === 2);
  await page.mouse.move(5, 300);
  await shot("tolerances");

  // A note on the sheet, and one with a leader to the hole. The first is placed on the right half, which the Note dialog does not cover.
  await button(page, "Note").click();
  await page.getByRole("dialog", { name: "Note" }).waitFor();
  await dialog.getByLabel("Note text").fill("NOTES\n1. BREAK SHARP EDGES\n2. GENERAL TOLERANCES ISO 2768-mK");
  await moveTo(250, 120);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await shot("note-preview");
  await clickSheet(250, 120);
  await count(1);
  await dialog.getByLabel("Note text").fill("THRU ALL");
  await clickSheet(centre[0] - 12, centre[1]);
  await page.locator("[data-leaders='1']").waitFor();
  await moveTo(top.right + 15, top.top + 6);
  await sheet.locator("[data-annotation-preview] [data-item='arrow']").first().waitFor({ state: "attached" });
  await clickSheet(top.right + 15, top.top + 6);
  await count(2);
  await closeDialog();

  // Feature control frames: one attached under the diameter, one on a leader to the top edge of the front view.
  await button(page, "Feature Control Frame").click();
  await page.getByRole("dialog", { name: "Feature Control Frame" }).waitFor();
  await dialog.getByLabel("Characteristic").selectOption("position");
  await dialog.getByLabel("Tolerance Zone Shape").selectOption("diameter");
  await field(page, "Tolerance", "0.05");
  await dialog.getByLabel("Material Condition").selectOption("M");
  await dialog.getByLabel("Primary Datum", { exact: true }).fill("A");
  await dialog.getByLabel("Secondary Datum", { exact: true }).fill("B");
  await dimensionOf("diameter").locator("[data-dimension-text]").click();
  await count(3);
  await dialog.getByLabel("Characteristic").selectOption("flatness");
  await dialog.getByLabel("Tolerance Zone Shape").selectOption("");
  await field(page, "Tolerance", "0.02");
  await dialog.getByLabel("Material Condition").selectOption("");
  await clickSheet(front.left + 20, front.top);
  await moveTo(front.left + 5, front.top + 22);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await clickSheet(front.left + 5, front.top + 22);
  await count(4);
  await closeDialog();

  // Datum feature symbols: A on the bottom edge of the front view, B on the left edge of the top view.
  await button(page, "Datum Feature Symbol").click();
  await page.getByRole("dialog", { name: "Datum Feature Symbol" }).waitFor();
  await field(page, "Letter", "A");
  await clickSheet(middle + 25, front.bottom);
  await moveTo(middle + 25, front.bottom - 12);
  await sheet.locator("[data-annotation-preview] [data-item='fill']").first().waitFor({ state: "attached" });
  await clickSheet(middle + 25, front.bottom - 12);
  await count(5);
  await field(page, "Letter", "B");
  await clickSheet(top.left, across + 10);
  await clickSheet(top.left - 14, across + 10);
  await count(6);
  await closeDialog();

  // A surface finish on a leader to the right edge of the front view.
  await button(page, "Surface Finish Symbol").click();
  await page.getByRole("dialog", { name: "Surface Finish Symbol" }).waitFor();
  await field(page, "Ra (µm)", "1.6");
  await dialog.getByLabel("Lay Direction").selectOption("perpendicular");
  await clickSheet(front.right, (front.top + front.bottom) / 2);
  await clickSheet(front.right + 18, front.top + 8);
  await count(7);
  await closeDialog();

  // A weld symbol on the sheet: the joint, then the reference line.
  await button(page, "Weld Symbol").click();
  await page.getByRole("dialog", { name: "Weld Symbol" }).waitFor();
  await field(page, "Length", "100");
  await dialog.getByLabel("Field Weld").check();
  await dialog.getByLabel("All Around").check();
  await field(page, "Process (Tail)", "111");
  await clickSheet(260, 160);
  await moveTo(272, 175);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await clickSheet(272, 175);
  await count(8);
  await shot("weld-symbol");
  await closeDialog();

  // A centre mark on the hole, a centreline between the sides of the top view.
  await page.getByTitle("Centerline", { exact: true }).click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Center Mark", exact: true }).click();
  await page.getByRole("dialog", { name: "Center Mark" }).waitFor();
  await moveTo(centre[0] + 12, centre[1]);
  await sheet.locator('[data-annotation-command] [data-pick="curve"]').waitFor({ state: "attached" });
  await clickSheet(centre[0] + 12, centre[1]);
  await count(9);
  await closeDialog();
  await page.getByTitle("Centerline", { exact: true }).click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "2D Centerline", exact: true }).click();
  await page.getByRole("dialog", { name: "2D Centerline" }).waitFor();
  await clickSheet(front.left, (front.top + front.bottom) / 2 + 5);
  await dialog.locator("[data-first-object]").getByText(/^Line in/).waitFor();
  await clickSheet(front.right, (front.top + front.bottom) / 2 - 5);
  await count(10);
  await closeDialog();
  check((await annotationOf("centerMark").locator("[data-item]").count()) === 4, "the centre mark should be four chain lines from the centre");
  await shot("all-annotations");

  // Drag the sheet note, then edit it by a double-click.
  const note = annotationOf("note").first();
  const before = await note.boundingBox();
  const step = (await at(1, 0)).x - (await at(0, 0)).x;
  const from = { x: (before?.x ?? 0) + 10, y: (before?.y ?? 0) + 4 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 15 * step, from.y + 5 * step, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await settled(page);
  const after = await annotationOf("note").first().boundingBox();
  check(Boolean(before && after && after.x - before.x > 10), "the note should have moved right");
  await annotationOf("note").first().dblclick({ position: { x: 10, y: 4 } });
  await page.getByRole("dialog", { name: "Note" }).waitFor();
  await dialog.getByLabel("Note text").fill("NOTES\n1. BREAK SHARP EDGES 0.5 x 45°\n2. GENERAL TOLERANCES ISO 2768-mK");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Note" }).waitFor({ state: "detached" });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-annotation-kind="note"] text')].some((t) => t.textContent?.includes("45°")));
  check((await navigator.getByRole("treeitem", { name: /^Note "NOTES"/ }).count()) === 1, "the Part Navigator should list the note");
  check((await navigator.getByRole("treeitem", { name: /^Feature Control Frame/ }).count()) === 2, "the Part Navigator should list both frames");

  // Delete the weld, then undo.
  await annotationOf("weld").locator("[data-hit]").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("Delete");
  await count(9);
  await page.keyboard.press("Control+z");
  await count(10);
  await page.mouse.move(5, 300);
  await page.waitForTimeout(400);
  await shot("edited");

  // The SVG export holds what the sheet shows.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  for (const text of ["NOTES", "Ra 1.6", "+0.021", "Ø0.05", "111", "THRU ALL"]) check(content.includes(text), `the SVG should hold ${text}`);
  check(content.includes("stroke-dasharray=\"6 0.75 0.125 0.75\""), "the SVG should draw centre lines in the chain line type");
  check((await annotations.count()) === 10, "ten annotations should be on the sheet");
}
