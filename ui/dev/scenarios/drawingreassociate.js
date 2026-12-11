// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, newFile, typePoint } from "./helpers.js";

/**
 * Retained annotations: a drilled block, its top view, the diameter of the hole,
 * the length of the block and a note with a leader to the hole. The hole suppressed in the model,
 * the diameter and the note lose their object: they are retained, drawn in the retained colour and
 * marked in the Part Navigator. Reassociate, from the right-click on the note, takes a new edge for
 * its leader and brings it back up to date; Delete Retained Annotations takes the diameter away.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingreassociate(page, shot) {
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
  /** The extent of a view on the sheet, in millimetres, y up. */
  const extent = async (/** @type {string} */ selector) =>
    page.evaluate((query) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const box = /** @type {SVGGraphicsElement} */ (document.querySelector(`[data-testid="drawing-sheet"] ${query}`)).getBBox();
      return { left: box.x, right: box.x + box.width, bottom: height - box.y - box.height, top: height - box.y };
    }, selector);
  const dimensionOf = (/** @type {string} */ type) => sheet.locator(`[data-dimension-type="${type}"]`);
  const note = sheet.locator('[data-annotation-kind="note"]');
  const retainedOnSheet = (/** @type {number} */ expected) =>
    page.waitForFunction((n) => document.querySelectorAll('[data-testid="drawing-sheet"] [data-state="retained"]').length === n, expected, { timeout: 20000 });

  // The view from above, alone on the sheet.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await moveTo(150, 160);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 160);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="base"] [data-category]').length > 4);
  await page.mouse.move(5, 300);
  const top = await extent('[data-view-type="base"] > g');
  const across = (top.bottom + top.top) / 2;
  const centre = [(top.left + top.right) / 2, across];

  // Rapid: the diameter of the hole from its circle, the length from the top edge.
  await button(page, "Quick").click();
  await page.getByRole("dialog", { name: "Quick Dimension" }).waitFor();
  await clickSheet(centre[0] + 12, centre[1]);
  await moveTo(centre[0] - 30, centre[1] - 22);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await clickSheet(centre[0] - 30, centre[1] - 22);
  await dimensionOf("diameter").waitFor({ state: "attached" });
  await clickSheet(centre[0] + 20, top.top);
  await moveTo(centre[0], top.top + 14);
  await sheet.locator("[data-dimension-preview] [data-arrow]").first().waitFor({ state: "attached" });
  await clickSheet(centre[0], top.top + 14);
  await dimensionOf("horizontal").waitFor({ state: "attached" });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();

  // A note with a leader to the hole.
  await button(page, "Note").click();
  await page.getByRole("dialog", { name: "Note" }).waitFor();
  await dialog.getByLabel("Note text").fill("THRU ALL");
  await clickSheet(centre[0] - 12, centre[1]);
  await page.locator("[data-leaders='1']").waitFor();
  await moveTo(top.right + 15, top.top + 6);
  await sheet.locator("[data-annotation-preview] [data-item='arrow']").first().waitFor({ state: "attached" });
  await clickSheet(top.right + 15, top.top + 6);
  await note.waitFor({ state: "attached" });
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.mouse.move(5, 300);
  check((await sheet.locator('[data-state="retained"]').count()) === 0, "nothing should be retained while the hole is there");
  await shot("before-suppress");

  // The hole suppressed in the model: back on the drawing, the diameter and the note are retained.
  await page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: /^model1\*?×?$/ }).click();
  await navigator.getByText("Cylinder (2)", { exact: true }).waitFor();
  await navigator.getByText("Cylinder (2)", { exact: true }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Suppress/ }).click();
  await settled(page);
  // A click on the tab while the model is rebuilt can be lost: repeated until the sheet shows.
  for (let attempt = 0; attempt < 10 && !(await sheet.isVisible()); attempt++) {
    await page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: /^model1_dwg/ }).click();
    await page.waitForTimeout(500);
  }
  await retainedOnSheet(2);
  check((await dimensionOf("diameter").getAttribute("data-state")) === "retained", "the diameter should be retained");
  check((await note.getAttribute("data-state")) === "retained", "the note should be retained");
  check((await dimensionOf("horizontal").getAttribute("data-state")) === "upToDate", "the length should stay up to date");
  const purple = await note.getAttribute("stroke");
  check(purple === "#9333ea", `the retained note should be drawn in the retained colour, got ${purple}`);
  await page.mouse.move(5, 300);
  await page.waitForTimeout(300);
  await shot("retained-sheet");
  const retainedNode = navigator.locator('[role="treeitem"][data-state="retained"]');
  await retainedNode.waitFor();
  check(/\(Retained\)$/.test((await retainedNode.getAttribute("aria-label")) ?? ""), "the navigator should mark the note (Retained)");
  await retainedNode.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Reassociate…" }).waitFor();
  await shot("retained-navigator");
  // A press anywhere else closes a menu.
  await page.mouse.click(5, 300);
  await menu.waitFor({ state: "detached" });

  // A retained dimension offers only Reassociate and Delete.
  await dimensionOf("diameter").locator("[data-dimension-text]").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Reassociate…" }).waitFor();
  check((await menu.getByRole("menuitem", { name: "Edit Text" }).count()) === 0, "a retained dimension should not offer Edit Text");
  await page.mouse.click(5, 300);
  await menu.waitFor({ state: "detached" });

  // Reassociate the note from its right-click: the right edge of the block for its leader.
  await note.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Reassociate…" }).click();
  const reassociate = page.getByRole("dialog", { name: "Reassociate Note" });
  await reassociate.waitFor();
  await reassociate.getByText("Leader 1: Kept").waitFor();
  await clickSheet(top.right, across - 10);
  await reassociate.getByText(/^Leader 1: Line in /).waitFor();
  await sheet.locator('[data-reassociate-command] [data-pick="curve"]').first().waitFor({ state: "attached" });
  await page.mouse.move(5, 300);
  await shot("reassociate-dialog");
  await reassociate.getByRole("button", { name: "OK", exact: true }).click();
  await reassociate.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-sheet"] [data-annotation-kind="note"]')?.getAttribute("data-state") === "upToDate", undefined, { timeout: 20000 });
  await retainedOnSheet(1);
  // The note stays selected after the command, drawn in the colour of selection until Escape.
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-sheet"] [data-annotation-kind="note"]')?.getAttribute("stroke") === "#000000", undefined, { timeout: 5000 }).catch(() => undefined);
  check((await note.getAttribute("stroke")) === "#000000", "the note brought up to date should be drawn in black");
  await page.mouse.move(5, 300);
  await page.waitForTimeout(300);
  await shot("note-reassociated");

  // Delete Retained Annotations on the sheet: the diameter goes, the length and the note stay.
  await button(page, "Retained").click();
  await shot("retained-menu");
  await menu.getByRole("menuitem", { name: "Delete Retained Annotations on Sheet" }).click();
  await retainedOnSheet(0);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-dimension]').length === 1, undefined, { timeout: 20000 });
  check((await dimensionOf("horizontal").count()) === 1, "the length should stay");
  // The annotations of the new revision are listed after the dimensions.
  await note.waitFor({ state: "attached", timeout: 20000 });
  check((await note.getAttribute("data-state")) === "upToDate", "the note should stay up to date");
  await page.mouse.move(5, 300);
  await page.waitForTimeout(300);
  await shot("retained-deleted");
}
