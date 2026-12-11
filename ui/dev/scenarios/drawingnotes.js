// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, file, more, okAndWait, settled, newFile } from "./helpers.js";

/**
 * Note text on a block driven by an expression: symbols inserted at the caret from the palette,
 * drawing and part attributes and an expression from the Insert lists, an unknown reference marked,
 * a centred underlined note, the sheet count followed live after New Sheet, Inherit, undo, the Part
 * Navigator's label and the SVG export.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingnotes(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // An expression, then a block.
  await page.getByRole("tab", { name: "Tools" }).click();
  await button(page, "Expressions").click();
  const expressions = page.getByRole("dialog", { name: "Expressions" });
  await expressions.getByLabel("New expression name").fill("len");
  await expressions.getByLabel("New expression formula").fill("100");
  await expressions.getByRole("button", { name: "Create", exact: true }).click();
  await expressions.getByLabel("Value of len").getByText("100").waitFor();
  await expressions.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByRole("tab", { name: "Home" }).click();
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");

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
  const notes = sheet.locator('[data-annotation-kind="note"]');
  const noteTexts = async () => (await notes.locator("text").allTextContents()).join(" | ");
  const waitText = async (/** @type {string} */ text) =>
    page.waitForFunction((wanted) => [...document.querySelectorAll('[data-annotation-kind="note"] text')].some((t) => t.textContent?.includes(wanted)), text, { timeout: 15000 });
  const box = dialog.getByLabel("Note text");
  /** Puts the caret at `offset` in the text box. */
  /** Inserts an entry of an Insert list; the caret comes back to the text box. */
  const insertFrom = async (/** @type {string} */ list, /** @type {string} */ value) => {
    await dialog.getByLabel(list).selectOption(value);
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Note text");
  };
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };
  const caretAt = async (/** @type {number} */ offset) => box.evaluate((area, n) => /** @type {HTMLTextAreaElement} */ (area).setSelectionRange(n, n), offset);

  // A front view to annotate.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await moveTo(150, 205);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(150, 205);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(5, 300);

  // Note: symbols from the palette, inserted where the caret stands.
  await button(page, "Note").click();
  await page.getByRole("dialog", { name: "Note" }).waitFor();
  for (const block of ["Inherit", "Insert", "Settings"]) await dialog.getByRole("button", { name: block, exact: true }).click();
  await box.fill("10 H7 THRU\n4X M6 12");
  await caretAt(0);
  await dialog.getByRole("button", { name: "Insert Diameter" }).click();
  check((await box.inputValue()) === "⌀10 H7 THRU\n4X M6 12", `the diameter should go before 10, got ${await box.inputValue()}`);
  await caretAt(await box.evaluate((area) => /** @type {HTMLTextAreaElement} */ (area).value.length));
  await page.keyboard.type(" ");
  await dialog.getByRole("button", { name: "Insert Depth" }).click();
  await page.keyboard.type("15 ");
  await dialog.getByRole("button", { name: "Insert Counterbore" }).click();
  await page.keyboard.type("⌀11 ");
  await dialog.getByRole("button", { name: "Insert Position" }).click();
  await dialog.getByRole("button", { name: "Insert Maximum material condition" }).click();
  await page.keyboard.type("\n");
  await dialog.getByRole("button", { name: "Insert Arc length" }).click();
  await page.keyboard.type("120 R5 SR8 ±0.1 45°");
  await shot("palette");
  await moveTo(240, 270);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await clickSheet(240, 270);
  await waitText("THRU");
  // The preview carries the same text: only the placed note counts.
  await page.waitForFunction(() => /↧15 ⌴⌀11 ⌖Ⓜ/.test([...document.querySelectorAll('[data-annotation-kind="note"] text')].filter((t) => !t.closest("[data-annotation-preview]")).map((t) => t.textContent).join(" | ")), null, { timeout: 60000 }).catch(() => {});
  check(/↧15 ⌴⌀11 ⌖Ⓜ/.test(await noteTexts()), `the symbols should be written where they were inserted, got ${await noteTexts()}`);

  // Attributes and an expression from the Insert lists, an unknown reference typed, centred and underlined.
  await box.fill("SHEET ");
  await insertFrom("Insert Attribute", "<W@$SH_SHEET_NUMBER>");
  await page.keyboard.type("/");
  await insertFrom("Insert Attribute", "<W@$SH_NUMBER_OF_SHEETS>");
  await page.keyboard.type("  SCALE ");
  await insertFrom("Insert Attribute", "<W@scale>");
  await page.keyboard.type("\nPART ");
  await insertFrom("Insert Attribute", "<W@$SH_MASTER_PART_NAME>");
  await page.keyboard.type("  L = ");
  await insertFrom("Insert Expression", "<X@len>");
  await page.keyboard.type("\nFINISH <W@FINISH>");
  check((await box.inputValue()).startsWith("SHEET <W@$SH_SHEET_NUMBER>/<W@$SH_NUMBER_OF_SHEETS>  SCALE <W@scale>\nPART <W@$SH_MASTER_PART_NAME>  L = <X@len>"), `the references should be written at the caret, got ${await box.inputValue()}`);
  await dialog.getByLabel("Text Alignment").selectOption("center");
  await dialog.getByText("Underline").click();
  await moveTo(240, 215);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await dialog.getByText(/Unknown reference, shown as/).waitFor();
  await shot("references-dialog");
  await clickSheet(240, 215);
  await waitText("SHEET 1/1");
  await closeDialog();
  await waitText("L = 100");
  const texts = await noteTexts();
  check(texts.includes("[?W@FINISH]"), `the unknown reference should be marked, got ${texts}`);
  check((await notes.nth(1).locator('[data-item="line"]').count()) >= 3, "the note should be underlined, a line under each of its 3 lines");
  await shot("notes");

  // New Sheet: the count follows on the first sheet without editing the note.
  await button(page, "New Sheet").click();
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="note"]').length === 0);
  await navigator.getByRole("treeitem", { name: /^Sheet 1/ }).first().dblclick();
  await waitText("SHEET 1/2");
  check((await navigator.getByRole("treeitem", { name: /^Note "SHEET 1\/2/ }).count()) === 1, "the Part Navigator should name the note by what it shows");

  // Inherit: a new note takes the text and settings of the second one.
  await button(page, "Note").click();
  await page.getByRole("dialog", { name: "Note" }).waitFor();
  await dialog.getByLabel("Inherit from note").selectOption({ index: 2 });
  check((await box.inputValue()).startsWith("SHEET <W@$SH_SHEET_NUMBER>"), `Inherit should copy the text, got ${await box.inputValue()}`);
  check((await dialog.getByLabel("Text Alignment").inputValue()) === "center", "Inherit should copy the alignment");
  await moveTo(240, 150);
  await sheet.locator("[data-annotation-preview] [data-item]").first().waitFor({ state: "attached" });
  await clickSheet(240, 150);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="note"]').length === 3);
  await closeDialog();
  await shot("inherited");
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="note"]').length === 2);

  // The SVG export writes what the sheet shows.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  for (const text of ["SHEET 1/2", "L = 100", "↧15", "⌖Ⓜ", "[?W@FINISH]"]) check(content.includes(text), `the SVG should hold ${text}`);
  check(!content.includes("$SH_"), "the SVG should hold no reference");
  await settled(page);
}
