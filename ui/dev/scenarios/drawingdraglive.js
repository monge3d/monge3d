// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * What is dragged on a drawing sheet is laid out again while the button is held: the dimension line,
 * extension lines and arrows of a length follow its text before the release, a diameter and the
 * frame attached to it follow theirs, and a note keeps its leader on the hole while its text moves.
 * Each drag is one step of undo.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingdraglive(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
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
  /** The extent on the sheet, in millimetres y up, of what `selector` finds, as drawn with the moves of its groups. */
  const extent = async (/** @type {string} */ selector) =>
    page.evaluate((query) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const svg = /** @type {SVGSVGElement} */ (host?.querySelector("svg"));
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const rect = /** @type {Element} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBoundingClientRect();
      const inverse = /** @type {DOMMatrix} */ (svg.getScreenCTM()).inverse();
      const a = Object.assign(svg.createSVGPoint(), { x: rect.left, y: rect.top }).matrixTransform(inverse);
      const b = Object.assign(svg.createSVGPoint(), { x: rect.right, y: rect.bottom }).matrixTransform(inverse);
      return { left: a.x, right: b.x, bottom: height - b.y, top: height - a.y, middle: [(a.x + b.x) / 2, height - (a.y + b.y) / 2] };
    }, selector);
  /** The lines of a dimension, in sheet millimetres y up: its dimension line first, then its extension lines. */
  const linesOf = async (/** @type {string} */ type) =>
    page.evaluate((kind) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      return [...document.querySelectorAll(`[data-dimension-type="${kind}"] > g:first-child > line`)].map((line) => ["x1", "y1", "x2", "y2"].map((name, index) => (index % 2 ? height - Number(line.getAttribute(name)) : Number(line.getAttribute(name)))));
    }, type);
  const arrowsOf = async (/** @type {string} */ type) => page.evaluate((kind) => [...document.querySelectorAll(`[data-dimension-type="${kind}"] [data-arrow]`)].map((arrow) => arrow.getAttribute("points")).join(" "), type);
  const dimensionOf = (/** @type {string} */ type) => sheet.locator(`[data-dimension-type="${type}"]`);
  const annotationOf = (/** @type {string} */ kind) => sheet.locator(`[data-annotation-kind="${kind}"]`);
  const count = async (/** @type {number} */ expected) => page.waitForFunction((n) => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation]').length === n, expected, { timeout: 15000 });
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };
  const step = async () => (await at(1, 0)).x - (await at(0, 0)).x;
  const near = (/** @type {number} */ a, /** @type {number} */ b, tolerance = 0.6) => Math.abs(a - b) < tolerance;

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

  // The hole and the length.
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

  // A frame attached under the diameter.
  await button(page, "Feature Control Frame").click();
  await page.getByRole("dialog", { name: "Feature Control Frame" }).waitFor();
  await dialog.getByLabel("Characteristic").selectOption("position");
  await field(page, "Tolerance", "0.05");
  await dialog.getByLabel("Primary Datum", { exact: true }).fill("A");
  await dimensionOf("diameter").locator("[data-dimension-text]").click();
  await count(1);
  await closeDialog();
  await page.mouse.move(5, 300);
  await settled(page);
  await shot("before");

  /** Presses on `box` and moves by (dx, dy) sheet millimetres, the button still held. */
  const press = async (/** @type {{ x: number; y: number; width: number; height: number } | null} */ box, /** @type {number} */ dx, /** @type {number} */ dy) => {
    check(Boolean(box), "what is dragged should be on the sheet");
    const scale = await step();
    const from = { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx * scale, from.y - dy * scale, { steps: 8 });
  };

  // The length dragged 9 mm up: before the release, its dimension line and arrows are 9 mm higher and its extension lines reach them.
  const lengthBefore = await linesOf("horizontal");
  const lengthArrows = await arrowsOf("horizontal");
  await press(await dimensionOf("horizontal").locator("[data-dimension-text]").boundingBox(), 4, 9);
  await page.waitForFunction(
    ([y]) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const line = document.querySelector('[data-dimension-type="horizontal"] > g:first-child > line');
      return Math.abs(height - Number(line?.getAttribute("y1")) - y) < 0.6;
    },
    [lengthBefore[0][1] + 9],
    { timeout: 10000 },
  );
  const lengthDragging = await linesOf("horizontal");
  check(near(lengthDragging[0][3], lengthBefore[0][3] + 9), `the dimension line should be 9 mm higher while dragged, got ${lengthDragging[0][3] - lengthBefore[0][3]}`);
  check(lengthDragging.length === 3 && lengthDragging.slice(1).every((line, index) => Math.max(line[1], line[3]) > Math.max(lengthBefore[index + 1][1], lengthBefore[index + 1][3]) + 8), "the extension lines should reach the dimension line while dragged");
  check((await arrowsOf("horizontal")) !== lengthArrows, "the arrows should follow the dimension line while dragged");
  await shot("length-dragging");
  await page.mouse.up();
  await page.waitForTimeout(400);
  await settled(page);
  const lengthAfter = await linesOf("horizontal");
  check(near(lengthAfter[0][1], lengthBefore[0][1] + 9), "the length should stay where it was dropped");
  await page.keyboard.press("Control+z");
  await page.waitForFunction(([y]) => {
    const host = document.querySelector('[data-testid="drawing-sheet"]');
    const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
    return Math.abs(height - Number(document.querySelector('[data-dimension-type="horizontal"] > g:first-child > line')?.getAttribute("y1")) - y) < 0.01;
  }, [lengthBefore[0][1]]);

  // The diameter dragged: its line and arrows turn to the cursor and the frame attached to it follows, before the release.
  await settled(page);
  await annotationOf("featureControlFrame").waitFor({ state: "attached" });
  const diameterArrows = await arrowsOf("diameter");
  const frameBefore = await extent('[data-annotation-kind="featureControlFrame"]');
  // Taken by its dimension line inside the hole: the frame attached under its text takes the cursor there.
  const [diameterLine] = await linesOf("diameter");
  const grip = await at(diameterLine[0] * 0.6 + diameterLine[2] * 0.4, diameterLine[1] * 0.6 + diameterLine[3] * 0.4);
  await press({ x: grip.x, y: grip.y, width: 0, height: 0 }, 14, -12);
  await page.waitForFunction((before) => [...document.querySelectorAll('[data-dimension-type="diameter"] [data-arrow]')].map((arrow) => arrow.getAttribute("points")).join(" ") !== before, diameterArrows, { timeout: 10000 });
  await page.waitForTimeout(300);
  const frameDragging = await extent('[data-annotation-kind="featureControlFrame"]');
  check(near(frameDragging.middle[0] - frameBefore.middle[0], 14, 2) && near(frameDragging.middle[1] - frameBefore.middle[1], -12, 2), `the attached frame should follow the diameter while dragged, moved ${frameDragging.middle[0] - frameBefore.middle[0]}, ${frameDragging.middle[1] - frameBefore.middle[1]}`);
  await shot("diameter-dragging");
  await page.mouse.up();
  await page.waitForTimeout(400);
  await settled(page);

  // A note with a leader to the hole, made now: its box, leader included, would take the cursor over the diameter.
  await button(page, "Note").click();
  await page.getByRole("dialog", { name: "Note" }).waitFor();
  await dialog.getByLabel("Note text").fill("THRU ALL");
  await clickSheet(centre[0] - 12, centre[1]);
  await page.locator("[data-leaders='1']").waitFor();
  await moveTo(top.right + 15, top.top + 6);
  await sheet.locator("[data-annotation-preview] [data-item='arrow']").first().waitFor({ state: "attached" });
  await clickSheet(top.right + 15, top.top + 6);
  await count(2);
  await closeDialog();
  await settled(page);
  // The note dragged 20 mm right and 15 up: its text moves, its arrow stays on the hole, the leader stretched to it.
  const arrowBefore = await extent('[data-annotation-kind="note"] [data-item="arrow"]');
  const textBefore = await extent('[data-annotation-kind="note"] text');
  await press(await annotationOf("note").locator("text").first().boundingBox(), 20, 15);
  await page.waitForFunction(
    ([x, y]) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const svg = /** @type {SVGSVGElement} */ (host?.querySelector("svg"));
      const arrow = host?.querySelector('[data-annotation-kind="note"] [data-item="arrow"]')?.getBoundingClientRect();
      if (!arrow) return false;
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const middle = Object.assign(svg.createSVGPoint(), { x: (arrow.left + arrow.right) / 2, y: (arrow.top + arrow.bottom) / 2 }).matrixTransform(/** @type {DOMMatrix} */ (svg.getScreenCTM()).inverse());
      return Math.hypot(middle.x - x, height - middle.y - y) < 1.5;
    },
    arrowBefore.middle,
    { timeout: 10000 },
  );
  // The cursor is still: the last layout asked for lands, and the arrow stops moving.
  await page.waitForTimeout(800);
  const arrowDragging = await extent('[data-annotation-kind="note"] [data-item="arrow"]');
  const textDragging = await extent('[data-annotation-kind="note"] text');
  check(near(textDragging.middle[1] - textBefore.middle[1], 15, 1), `the note text should be 15 mm higher while dragged, got ${textDragging.middle[1] - textBefore.middle[1]}`);
  check(Math.hypot(arrowDragging.middle[0] - arrowBefore.middle[0], arrowDragging.middle[1] - arrowBefore.middle[1]) < 1.5, "the leader arrow should stay on the hole while the note is dragged");
  await shot("note-dragging");
  await page.mouse.up();
  await page.waitForTimeout(400);
  await settled(page);
  const arrowAfter = await extent('[data-annotation-kind="note"] [data-item="arrow"]');
  check(near(arrowAfter.middle[0], arrowDragging.middle[0], 0.05) && near(arrowAfter.middle[1], arrowDragging.middle[1], 0.05), "the note dropped should be laid out as it was while dragged");
  await page.mouse.move(5, 300);
  await shot("dropped");
}
