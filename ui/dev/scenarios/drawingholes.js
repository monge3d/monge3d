// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, dialogAside, field, file, more, newFile, okAndWait, settled, tab, typePoint } from "./helpers.js";

/**
 * Hole and Thread Callout and Hole Table on a plate 160 x 100 x 25: a simple through hole, a blind
 * one, a counterbore, a countersink, an M10 threaded hole, four holes of one feature and a through
 * hole countersunk from both faces, chamfered at both ends. The
 * drawing has a top view and a section through the row of five; each hole is called out in the top
 * view, the blind one also from the side in the section; the hole table lists the nine holes from
 * the corner of the plate, its origin shown on the view by X and Y axes, its labels on leaders; the origin
 * moved to the centre of a hole through Edit; the table dragged, its labels staying on the view, and undone; a
 * callout made by one click inside its hole; a callout deleted and undone; the sheet exported to SVG. The border
 * is centred on the sheet, no graduation outside it.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingholes(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "160");
  await field(page, "Width (YC)", "100");
  await field(page, "Height (ZC)", "25");
  await okAndWait(page, "Block (1)");
  const points = [
    [20, 80],
    [50, 80],
    [80, 80],
    [110, 80],
    [140, 80],
    [30, 20],
    [60, 20],
    [30, 45],
    [60, 45],
    [110, 30],
    [110, 30, 0],
  ];
  for (const [index, [x, y, z = 25]] of points.entries()) {
    await tab(page, "Curve");
    await button(page, "Point").click();
    await typePoint(page, "Specify Point", [x, y, z]);
    await okAndWait(page, `Point (${index + 2})`);
  }
  await tab(page, "Home");

  let next = 13;
  const drill = async (/** @type {number[]} */ at, /** @type {(d: import("playwright").Locator) => Promise<void>} */ fill, /** @type {string} */ name) => {
    await page.keyboard.press("Escape");
    for (const [k, index] of at.entries()) await row(`Point (${index + 2})`).click({ modifiers: k === 0 ? [] : ["Control"] });
    await button(page, "Hole").click();
    await dialog.getByText(`Specify Point (${at.length})`).waitFor();
    await fill(dialog);
    await okAndWait(page, `${name} (${next})`);
    next++;
  };
  await drill([0], async (d) => {
    await field(page, "Diameter", "8.5");
    await d.getByLabel("Depth Limit").selectOption("throughBody");
  }, "Simple Hole");
  await drill([1], async (d) => {
    await field(page, "Diameter", "10");
    await d.getByLabel("Depth Limit").selectOption("value");
    await field(page, "Depth", "12");
  }, "Simple Hole");
  await drill([2], async (d) => {
    await d.getByLabel("Form", { exact: true }).selectOption("counterbored");
    await field(page, "Diameter", "9");
    await field(page, "C-Bore Diameter", "15");
    await field(page, "C-Bore Depth", "8");
    await d.getByLabel("Depth Limit").selectOption("throughBody");
  }, "Counterbored Hole");
  await drill([3], async (d) => {
    await d.getByLabel("Form", { exact: true }).selectOption("countersunk");
    await field(page, "Diameter", "9");
    await field(page, "C-Sink Diameter", "16");
    await field(page, "C-Sink Angle", "90");
    await d.getByLabel("Depth Limit").selectOption("throughBody");
  }, "Countersunk Hole");
  await drill([4], async (d) => {
    await d.getByLabel("Type", { exact: true }).selectOption("threaded");
    await d.getByLabel("Size", { exact: true }).selectOption("M10");
    await d.getByLabel("Thread Depth").selectOption("custom");
    await field(page, "Depth of Thread", "15");
    await d.getByLabel("Depth Limit").selectOption("value");
    await field(page, "Depth", "18");
  }, "Threaded Hole");
  await drill([5, 6, 7, 8], async (d) => {
    await d.getByLabel("Type", { exact: true }).selectOption("general");
    await d.getByLabel("Form", { exact: true }).selectOption("simple");
    await field(page, "Diameter", "6.6");
    await d.getByLabel("Depth Limit").selectOption("throughBody");
  }, "Simple Hole");
  // Chamfered at both ends: countersunk through from the top, then countersunk again from the bottom face.
  await drill([9], async (d) => {
    await d.getByLabel("Form", { exact: true }).selectOption("countersunk");
    await field(page, "Diameter", "10");
    await field(page, "C-Sink Diameter", "12");
    await field(page, "C-Sink Angle", "90");
    await d.getByLabel("Depth Limit").selectOption("throughBody");
  }, "Countersunk Hole");
  await drill([10], async (d) => {
    await d.getByLabel("Form", { exact: true }).selectOption("countersunk");
    await field(page, "Diameter", "10");
    await field(page, "C-Sink Diameter", "12");
    await field(page, "C-Sink Angle", "90");
    await d.getByLabel("Depth Limit").selectOption("value");
    await field(page, "Depth", "4");
    await field(page, "Tip Angle", "0");
  }, "Countersunk Hole");
  await shot("plate");

  await newFile(page, "A3 - Size", "Drawing");
  await sheet.waitFor();
  // The frame (its first item) centred on the sheet, 10 from every edge.
  await sheet.locator('g[aria-label="Frame"] > *').first().waitFor({ state: "attached" });
  const frameBox = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="drawing-sheet"]');
    const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
    const box = /** @type {SVGGraphicsElement} */ (document.querySelector('[data-testid="drawing-sheet"] g[aria-label="Frame"] > :first-child')).getBBox();
    return { left: box.x, right: box.x + box.width, bottom: height - box.y - box.height, top: height - box.y };
  });
  check(Math.abs(frameBox.left - 10) < 0.1 && Math.abs(frameBox.left - (420 - frameBox.right)) < 0.1 && Math.abs(frameBox.bottom - (297 - frameBox.top)) < 0.1, `the border should be centred on the sheet, got ${JSON.stringify(frameBox)}`);
  await shot("sheet-border");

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
  const callouts = sheet.locator('[data-annotation-kind="holeCallout"]');
  const count = async (/** @type {string} */ kind, /** @type {number} */ expected) =>
    page.waitForFunction(([k, n]) => document.querySelectorAll(`[data-testid="drawing-sheet"] [data-annotation-kind="${k}"]`).length === n, [kind, expected], { timeout: 20000 });
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };
  const zoomOn = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ steps) => {
    await moveTo(x, y);
    for (let index = 0; index < steps; index++) await page.mouse.wheel(0, -120);
    await page.waitForTimeout(400);
  };

  // The top view centred at (150, 200): the plate spans x 70 to 230 and y 150 to 250 of the sheet.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(150, 200);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 200);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="TOP@1"] [data-category]').length > 4);
  const top = await extent('[data-view-name="TOP@1"] > g');
  check(Math.abs(top.right - top.left - 160) < 0.5 && Math.abs(top.top - top.bottom - 100) < 0.5, `the top view should be 160 x 100, got ${top.right - top.left} x ${top.top - top.bottom}`);
  const sheetOf = (/** @type {number} */ x, /** @type {number} */ y) => [top.left + x, top.bottom + y];

  // SECTION A-A through the row of five, below the top view.
  await page.mouse.click(5, 300);
  await clickSheet(top.left + 5, top.bottom + 5);
  await button(page, "Section View").click();
  await page.getByRole("dialog", { name: "Section View" }).waitFor();
  await dialog.locator("[data-parent-view]").getByText("TOP@1").waitFor();
  const cbore = sheetOf(80, 80);
  await moveTo(cbore[0] + 0.3, cbore[1] - 0.2);
  await sheet.locator('[data-section-preview] [data-snap="center"]').waitFor({ state: "attached" });
  await clickSheet(cbore[0] + 0.3, cbore[1] - 0.2);
  await moveTo(150, 100);
  await moveTo(150, 105);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 105);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] [data-layer="HATCH"]').length > 10, undefined, { timeout: 20000 });
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);
  const section = await extent('[data-view-type="section"] > g');

  // Hole and Thread Callout: a pick on the circle of each hole, then a click for the text.
  await button(page, "Hole and Thread Callout").click();
  await page.getByRole("dialog", { name: "Hole and Thread Callout" }).waitFor();
  await dialogAside(page, "Hole and Thread Callout");
  const callout = async (/** @type {number[]} */ hole, /** @type {number} */ radius, /** @type {number[]} */ text, /** @type {number} */ n) => {
    const [x, y] = sheetOf(hole[0], hole[1]);
    // The curves of the views are fetched again after each callout: the pick waits for them, moved again until it shows.
    const pickMark = sheet.locator('[data-annotation-command] [data-pick="curve"]');
    for (let attempt = 0; attempt < 6; attempt++) {
      await moveTo(x + radius, y);
      if (await pickMark.waitFor({ state: "attached", timeout: 5000 }).then(() => true, () => false)) break;
      await page.mouse.move(5, 300);
    }
    await pickMark.waitFor({ state: "attached" });
    await clickSheet(x + radius, y);
    await page.locator("[data-leaders='1']").waitFor();
    await moveTo(text[0], text[1]);
    await sheet.locator("[data-annotation-preview] [data-item='arrow']").first().waitFor({ state: "attached" });
    if (n === 2) await shot("callout-preview");
    await clickSheet(text[0], text[1]);
    await count("holeCallout", n);
    await page.locator("[data-leaders='0']").waitFor();
  };
  // Clear of the dialog, which covers the upper left of the sheet.
  await callout([20, 80], 4.25, [88, 284], 1);
  // The blind hole by one click inside it, away from its circle and its centre, zoomed so neither is within reach.
  {
    const [x, y] = sheetOf(50, 80);
    await zoomOn(x, y, 5);
    const pickMark = sheet.locator('[data-annotation-command] [data-pick="curve"]');
    for (let attempt = 0; attempt < 6; attempt++) {
      await moveTo(x + 2.5, y + 0.3);
      if (await pickMark.waitFor({ state: "attached", timeout: 5000 }).then(() => true, () => false)) break;
      await page.mouse.move(5, 300);
    }
    await clickSheet(x + 2.5, y + 0.3);
    await page.locator("[data-leaders='1']").waitFor();
    await button(page, "Fit sheet").click();
    await moveTo(118, 270);
    await sheet.locator("[data-annotation-preview] [data-item='arrow']").first().waitFor({ state: "attached" });
    await shot("callout-preview");
    await clickSheet(118, 270);
    await count("holeCallout", 2);
    await page.locator("[data-leaders='0']").waitFor();
  }
  await callout([80, 80], 7.5, [140, 284], 3);
  await callout([110, 80], 8, [178, 270], 4);
  await callout([140, 80], 4.25, [204, 284], 5);
  await callout([30, 45], 3.3, [26, 186], 6);
  await callout([110, 30], 6, [246, 168], 7);
  // From the side: the outline of the blind hole in the section.
  // Seen from behind the cut, the plate's top face is the lower edge of the section: the wall runs 12 up from it.
  const wall = [section.left + 50 - 5, section.top - 25 + 5];
  const picked = sheet.locator('[data-annotation-command] [data-pick="curve"]');
  for (const dx of [0, 0.4, -0.4, 0.8, -0.8, 1.2]) {
    await moveTo(wall[0] + dx, wall[1]);
    await page.waitForTimeout(300);
    if ((await picked.count()) > 0) {
      wall[0] += dx;
      break;
    }
  }
  await picked.waitFor({ state: "attached" });
  await clickSheet(wall[0], wall[1]);
  await page.locator("[data-leaders='1']").waitFor();
  await moveTo(section.left - 30, section.bottom - 12);
  await sheet.locator("[data-annotation-preview] [data-item='arrow']").first().waitFor({ state: "attached" });
  await clickSheet(section.left - 30, section.bottom - 12);
  await count("holeCallout", 8);
  await page.locator("[data-leaders='0']").waitFor();
  // A click on an edge that is not a hole is refused, saying so.
  await moveTo(top.left + 80, top.bottom);
  await picked.waitFor({ state: "attached" });
  await clickSheet(top.left + 80, top.bottom);
  await clickSheet(40, 40);
  await dialog.getByText("the curve picked is not the edge or outline of a cylindrical hole").waitFor();
  await closeDialog();
  const lines = await callouts.evaluateAll((all) => all.map((g) => [...g.querySelectorAll("text")].map((t) => t.textContent).join("|")));
  for (const expected of ["Ø8.5 THRU", "Ø10|12", "Ø9 THRU|Ø15|8", "Ø9 THRU|Ø16 × 90°", "M10|15|Ø8.5|18", "4 × Ø6.6 THRU", "Ø10 THRU|Ø12 × 90°|Ø12 × 90° FAR SIDE"]) {
    check(lines.some((text) => text.includes(expected)), `a callout should read ${expected}, got ${lines.join(" / ")}`);
  }
  await shot("callouts");
  await zoomOn(140, 262, 4);
  await shot("callouts-zoomed");
  await button(page, "Fit sheet").click();
  // The hole chamfered at both ends: its bore and the rim of its chamfer, two circles, and its callout.
  const chamfered = sheetOf(110, 30);
  await zoomOn(chamfered[0] + 30, chamfered[1] - 5, 4);
  await shot("chamfered-zoomed");
  await button(page, "Fit sheet").click();
  // ISO 6410: the M10 thread, a thin three-quarter circle in the top view, thin root lines and a thick end in the section.
  const threaded = sheetOf(140, 80);
  check((await sheet.locator('[data-view-name="TOP@1"] path, [data-view-name="TOP@1"] circle').count()) > 0, "the top view should draw its curves");
  await zoomOn(threaded[0], threaded[1], 6);
  await shot("thread-top-zoomed");
  await button(page, "Fit sheet").click();
  await zoomOn(section.left + 140, (section.top + section.bottom) / 2, 6);
  await shot("thread-section-zoomed");
  await button(page, "Fit sheet").click();

  // Hole Table: the origin at the lower left corner of the plate, the table on the title block.
  await button(page, "Hole Table").click();
  await page.getByRole("dialog", { name: "Hole Table" }).waitFor();
  await moveTo(top.left + 0.4, top.bottom + 0.3);
  await sheet.locator('[data-annotation-command] [data-pick="end"]').waitFor({ state: "attached" });
  await shot("table-origin");
  await clickSheet(top.left + 0.4, top.bottom + 0.3);
  await count("holeTable", 1);
  await closeDialog();
  const table = sheet.locator('[data-annotation-kind="holeTable"]');
  const texts = await table.locator("text").allTextContents();
  for (const expected of ["HOLE", "DESCRIPTION", "A1", "A4", "B1", "F1", "140", "Ø6.6 THRU"]) check(texts.includes(expected), `the hole table should hold ${expected}`);
  check(texts.filter((text) => /^[A-G][1-4]$/.test(text)).length === 20, "every hole should be labelled in the table and in the view");
  check(texts.includes("Ø12 × 90° FAR SIDE"), "the hole table should describe the exit chamfer");
  // In the view: the origin by its circle and its X and Y axes, arrowed, and each label on a leader arrowed to its hole.
  const inView = table.locator("[data-in-view]");
  const viewTexts = await inView.locator("text").allTextContents();
  check(viewTexts.includes("X") && viewTexts.includes("Y"), `the origin should be named on the view, got ${viewTexts.join(" ")}`);
  const arrows = await inView.locator("[data-item='arrow']").count();
  check(arrows === 2 + 10, `the origin axes and the ten labels should be arrowed, got ${arrows} arrows`);
  const origin = await extent('[data-annotation-kind="holeTable"] [data-in-view] circle');
  check(Math.abs((origin.left + origin.right) / 2 - top.left) < 0.3 && Math.abs((origin.bottom + origin.top) / 2 - top.bottom) < 0.3, "the origin should be shown at the corner of the plate");
  check((await navigator.getByRole("treeitem", { name: /^Hole Table/ }).count()) === 1, "the Part Navigator should list the hole table");
  check((await navigator.getByRole("treeitem", { name: /^Hole and Thread Callout/ }).count()) === 8, "the Part Navigator should list the eight callouts");
  await shot("table");
  await zoomOn(355, 105, 4);
  await shot("table-zoomed");
  await button(page, "Fit sheet").click();
  await zoomOn(top.left + 25, top.bottom + 25, 4);
  await shot("origin-labels-zoomed");
  await button(page, "Fit sheet").click();

  // Edit: the origin picked again, the centre of the simple hole at (20, 80); the X and Y follow it.
  await table.locator("[data-hit]").dblclick({ position: { x: 20, y: 5 } });
  await page.getByRole("dialog", { name: "Hole Table" }).locator("[data-hole-table-origin='kept']").waitFor();
  // The table is dragged with its dialog open, as the dialog says.
  const editBox = await table.locator("[data-hit]").boundingBox();
  if (editBox) {
    const mm = (await at(1, 0)).x - (await at(0, 0)).x;
    await page.mouse.move(editBox.x + 20, editBox.y + 10);
    await page.mouse.down();
    await page.mouse.move(editBox.x + 20 - 15 * mm, editBox.y + 10, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction((x0) => {
      const hit = document.querySelector('[data-testid="drawing-sheet"] [data-annotation-kind="holeTable"] [data-hit]');
      return hit !== null && hit.getBoundingClientRect().x < x0 - 5;
    }, editBox.x, { timeout: 20000 });
  }
  check((await page.getByRole("dialog", { name: "Hole Table" }).count()) === 1, "the dialog should stay open through the drag");
  await dialogAside(page, "Hole Table");
  const simple = sheetOf(20, 80);
  await moveTo(simple[0] + 0.2, simple[1] + 0.1);
  await sheet.locator('[data-annotation-command] [data-pick="center"]').waitFor({ state: "attached" });
  await clickSheet(simple[0] + 0.2, simple[1] + 0.1);
  await dialog.locator("[data-hole-table-origin='picked']").waitFor();
  await shot("table-edit-origin");
  await dialog.getByRole("button", { name: "OK", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="holeTable"] text')].some((t) => t.textContent === "-35"), undefined, { timeout: 20000 });
  const moved0 = await extent('[data-annotation-kind="holeTable"] [data-in-view] circle');
  check(Math.abs((moved0.left + moved0.right) / 2 - simple[0]) < 0.3 && Math.abs((moved0.bottom + moved0.top) / 2 - simple[1]) < 0.3, "the origin should be shown on the simple hole");
  await shot("table-origin-changed");
  await page.mouse.move(5, 300);

  // The table dragged up by 20, then the move undone.
  const before = await table.locator("[data-hit]").boundingBox();
  const step = (await at(1, 0)).x - (await at(0, 0)).x;
  const labelsBefore = await table.locator("[data-in-view]").boundingBox();
  if (before) {
    const from = { x: before.x + 20, y: before.y + 10 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 10 * step, from.y - 20 * step, { steps: 6 });
    // Mid-drag: the grid follows the cursor, the labels and the origin stay on the view.
    const labelsDuring = await table.locator("[data-in-view]").boundingBox();
    check(Boolean(labelsBefore && labelsDuring && Math.abs(labelsBefore.x - labelsDuring.x) < 0.5 && Math.abs(labelsBefore.y - labelsDuring.y) < 0.5), "the labels should stay put while the table is dragged");
    await shot("table-dragging");
    await page.mouse.up();
    await page.waitForTimeout(600);
    await settled(page);
  }
  const moved = await table.locator("[data-hit]").boundingBox();
  check(Boolean(before && moved && before.y - moved.y > 10), "the table should have moved up");
  await shot("table-moved");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(600);

  // Delete a callout and bring it back.
  await callouts.first().locator("[data-hit]").click({ position: { x: 3, y: 3 } });
  await page.keyboard.press("Delete");
  await count("holeCallout", 7);
  await page.keyboard.press("Control+z");
  await count("holeCallout", 8);

  // The SVG export holds the callouts and the table.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  for (const text of [">HOLE<", ">DESCRIPTION<", ">A1<", ">4 × Ø6.6 THRU<", ">M10<", ">Ø9 THRU<", "× 90°"]) check(content.includes(text), `the SVG should hold ${text}`);
  // The file carries the physical ISO widths, never the widths of the screen.
  check(!content.includes("vector-effect"), "the SVG should hold no screen-only stroke");
  check(/stroke-width="0\.(25|35|5|7)0*"/.test(content), "the SVG should carry the physical ISO widths");
  await page.mouse.move(5, 300);
  await shot("exported");

  // On screen, the widths of the display, whatever the zoom: a visible curve of the top view thick (2 px), a callout thin (1 px).
  const screenWidths = () =>
    page.evaluate(() => {
      const svg = /** @type {SVGSVGElement} */ (document.querySelector('[data-testid="drawing-sheet"] svg'));
      const scale = svg.getScreenCTM()?.a ?? 0;
      const of = (/** @type {string} */ query) => Number(document.querySelector(`[data-testid="drawing-sheet"] ${query}`)?.getAttribute("stroke-width")) * scale;
      return { curve: of('[data-view-name="TOP@1"] [data-category="visibleSharp"]'), callout: of('[data-annotation-kind="holeCallout"] [stroke-width]'), scale };
    });
  await button(page, "Fit sheet").click();
  await page.waitForTimeout(400);
  const fit = await screenWidths();
  await shot("widths-fit");
  await zoomOn(top.left + 20, top.bottom + 80, 8);
  const zoomed = await screenWidths();
  await shot("widths-zoomed");
  check(zoomed.scale > 3 * fit.scale, `the sheet should be zoomed in, got ${fit.scale} then ${zoomed.scale} px/mm`);
  for (const [name, expected] of [["curve", 2], ["callout", 1]]) {
    const key = /** @type {"curve" | "callout"} */ (name);
    check(Math.abs(fit[key] - expected) < 0.05 && Math.abs(zoomed[key] - expected) < 0.05, `a ${name} should be ${expected} px wide at any zoom, got ${fit[key]} then ${zoomed[key]}`);
  }
  await button(page, "Fit sheet").click();

  // The through hole cut lengthwise in the section, two walls 8.5 apart: a click between them, nearer the left
  // one and zoomed so that neither is within reach, picks the hole and puts the leader on that wall.
  await button(page, "Hole and Thread Callout").click();
  await page.getByRole("dialog", { name: "Hole and Thread Callout" }).waitFor();
  const between = [section.left + 20 - 1.5, section.top - 12.5];
  await zoomOn(between[0], between[1], 5);
  const wallMark = sheet.locator('[data-annotation-command] [data-pick="curve"]');
  for (let attempt = 0; attempt < 6; attempt++) {
    await moveTo(between[0], between[1]);
    if (await wallMark.waitFor({ state: "attached", timeout: 5000 }).then(() => true, () => false)) break;
    await page.mouse.move(5, 300);
  }
  await shot("section-wall-hover");
  await clickSheet(between[0], between[1]);
  await page.locator("[data-leaders='1']").waitFor();
  await button(page, "Fit sheet").click();
  await moveTo(section.left - 20, section.top + 14);
  await sheet.locator("[data-annotation-preview] [data-item='arrow']").first().waitFor({ state: "attached" });
  await clickSheet(section.left - 20, section.top + 14);
  await count("holeCallout", 9);
  await page.locator("[data-leaders='0']").waitFor();
  const throughCount = () => callouts.evaluateAll((all) => all.filter((g) => [...g.querySelectorAll("text")].some((t) => (t.textContent ?? "").includes("Ø8.5 THRU"))).length);
  // The sheet lays its annotations out again after the new one: their texts come back a moment later.
  await page
    .waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="holeCallout"] text')].filter((t) => (t.textContent ?? "").includes("Ø8.5 THRU")).length === 2, null, { timeout: 10000 })
    .catch(() => undefined);
  const throughs = await throughCount();
  check(throughs === 2, `the through hole should be called out from the top and from the section, got ${throughs}`);
  // The arrow ends on the left wall, at x 15.75 of the plate.
  const tip = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="drawing-sheet"]');
    const last = [...(host?.querySelectorAll('[data-annotation-kind="holeCallout"]') ?? [])].at(-1);
    const box = /** @type {SVGGraphicsElement | null | undefined} */ (last?.querySelector("[data-item='arrow']"))?.getBBox();
    return box ? [box.x, box.x + box.width] : null;
  });
  check(Boolean(tip && Math.min(Math.abs(tip[0] - (section.left + 15.75)), Math.abs(tip[1] - (section.left + 15.75))) < 0.3), `the leader should end on the left wall at ${section.left + 15.75}, got ${JSON.stringify(tip)}`);
  await page.mouse.move(5, 300);
  await zoomOn(section.left + 10, section.top - 5, 3);
  await page.mouse.move(5, 300);
  await shot("section-wall-callout");
}
