// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, dialogAside, field, more, okAndWait, settled, newFile, expectStatus } from "./helpers.js";

/**
 * Views arranged on a sheet. A block and its drawing: a front view, its projected view on the right,
 * and a top view placed below the projected view, a little to its left. Dragged towards the projected
 * view, the top view snaps to its centre line, drawn dashed while the button is held. View Alignment,
 * Vertical, with the front view as stationary view puts the top view square below it; asked to move the
 * projected view level with the top view, it refuses, the projected view staying aligned with its
 * parent. Plain clicks on the sheet accumulate views and a Shift click takes one out; in the navigator
 * Ctrl toggles and Shift selects a range from the view last clicked, and a view of another sheet starts the selection again there.
 * Ctrl+C and Ctrl+V on a new sheet copy two views there, selected. One copy dragged aside, Ctrl+X on it
 * and Ctrl+V back on Sheet 1 move it there, leaving Sheet 2 without it. Then several views aligned at once
 * (a view and the view it carries, which moves only once), a stationary view the aligned one carries
 * refused, and several views deleted in a single step of undo.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingarrange(page, shot) {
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
  const moveTo = async (/** @type {number} */ x, /** @type {number} */ y, steps = 3) => {
    const point = await at(x, y);
    await page.mouse.move(point.x, point.y, { steps });
    await page.waitForTimeout(200);
  };
  const clickSheet = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await moveTo(x, y);
    await page.mouse.down();
    await page.mouse.up();
  };
  /** The middle of a view's curves, in sheet millimetres from the lower left corner. */
  const centre = (/** @type {string} */ name) =>
    page.evaluate((view) => {
      const host = document.querySelector('[data-testid="drawing-sheet"]');
      const height = Number(host?.getAttribute("data-sheet-size")?.split("x")[1]);
      const box = host.querySelector(`[data-view-name="${view}"] > g`).getBBox();
      return [box.x + box.width / 2, height - (box.y + box.height / 2)];
    }, name);
  const selectedNodes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-border="selected"]')]
        .map((node) => node.closest("[data-view-name]")?.getAttribute("data-view-name"))
        .sort()
        .join(","),
    );
  const selectedRows = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')]
        .map((node) => /"(\S+@\d+)"$/.exec(node.getAttribute("aria-label") ?? "")?.[1])
        .filter((name) => name !== undefined)
        .sort()
        .join(","),
    );
  const expectSelected = async (/** @type {string} */ names) => {
    await settled(page);
    check((await selectedNodes()) === names, `the sheet should show ${names} selected, got ${await selectedNodes()}`);
    check((await selectedRows()) === names, `the navigator should show ${names} selected, got ${await selectedRows()}`);
  };
  const viewsShown = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name]')].map((node) => node.getAttribute("data-view-name")).sort().join(","));
  const openSheet = async (/** @type {string} */ name) => {
    await tree.getByRole("treeitem", { name }).dblclick();
    await tree.getByRole("treeitem", { name }).getByText("(Work-Active)").waitFor();
  };

  // FRONT@1, then ORTHO@2 on its right from the Projected View that follows.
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

  // TOP@3, a base view of its own, below and left of ORTHO@2.
  await button(page, "Base View").click();
  await page.getByRole("dialog", { name: "Base View" }).waitFor();
  await dialog.getByLabel("Model View to Use").selectOption("top");
  await dialog.getByLabel("Scale").selectOption("1:1");
  await moveTo(250, 110);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await clickSheet(250, 110);
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await sheet.locator('[data-view-name="TOP@3"] [data-category]').first().waitFor({ state: "attached" });
  const ortho = await centre("ORTHO@2");
  const top = await centre("TOP@3");
  check(Math.abs(top[0] - ortho[0]) > 3, `TOP@3 should start off the centre line of ORTHO@2, ${top[0]} against ${ortho[0]}`);

  // Dragged towards ORTHO@2, TOP@3 snaps to its centre line, drawn while the button is held.
  await moveTo(top[0], top[1]);
  await page.mouse.down();
  await moveTo(top[0] + (ortho[0] - top[0]) - 1.2, top[1] + 4, 6);
  await sheet.locator("[data-align-lines] line").first().waitFor({ state: "attached" });
  const lineAt = await page.evaluate(() => {
    const line = document.querySelector('[data-testid="drawing-sheet"] [data-align-lines] line');
    return [Number(line?.getAttribute("x1")), Number(line?.getAttribute("x2"))];
  });
  check(Math.abs(lineAt[0] - ortho[0]) < 0.1 && lineAt[0] === lineAt[1], `the help line should stand on the centre line of ORTHO@2 (x ${ortho[0]}), got ${lineAt}`);
  await shot("drag-help-line");
  await page.mouse.up();
  await page.waitForFunction(
    ([x]) => {
      const box = document.querySelector('[data-testid="drawing-sheet"] [data-view-name="TOP@3"] > g')?.getBBox();
      return box && Math.abs(box.x + box.width / 2 - x) < 0.05;
    },
    [ortho[0]],
  );
  check((await sheet.locator("[data-align-lines]").count()) === 0, "the help lines should go with the release");

  // View Alignment, Vertical, to FRONT@1: TOP@3 goes square below it.
  await tree.getByRole("treeitem", { name: /TOP@3/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "View Alignment…" }).click();
  const align = page.getByRole("dialog", { name: "View Alignment" });
  await align.waitFor();
  await align.getByLabel("Method").selectOption("vertical");
  const front = await centre("FRONT@1");
  await page.mouse.move(5, 300);
  await shot("alignment-dialog");
  await clickSheet(front[0], front[1]);
  await page.waitForFunction(
    ([x]) => {
      const box = document.querySelector('[data-testid="drawing-sheet"] [data-view-name="TOP@3"] > g')?.getBBox();
      return box && Math.abs(box.x + box.width / 2 - x) < 0.05;
    },
    [front[0]],
  );
  await page.mouse.move(5, 300);
  await shot("aligned-vertical");
  await align.getByRole("button", { name: "Close", exact: true }).last().click();

  // The projected view cannot leave the axis of its parent: Horizontal to TOP@3 is refused.
  await tree.getByRole("treeitem", { name: /ORTHO@2/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "View Alignment…" }).click();
  await align.waitFor();
  const below = await centre("TOP@3");
  const orthoBefore = await centre("ORTHO@2");
  await clickSheet(below[0], below[1]);
  await align.getByText("ORTHO@2 stays aligned with its parent").waitFor();
  const orthoAfter = await centre("ORTHO@2");
  check(Math.abs(orthoAfter[0] - orthoBefore[0]) < 0.01 && Math.abs(orthoAfter[1] - orthoBefore[1]) < 0.01, `ORTHO@2 should not have moved, ${orthoBefore} then ${orthoAfter}`);
  await page.mouse.move(5, 300);
  await shot("alignment-refused");
  await align.getByRole("button", { name: "Close", exact: true }).last().click();

  // Plain clicks accumulate, a Shift click takes a view out. The two selected are FRONT@1 and TOP@3.
  await page.keyboard.press("Escape");
  const frontAt = await centre("FRONT@1");
  await clickSheet(frontAt[0], frontAt[1]);
  const topAt = await centre("TOP@3");
  await clickSheet(topAt[0], topAt[1]);
  await expectSelected("FRONT@1,TOP@3");
  await page.keyboard.down("Shift");
  await clickSheet(topAt[0], topAt[1]);
  await page.keyboard.up("Shift");
  await expectSelected("FRONT@1");
  await clickSheet(topAt[0], topAt[1]);
  await expectSelected("FRONT@1,TOP@3");
  await page.mouse.move(5, 300);
  await shot("two-selected");

  // Copy, then Paste on Sheet 2: both copies there, selected.
  await page.keyboard.press("Control+c");
  await expectStatus(page, "2 views copied");
  await button(page, "New Sheet").click();
  await dialog.getByLabel("Name").waitFor();
  await button(page, "OK").click();
  await tree.getByRole("treeitem", { name: "Sheet 2" }).getByText("(Work-Active)").waitFor();
  await sheet.click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("Control+v");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name] [data-category]').length > 4);
  check((await viewsShown()) === "FRONT@4,TOP@5", `Sheet 2 should show the two copies, got ${await viewsShown()}`);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-border="selected"]').length === 2);
  await page.mouse.move(5, 300);
  await shot("pasted-copies");

  // TOP@5 dragged aside, then cut alone and pasted on Sheet 1: it moves there, where it was on Sheet 2.
  await page.keyboard.press("Escape");
  const copyAt = await centre("TOP@5");
  await moveTo(copyAt[0], copyAt[1]);
  await page.mouse.down();
  await moveTo(copyAt[0] + 120, copyAt[1] + 30, 6);
  await page.mouse.up();
  await page.waitForFunction(
    ([x]) => {
      const box = document.querySelector('[data-testid="drawing-sheet"] [data-view-name="TOP@5"] > g')?.getBBox();
      return box && box.x + box.width / 2 > x + 100;
    },
    [copyAt[0]],
  );
  await settled(page);
  const placed = await centre("TOP@5");
  await page.keyboard.press("Escape");
  await clickSheet(placed[0], placed[1]);
  await page.keyboard.press("Control+x");
  await expectStatus(page, "1 view cut");
  await openSheet("Sheet 1");
  await sheet.click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("Control+v");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name]').length === 4);
  check((await viewsShown()) === "FRONT@1,ORTHO@2,TOP@3,TOP@5", `Sheet 1 should hold the view cut, got ${await viewsShown()}`);
  await sheet.locator('[data-view-name="TOP@5"] [data-category]').first().waitFor({ state: "attached" });
  await settled(page);
  const arrived = await centre("TOP@5");
  check(Math.abs(arrived[0] - placed[0]) < 0.05 && Math.abs(arrived[1] - placed[1]) < 0.05, `TOP@5 should arrive where it was on Sheet 2, ${placed} then ${arrived}`);
  await page.mouse.move(5, 300);
  await shot("cut-pasted");
  await openSheet("Sheet 2");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name]').length === 1);
  check((await viewsShown()) === "FRONT@4", `Sheet 2 should be left with FRONT@4, got ${await viewsShown()}`);
  await openSheet("Sheet 1");
  await sheet.locator('[data-view-name="TOP@5"] [data-category]').first().waitFor({ state: "attached" });

  // The navigator: a plain click selects one view, Ctrl toggles, Shift selects the range from the first.
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem", { name: new RegExp(`"${name}"`) });
  await row("FRONT@1").click();
  await expectSelected("FRONT@1");
  await row("TOP@3").click({ modifiers: ["Control"] });
  await expectSelected("FRONT@1,TOP@3");
  await row("TOP@5").click({ modifiers: ["Shift"] });
  await expectSelected("TOP@3,TOP@5");
  await row("FRONT@1").click();
  await row("TOP@5").click({ modifiers: ["Shift"] });
  await expectSelected("FRONT@1,ORTHO@2,TOP@3,TOP@5");
  await row("ORTHO@2").click({ modifiers: ["Control"] });
  await expectSelected("FRONT@1,TOP@3,TOP@5");
  await page.mouse.move(5, 300);
  await shot("navigator-selection");
  // A view of another sheet opens it and is the whole selection.
  await row("FRONT@4").click({ modifiers: ["Control"] });
  await tree.getByRole("treeitem", { name: "Sheet 2" }).getByText("(Work-Active)").waitFor();
  await expectSelected("FRONT@4");
  await openSheet("Sheet 1");

  // A view selected with the view it carries moves once: FRONT@1 and ORTHO@2 go square above TOP@5, ORTHO@2 keeping its distance.
  const gap = (await centre("ORTHO@2"))[0] - (await centre("FRONT@1"))[0];
  await row("FRONT@1").click();
  await row("ORTHO@2").click({ modifiers: ["Control"] });
  await row("ORTHO@2").click({ button: "right" });
  await page.getByRole("menuitem", { name: "View Alignment…" }).click();
  await align.waitFor();
  await align.getByLabel("Method").selectOption("vertical");
  const target = await centre("TOP@5");
  await clickSheet(target[0], target[1]);
  // A view carried shows nothing until its curves at the new place come, which may be after those of FRONT@1.
  await page.waitForFunction(
    ([x]) => {
      const box = (/** @type {string} */ name) => document.querySelector(`[data-testid="drawing-sheet"] [data-view-name="${name}"] > g`)?.getBBox();
      const front = box("FRONT@1");
      const carried = box("ORTHO@2");
      return front && Math.abs(front.x + front.width / 2 - x) < 0.05 && carried && carried.width > 0;
    },
    [target[0]],
  );
  const carried = (await centre("ORTHO@2"))[0] - (await centre("FRONT@1"))[0];
  check(Math.abs(carried - gap) < 0.05, `ORTHO@2 should move once with FRONT@1, its distance ${gap} became ${carried}`);
  await page.mouse.move(5, 300);
  await shot("aligned-with-carried");
  await align.getByRole("button", { name: "Close", exact: true }).last().click();

  // The view to align carries the stationary view: refused, nothing moves.
  await page.keyboard.press("Escape");
  await row("FRONT@1").click();
  await row("FRONT@1").click({ button: "right" });
  await page.getByRole("menuitem", { name: "View Alignment…" }).click();
  await align.waitFor();
  const carriedAt = await centre("ORTHO@2");
  const frontBefore = await centre("FRONT@1");
  await clickSheet(carriedAt[0], carriedAt[1]);
  await align.getByText("follows a view to align").waitFor();
  const frontAfter = await centre("FRONT@1");
  check(Math.abs(frontAfter[0] - frontBefore[0]) < 0.01 && Math.abs(frontAfter[1] - frontBefore[1]) < 0.01, `FRONT@1 should not have moved, ${frontBefore} then ${frontAfter}`);
  await page.mouse.move(5, 300);
  await shot("stationary-refused");
  await align.getByRole("button", { name: "Close", exact: true }).last().click();

  // Several views aligned at once: TOP@3 and TOP@5 both go square below FRONT@1.
  await page.keyboard.press("Escape");
  await row("TOP@3").click();
  await row("TOP@5").click({ modifiers: ["Control"] });
  await row("TOP@5").click({ button: "right" });
  await page.getByRole("menuitem", { name: "View Alignment…" }).click();
  await align.waitFor();
  await align.getByLabel("Method").selectOption("vertical");
  const wanted = await centre("FRONT@1");
  await clickSheet(wanted[0], wanted[1] + 6);
  await page.waitForFunction(
    ([x]) =>
      ["TOP@3", "TOP@5"].every((name) => {
        const box = document.querySelector(`[data-testid="drawing-sheet"] [data-view-name="${name}"] > g`)?.getBBox();
        return box && Math.abs(box.x + box.width / 2 - x) < 0.05;
      }),
    [wanted[0]],
  );
  await page.mouse.move(5, 300);
  await shot("aligned-several");
  await align.getByRole("button", { name: "Close", exact: true }).last().click();

  // Several views deleted: one Delete, one Undo.
  await page.keyboard.press("Escape");
  await row("TOP@3").click();
  await row("TOP@5").click({ modifiers: ["Control"] });
  await page.keyboard.press("Delete");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name]').length === 2);
  check((await viewsShown()) === "FRONT@1,ORTHO@2", `Delete should take both views, got ${await viewsShown()}`);
  await page.keyboard.press("Control+z");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="drawing-sheet"] [data-view-name]').length === 4);
  check((await viewsShown()) === "FRONT@1,ORTHO@2,TOP@3,TOP@5", `One Undo should bring both views back, got ${await viewsShown()}`);
  await page.mouse.move(5, 300);
  await shot("deleted-undone");
}
