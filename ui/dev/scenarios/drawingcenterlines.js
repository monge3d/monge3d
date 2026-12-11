// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * Centerline gallery on a flange: a block with a boss and four holes on a circle. A 3D
 * centerline on the outline of the boss in the front view; Automatic Centerline on the view from
 * above (a center mark on the boss and on each hole); a full bolt circle through the four holes, a
 * partial circular centerline through three, a symmetrical centerline between two; the bolt circle
 * edited by double-click, the symmetrical one deleted and undone, the sheet exported to SVG.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingcenterlines(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  const cylinder = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ diameter, /** @type {string} */ boolean, /** @type {number} */ id) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", diameter);
    await field(page, "Height", boolean === "unite" ? "30" : "20");
    await typePoint(page, "Specify Point", [String(x), String(y), boolean === "unite" ? "20" : "0"], dialog);
    await dialog.getByLabel("Boolean", { exact: true }).selectOption(boolean);
    await okAndWait(page, `Cylinder (${id})`);
  };
  await cylinder(50, 30, "24", "unite", 2);
  await cylinder(70, 30, "6", "subtract", 3);
  await cylinder(50, 50, "6", "subtract", 4);
  await cylinder(30, 30, "6", "subtract", 5);
  await cylinder(50, 10, "6", "subtract", 6);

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
  const annotationOf = (/** @type {string} */ kind) => sheet.locator(`[data-annotation-kind="${kind}"]`);
  const count = async (/** @type {number} */ expected) => page.waitForFunction((n) => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation]').length === n, expected, { timeout: 15000 });
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };
  const centerline = async (/** @type {string} */ name) => {
    await page.getByTitle("Centerline", { exact: true }).click();
    await menu.getByRole("menuitem", { name, exact: true }).click();
    await page.getByRole("dialog", { name }).waitFor();
  };

  // A front view and, first angle, the view from above below it.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await moveTo(150, 215);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 215);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await moveTo(150, 115);
  await page.waitForTimeout(400);
  await moveTo(150, 120);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 120);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"] [data-category]').length > 4);
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  const front = await extent('[data-view-name="FRONT@1"] > g');
  const top = await extent('[data-view-type="projected"] > g');
  const s = (top.right - top.left) / 100;
  const centre = [(top.left + top.right) / 2, (top.bottom + top.top) / 2];
  /** A point on the circle of the hole at `angle` degrees about the centre, picked off its axes. */
  const hole = (/** @type {number} */ angle) => {
    const a = (angle * Math.PI) / 180;
    return [centre[0] + 20 * s * Math.cos(a) + 3 * s * Math.SQRT1_2, centre[1] + 20 * s * Math.sin(a) + 3 * s * Math.SQRT1_2];
  };

  // 3D Centerline: an outline of the boss seen from the side.
  await centerline("3D Centerline");
  await shot("menu-dialog");
  await clickSheet(front.left + 62 * s, front.bottom + 35 * s);
  await count(1);
  await closeDialog();
  const axis = await extent('[data-annotation-kind="centerline3d"]');
  check(axis.top > front.top + 2 && axis.bottom < front.bottom + 20 * s - 2, `the 3D centerline should run past the boss at both ends (${JSON.stringify(axis)}, view ${JSON.stringify(front)})`);
  check(Math.abs((axis.left + axis.right) / 2 - (front.left + 50 * s)) < 0.5, "the 3D centerline should be on the axis of the boss");

  // Automatic Centerline on the view from above: the boss and the four holes.
  const corner = await at(top.left + 4 * s, top.bottom + 4 * s);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.click(corner.x, corner.y, { button: "right" });
  await menu.getByRole("menuitem", { name: "Automatic Centerline" }).click();
  await count(6);
  check((await annotationOf("centerMark").count()) === 5, "Automatic Centerline should mark the boss and the four holes");
  await page.mouse.move(5, 300);

  // Bolt Circle through the four holes, counterclockwise from the right; Create.
  await centerline("Bolt Circle Centerline");
  for (const angle of [0, 90, 180, 270]) {
    await clickSheet(...hole(angle));
  }
  await dialog.locator("[data-centres]").getByText("4 selected").waitFor();
  await dialog.locator("[data-create-centerline]").click();
  await count(7);
  await closeDialog();
  check((await annotationOf("boltCircle").locator('[data-item="line"]').count()) === 8, "the bolt circle should cross each hole with a radial line");

  // Double-click the bolt circle: a longer extension.
  const before = await extent('[data-annotation-kind="boltCircle"]');
  // On the pitch circle between two holes, clear of the other centre lines.
  const onCircle = await at(centre[0] + 20 * s * Math.cos(Math.PI / 4), centre[1] - 20 * s * Math.sin(Math.PI / 4));
  await page.mouse.move(onCircle.x, onCircle.y);
  await page.mouse.dblclick(onCircle.x, onCircle.y);
  await page.getByRole("dialog", { name: "Bolt Circle Centerline" }).waitFor();
  await dialog.getByLabel("Extension").fill("8");
  await button(page, "OK").click();
  await page.waitForFunction(
    (width) => {
      const node = /** @type {SVGGraphicsElement | null} */ (document.querySelector('[data-testid="drawing-sheet"] [data-annotation-kind="boltCircle"]'));
      return node !== null && node.getBBox().width > width + 5;
    },
    before.right - before.left,
  );
  await page.mouse.move(5, 300);

  // Circular Centerline, partial: three holes, from the right over the top to the left.
  await centerline("Circular Centerline");
  await dialog.getByLabel("Full Circle").uncheck();
  for (const angle of [0, 90, 180]) {
    await clickSheet(...hole(angle));
  }
  await dialog.locator("[data-create-centerline]").click();
  await count(8);
  await closeDialog();

  // Symmetrical Centerline from the left hole to the right one.
  await centerline("Symmetrical Centerline");
  await clickSheet(...hole(180));
  await dialog.locator("[data-first-object]").getByText(/^Point in/).waitFor();
  await clickSheet(...hole(0));
  await count(9);
  await closeDialog();
  check((await annotationOf("symmetricalCenterline").locator('[data-item="line"]').count()) >= 6, "the symmetrical centerline should have its two strokes at each end");
  for (const title of ["3D Centerline", "Bolt Circle Centerline", "Circular Centerline", "Symmetrical Centerline"]) {
    check((await navigator.getByRole("treeitem", { name: new RegExp(`^${title}`) }).count()) === 1, `the Part Navigator should list the ${title}`);
  }
  await page.waitForTimeout(300);
  await shot("centerlines");

  // Delete the symmetrical centerline, then undo.
  await annotationOf("symmetricalCenterline").locator("[data-hit]").first().click({ force: true });
  await page.keyboard.press("Delete");
  await count(8);
  await page.keyboard.press("Control+z");
  await count(9);
  await page.mouse.move(5, 300);
  await page.waitForTimeout(400);
  await shot("edited");

  // The SVG export draws the centre lines in a chain line.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  // Chain lines have four dash values: 20 of the five center marks, 2 of the 3D centerline, 9 of the bolt circle, 1 arc, 2 of the symmetry line.
  const chains = (content.match(/stroke-dasharray="[\d.]+ [\d.]+ [\d.]+ [\d.]+"/g) ?? []).length;
  check(chains >= 34, `the SVG should draw the centre lines in a chain line (${chains})`);
  check(content.includes("<circle") || content.includes("<path"), "the SVG should draw the bolt circle");
}
