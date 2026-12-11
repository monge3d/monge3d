// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, dialogAside, field, file, more, newFile, okAndWait, settled, unpackAll } from "./helpers.js";

/**
 * Parts List, Balloon, Auto Balloon and Revision Table on the drawing of a small assembly: a base,
 * and a subassembly holding a pin twice and a cap. The parts list stands on the title block with a
 * row per part (the pin counted twice), a balloon is put on the base by hand, Auto Balloon numbers
 * the others, the scope changed to Top Level Only renumbers nothing it should not, two revisions are
 * added and the Revision field of the title block follows them; the sheet is exported to SVG. A
 * column of the user is added to the parts list and its rows sorted by name, a balloon becomes a
 * hexagon; a tabular note with merged cells is defined as a title block and placed on a new sheet.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingpartslist(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const sheet = page.getByTestId("drawing-sheet");
  const menu = page.getByRole("menu", { name: "Context menu" });
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  const block = async (/** @type {string} */ name, /** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await okAndWait(page, "Block (1)");
    await saveAs(name);
  };
  await block("base", ["120", "80", "10"]);
  for (const [name, sizes] of /** @type {[string, string[]][]} */ ([
    ["pin", ["10", "10", "40"]],
    ["cap", ["30", "30", "8"]],
  ])) {
    await file(page, "New");
    await parts.getByText("The part is empty").waitFor();
    await block(name, sizes);
  }

  const tree = page.getByRole("tree", { name: "Components" });
  const add = async (/** @type {string[]} */ names, /** @type {number} */ expected, count = "1") => {
    await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
    await button(page, "Add Component").click();
    const list = page.getByRole("dialog", { name: "Add Component" }).getByRole("listbox", { name: "Loaded Parts" });
    // Save As names the assembly in the engine: it is listed by the name of its file.
    for (const [index, name] of names.entries()) await list.getByRole("option", { name: name, exact: true }).first().click({ modifiers: index === 0 ? [] : ["Control"] });
    if (count !== "1") await page.getByRole("dialog", { name: "Add Component" }).getByLabel("Count").fill(count);
    await button(page, "OK").click();
    await page.waitForFunction((n) => document.querySelectorAll('[role="tree"][aria-label="Components"] [role="treeitem"]').length >= n, expected, { timeout: 20000 });
    await settled(page);
  };
  await file(page, "New Assembly");
  await unpackAll(page);
  await add(["pin"], 2, "2");
  await add(["cap"], 3);
  await saveAs("sub");
  await file(page, "New Assembly");
  await add(["base", "sub"], 2);
  await saveAs("top");
  check((await tree.getByRole("treeitem").count()) >= 2, "the top assembly should hold the base and the subassembly");
  await shot("assembly");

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
  const count = async (/** @type {string} */ kind, /** @type {number} */ expected) =>
    page.waitForFunction(([k, n]) => document.querySelectorAll(`[data-testid="drawing-sheet"] [data-annotation-kind="${k}"]`).length === n, [kind, expected], { timeout: 20000 });
  const texts = async (/** @type {string} */ kind) => sheet.locator(`[data-annotation-kind="${kind}"] text`).allTextContents();
  const closeDialog = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await page.mouse.move(5, 300);
  };
  /** Repeats an action that a view still being fetched can swallow until its result shows, as the pick of a curve does. */
  const until = async (/** @type {() => Promise<void>} */ act, /** @type {() => Promise<boolean>} */ shows, /** @type {string} */ what) => {
    for (let attempt = 0; attempt < 8; attempt++) {
      await act();
      for (let wait = 0; wait < 15; wait++) {
        if (await shows()) return;
        await page.waitForTimeout(200);
      }
      await page.mouse.move(5, 300);
    }
    throw new Error(`${what} did not show`);
  };
  const zoomOn = async (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ steps) => {
    await moveTo(x, y);
    for (let index = 0; index < steps; index++) await page.mouse.wheel(0, -120);
    await page.waitForTimeout(400);
  };

  // The top view of the assembly, its origin (the corner of the base) clear of the dialog and of the tables to come.
  await button(page, "Base View").click();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  // The preview of an assembly shows its components, placed.
  await moveTo(150, 150);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  check((await sheet.locator("[data-preview] [data-category]").count()) > 8, "the preview of the assembly should draw its components");
  await shot("base-view-assembly-preview");
  await clickSheet(150, 150);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name] [data-category]').length > 8);
  const view = await extent("[data-view-name] > g");

  // Parts List: a row per part, the pin twice, on the title block.
  await button(page, "Parts List").click();
  await count("partsList", 1);
  const list = await texts("partsList");
  for (const expected of ["ITEM", "QTY", "PART NAME", "MATERIAL", "base", "sub", "pin", "cap"]) check(list.includes(expected), `the parts list should hold ${expected}, it holds ${list.join(" ")}`);
  const rows = await sheet.locator('[data-annotation-kind="partsList"]').evaluate((g) => [...g.querySelectorAll("text")].map((t) => t.textContent));
  const pinAt = rows.indexOf("pin");
  check(pinAt > 1 && rows[pinAt - 2] === "3" && rows[pinAt - 1] === "2", `the pin should be item 3, twice, got ${rows.slice(Math.max(0, pinAt - 2), pinAt + 1).join(" ")}`);
  check((await parts.getByRole("treeitem", { name: /^Parts List \(4 items\)/ }).count()) === 1, "the Part Navigator should list the parts list");
  await shot("partslist");

  // A balloon by hand on the left edge of the base, then Auto Balloon for the others.
  await button(page, "Balloon").click();
  await page.getByRole("dialog", { name: "Balloon" }).waitFor();
  await dialogAside(page, "Balloon");
  const edge = [view.left, (view.top + view.bottom) / 2 - 5];
  // The curves of the view are fetched after it is placed: the pick is moved again until the curve shows.
  await until(
    () => moveTo(edge[0], edge[1]),
    async () => (await sheet.locator('[data-annotation-command] [data-pick="curve"]').count()) > 0,
    "the curve under the cursor",
  );
  await clickSheet(edge[0], edge[1]);
  await page.locator("[data-leaders='1']").waitFor();
  await moveTo(view.left - 20, view.top + 5);
  await sheet.locator("[data-annotation-preview] [data-item='arrow']").first().waitFor({ state: "attached" });
  await shot("balloon-preview");
  await clickSheet(view.left - 20, view.top + 5);
  await count("balloon", 1);
  check((await texts("balloon")).join() === "1", `the base's balloon should read 1, got ${(await texts("balloon")).join()}`);
  await closeDialog();

  await page.mouse.click(5, 300);
  // Auto Balloon is enabled by a selected view: the click is repeated until the view is taken.
  await until(
    () => clickSheet(view.left + 2, view.bottom + 2),
    () => button(page, "Auto Balloon").isEnabled(),
    "the selected view",
  );
  await button(page, "Auto Balloon").click();
  await count("balloon", 3);
  const numbers = (await texts("balloon")).sort();
  check(numbers.join(",") === "1,3,4", `the balloons should read 1, 3 and 4, they read ${numbers.join(", ")}`);
  await shot("balloons");

  // Top Level Only: the subassembly counted as one item, the pin's balloon then shows it.
  await until(
    () => sheet.locator('[data-annotation-kind="partsList"] [data-hit]').dblclick({ position: { x: 20, y: 5 } }),
    async () => (await dialog.getByLabel("Scope").count()) > 0,
    "the Parts List dialog",
  );
  await dialog.getByLabel("Scope").selectOption("topLevelOnly");
  await dialog.getByLabel("Description of base").fill("Welded plate");
  await button(page, "OK").click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="partsList"] text')].some((t) => t.textContent === "Welded plate"), undefined, { timeout: 20000 });
  check(!(await texts("partsList")).includes("pin"), "Top Level Only should list the subassembly, not its pin");
  const topLevel = (await texts("balloon")).sort();
  check(topLevel.join(",") === "1,2,2", `with Top Level Only the balloons should read 1, 2 and 2, they read ${topLevel.join(", ")}`);
  await shot("toplevel");
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="partsList"] text')].some((t) => t.textContent === "pin"), undefined, { timeout: 20000 });

  // A column of the user, typed for the pin, and the rows sorted by part name.
  await until(
    () => sheet.locator('[data-annotation-kind="partsList"] [data-hit]').dblclick({ position: { x: 20, y: 5 } }),
    async () => (await dialog.getByLabel("Scope").count()) > 0,
    "the Parts List dialog",
  );
  await button(page, "Add User Column").click();
  await dialog.getByLabel("Title of column 6").fill("SUPPLIER");
  await dialog.getByLabel("SUPPLIER of pin").fill("Acme");
  await dialog.getByLabel("Sort By").selectOption({ label: "Part Name" });
  await shot("columns-dialog");
  await button(page, "OK").click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="partsList"] text')].some((t) => t.textContent === "Acme"), undefined, { timeout: 20000 });
  const listed = await texts("partsList");
  check(listed.includes("SUPPLIER"), "the parts list should show the column of the user");
  // Read upwards from the header: the first row stands lowest, its texts last in the sheet.
  check(listed.indexOf("base") > listed.indexOf("cap") && listed.indexOf("cap") > listed.indexOf("pin"), `the rows should be sorted by name, read ${listed.join(", ")}`);
  await shot("columns");

  // A balloon made a hexagon.
  await sheet.locator('[data-annotation-kind="balloon"] [data-hit]').first().dblclick();
  await dialog.getByLabel("Shape").selectOption("hexagon");
  await button(page, "OK").click();
  await sheet.locator('[data-annotation-kind="balloon"] [data-item="polyline"]').first().waitFor({ state: "attached" });
  await page.mouse.move(5, 300);
  await shot("balloon-hexagon");

  // Stack: the base picked again and put under the hexagon, 2 mm apart.
  await button(page, "Balloon").click();
  await page.getByRole("dialog", { name: "Balloon" }).waitFor();
  await dialogAside(page, "Balloon");
  await page.getByRole("dialog", { name: "Balloon" }).getByLabel("Stack", { exact: true }).check();
  await page.getByRole("dialog", { name: "Balloon" }).getByLabel("Stack Direction").selectOption("down");
  await page.getByRole("dialog", { name: "Balloon" }).getByLabel("Stack Spacing").fill("2");
  await until(
    () => moveTo(edge[0], edge[1]),
    async () => (await sheet.locator('[data-annotation-command] [data-pick="curve"]').count()) > 0,
    "the curve under the cursor",
  );
  await clickSheet(edge[0], edge[1]);
  await page.locator("[data-leaders='1']").waitFor();
  await clickSheet(view.left - 20, view.top + 5);
  await until(
    async () => {},
    async () => (await sheet.locator('[data-annotation-kind="balloon"]').first().locator('[data-item="polyline"]').count()) === 2,
    "a second hexagon stacked on the first balloon",
  );
  await closeDialog();
  await page.mouse.move(5, 300);
  await shot("balloon-stack");

  // Revision Table: two revisions, the second described in its dialog; the title block follows.
  await button(page, "Revision Table").click();
  await count("revisionTable", 1);
  await button(page, "Add Revision").click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="revisionTable"] text')].some((t) => t.textContent === "A"), undefined, { timeout: 20000 });
  await button(page, "Add Revision").click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="revisionTable"] text')].some((t) => t.textContent === "B"), undefined, { timeout: 20000 });
  await until(
    () => sheet.locator('[data-annotation-kind="revisionTable"] [data-hit]').dblclick({ position: { x: 60, y: 5 } }),
    async () => (await dialog.getByLabel("Description of revision 1").count()) > 0,
    "the Revision Table dialog",
  );
  await dialog.getByLabel("Description of revision 1").fill("First issue");
  await dialog.getByLabel("Description of revision 2").fill("Pin length 40");
  await button(page, "OK").click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="revisionTable"] text')].some((t) => t.textContent === "Pin length 40"), undefined, { timeout: 20000 });
  const revisions = await texts("revisionTable");
  for (const expected of ["REV", "DESCRIPTION", "DATE", "APPROVED", "First issue"]) check(revisions.includes(expected), `the revision table should hold ${expected}`);
  const plist = await extent('[data-annotation-kind="partsList"] [data-hit]');
  const rtable = await extent('[data-annotation-kind="revisionTable"] [data-hit]');
  check(Math.abs(rtable.bottom - plist.top) < 3, `the revision table should stand on the parts list, at ${rtable.bottom} over ${plist.top}`);
  const frame = await sheet.locator('g[aria-label="Frame"] text').allTextContents();
  check(frame.includes("B"), "the Revision field of the title block should read B");
  await shot("revisions");
  await zoomOn(330, 110, 3);
  await shot("tables-zoomed");
  await button(page, "Fit sheet").click();

  // The SVG export holds the tables and the balloons.
  await file(page, "Export");
  const saved = page.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "SVG", exact: true }).click();
  const content = await readFile(await (await saved).path(), "utf8");
  for (const text of [">PART NAME<", ">pin<", ">cap<", ">REV<", ">Pin length 40<", ">First issue<"]) check(content.includes(text), `the SVG should hold ${text}`);
  await page.mouse.move(5, 300);
  await shot("exported");

  // Tabular Note: the title of the part read in a cell merged over three columns, then kept as a title
  // block and placed on a new sheet in place of the standard one.
  await button(page, "Tabular Note").click();
  await count("tabularNote", 1);
  await until(
    () => sheet.locator('[data-annotation-kind="tabularNote"] [data-hit]').dblclick({ position: { x: 20, y: 5 } }),
    async () => (await dialog.getByLabel("Cell 1, 1").count()) > 0,
    "the Tabular Note dialog",
  );
  await dialog.getByLabel("Rows").fill("2");
  await dialog.getByLabel("Columns").fill("3");
  await dialog.getByLabel("Cell 1, 1").fill("<W@title>");
  await dialog.getByLabel("Cell 2, 1").fill("SCALE 1:1");
  await dialog.getByLabel("Cell 1, 1").click();
  await dialog.getByLabel("Cell 1, 3").click({ modifiers: ["Shift"] });
  await button(page, "Merge Cells").click();
  check((await dialog.getByLabel("Cell 1, 2").count()) === 0, "the merged cells should be one input");
  await shot("tabular-dialog");
  await button(page, "Apply").click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="tabularNote"] text')].some((t) => t.textContent === "top"), undefined, { timeout: 20000 });
  await dialog.getByLabel("Title Block Name").fill("Shop");
  await button(page, "Define Title Block").click();
  await page.waitForFunction(() => document.body.textContent?.includes("Title block Shop defined"), undefined, { timeout: 20000 });
  await closeDialog();
  await shot("tabular");

  await button(page, "New Sheet").click();
  await page.getByRole("dialog", { name: "Sheet" }).getByLabel("Title Block").selectOption("Shop");
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="tabularNote"]').length === 1 && document.querySelectorAll('[data-testid="drawing-sheet"] [data-annotation-kind="partsList"]').length === 0, undefined, { timeout: 20000 });
  check(!(await sheet.locator('g[aria-label="Frame"] text').allTextContents()).includes("Identification number"), "the new sheet should show the defined title block, not the standard one");
  await page.mouse.move(5, 300);
  await shot("title-block-sheet");
}
