// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, dialogAside, field, more, okAndWait, settled, newFile } from "./helpers.js";

/**
 * Views moved between sheets and sheets reordered, as Move/Copy View (To Another Drawing), its
 * drag of a view node onto a sheet node, and the order of the sheets. A block and its drawing: a front
 * view, its projected view on the right and a section below. Move to Sheet takes the front view to
 * Sheet 2; the projected and section views stay on Sheet 1 where they were, the section keeping its
 * label. The projected view dragged onto Sheet 2 in the navigator joins its parent and is aligned
 * with it again; Undo takes the drag back. Move Up puts Sheet 2 first, its title block then reading 1/2.
 * While apart, the section label gives the sheet and zone of its cut and the arrows on the front view
 * those of the section view, the numbers following the reorder. Copy View copies the front view to
 * the other sheet as a base view of its own; Reference to Show set to Sheet leaves the zone out.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingmoveview(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const tree = page.getByRole("tree", { name: "Drawing" });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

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
    await page.waitForTimeout(300);
  };
  const clickSheet = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await moveTo(x, y);
    await page.mouse.down();
    await page.mouse.up();
  };
  const viewsShown = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name]')].map((node) => node.getAttribute("data-view-name")).sort().join(","));
  const frameTexts = async () => (await sheet.locator("text").allTextContents()).join(" ");
  const openSheet = async (/** @type {string} */ name) => {
    await tree.getByRole("treeitem", { name }).dblclick();
    await tree.getByRole("treeitem", { name }).getByText("(Work-Active)").waitFor();
  };

  // FRONT@1 and, from the Projected View that follows, ORTHO@2 on its right.
  await button(page, "Base View").click();
  await page.getByRole("dialog", { name: "Base View" }).waitFor();
  await dialogAside(page, "Base View");
  await dialog.getByLabel("Model View to Use").selectOption("front");
  await dialog.getByLabel("Scale").selectOption("1:1");
  await clickSheet(90, 190);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await moveTo(260, 190);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(260, 190);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"] [data-category]').length > 2);
  await page.keyboard.press("Escape");

  // SECTION A-A below the front view, cut through its middle.
  await tree.getByRole("treeitem", { name: /"FRONT@1"/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add Section View" }).click();
  await page.getByRole("dialog", { name: "Section View" }).waitFor();
  await clickSheet(90.3, 190.2);
  await moveTo(90, 95);
  await moveTo(90, 100);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(90, 100);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="section"] [data-layer="HATCH"]').length > 5, undefined, { timeout: 20000 });
  await page.keyboard.press("Escape");

  // Sheet 2, then back to Sheet 1.
  await button(page, "New Sheet").click();
  await dialog.getByLabel("Name").waitFor();
  await button(page, "OK").click();
  await tree.getByRole("treeitem", { name: "Sheet 2" }).getByText("(Work-Active)").waitFor();
  await openSheet("Sheet 1");
  await sheet.locator('[data-view-name="FRONT@1"] [data-category]').first().waitFor({ state: "attached" });
  await page.mouse.move(5, 300);
  await shot("before-move");

  // Move to Sheet: FRONT@1 goes to Sheet 2, which is opened.
  await tree.getByRole("treeitem", { name: /"FRONT@1"/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Sheet…" }).click();
  const move = page.getByRole("dialog", { name: "Move/Copy View" });
  await move.waitFor();
  await move.getByRole("option", { name: "Sheet 2" }).click();
  await shot("move-dialog");
  await move.getByRole("button", { name: "OK" }).click();
  await tree.getByRole("treeitem", { name: "Sheet 2" }).getByText("(Work-Active)").waitFor();
  await sheet.locator('[data-view-name="FRONT@1"] [data-category]').first().waitFor({ state: "attached" });
  check((await viewsShown()) === "FRONT@1", `Sheet 2 should show FRONT@1 alone, got ${await viewsShown()}`);
  // The section line stays on its view.
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] [data-layer="SECTION"]').length > 0, undefined, { timeout: 15000 });
  // Each arrow says where the section view is: on Sheet 1, in a zone of its Borders and Zones.
  const viewTexts = async (/** @type {string} */ name) => (await sheet.locator(`[data-view-name="${name}"] text`).allTextContents()).join("|");
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] text')].filter((node) => /^SHEET 1 ZONE [A-H]\d$/.test(node.textContent ?? "")).length === 2);
  await page.mouse.move(5, 300);
  await shot("moved-to-sheet-2");

  // Its projected and section views stayed on Sheet 1, where they were.
  await openSheet("Sheet 1");
  await sheet.locator('[data-view-type="section"] [data-layer="HATCH"]').first().waitFor({ state: "attached" });
  check(!(await viewsShown()).includes("FRONT@1"), "FRONT@1 should have left Sheet 1");
  check((await sheet.locator('[data-view-type="section"] text').filter({ hasText: "SECTION A-A" }).count()) === 1, "the section view should keep its label SECTION A-A");
  // Its label gives where its cut is, on Sheet 2.
  check(/SECTION A-A\|SHEET 2 ZONE [A-H]\d/.test(await viewTexts("SECTION@3")), `the section label should give the sheet of its cut, got ${await viewTexts("SECTION@3")}`);
  await page.mouse.move(5, 300);
  await shot("children-stay");

  // The projected view dragged onto Sheet 2 joins its parent and is aligned with it again.
  await tree.getByRole("treeitem", { name: /ORTHO@2/ }).dragTo(tree.getByRole("treeitem", { name: "Sheet 2" }));
  await tree.getByRole("treeitem", { name: "Sheet 2" }).getByText("(Work-Active)").waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"] [data-category]').length > 2);
  check((await viewsShown()) === "FRONT@1,ORTHO@2", `Sheet 2 should show FRONT@1 and ORTHO@2, got ${await viewsShown()}`);
  await page.mouse.move(5, 300);
  await shot("dragged-to-sheet-2");
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-type="projected"]').length === 0);

  // Move Up: Sheet 2 comes first, its title block reading 1/2.
  check((await frameTexts()).includes("2/2"), "Sheet 2 should read 2/2 before the reorder");
  await tree.getByRole("treeitem", { name: "Sheet 2" }).click({ button: "right" });
  check((await page.getByRole("menuitem", { name: "Move Down" }).count()) === 0, "the last sheet should offer no Move Down");
  await page.getByRole("menuitem", { name: "Move Up" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[role="tree"][aria-label="Drawing"] [role="treeitem"][aria-level="2"]')[0]?.getAttribute("aria-label") === "Sheet 2");
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] text')].some((node) => node.textContent === "1/2"));
  // The arrows now say Sheet 2, where the section view went with the reorder.
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="FRONT@1"] text')].some((node) => /^SHEET 2 ZONE /.test(node.textContent ?? "")));
  await page.mouse.move(5, 300);
  await shot("sheets-reordered");

  // Copy View: the front view copied to Sheet 1, a base view of its own, which that sheet opens on.
  await tree.getByRole("treeitem", { name: /"FRONT@1"/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy View…" }).click();
  await move.waitFor();
  check(await move.getByLabel("Copy").isChecked(), "Copy View should open Move/Copy View with Copy checked");
  check((await move.getByRole("option").count()) === 2, "a copy may go to either sheet, its own included");
  await move.getByRole("option", { name: "Sheet 1" }).click();
  await page.mouse.move(5, 300);
  await shot("copy-dialog");
  await move.getByRole("button", { name: "OK" }).click();
  await tree.getByRole("treeitem", { name: "Sheet 1" }).getByText("(Work-Active)").waitFor();
  await sheet.locator('[data-view-name="FRONT@4"] [data-category]').first().waitFor({ state: "attached" });
  check((await viewsShown()) === "FRONT@4,ORTHO@2,SECTION@3", `Sheet 1 should show the copy with the projected and section views, got ${await viewsShown()}`);
  check((await viewTexts("FRONT@4")) === "", "the copy carries no section line");
  await page.mouse.move(5, 300);
  await shot("copied-to-sheet-1");

  // Reference to Show set to Sheet on the section view: its label gives the sheet alone.
  await tree.getByRole("treeitem", { name: /SECTION@3/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Settings…" }).click();
  const settings = page.getByRole("dialog", { name: /Settings/ });
  await settings.getByLabel("Reference to Show").selectOption("sheet");
  await shot("reference-setting");
  await settings.getByRole("button", { name: "OK" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name="SECTION@3"] text')].some((node) => node.textContent === "SHEET 1"));
  await page.mouse.move(5, 300);
  await shot("reference-sheet");
}
