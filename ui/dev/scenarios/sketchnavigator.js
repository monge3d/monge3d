// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, file, finishSketch, frames, persistentRelations, settled, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * The Sketch Navigator: the objects of the sketch with how far each is constrained, the relations
 * of each, selection both ways between the navigator and the graphics window, and a constraint
 * deleted from the navigator; in the dark theme, then in the light one.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchnavigator(page, shot) {
  const needs = async () => {
    await frames(page);
    await page.waitForTimeout(250);
    const found = /Sketch needs (\d+) constraint/.exec(await status(page));
    if (!found) throw new Error(`the status line does not count constraints: ${await status(page)}`);
    return Number(found[1]);
  };
  await sketchOn(page, /^datum:XY/);
  await persistentRelations(page);
  const { cx, cy } = await viewportBox(page);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, cx + x, cy - y);
  const panel = page.getByRole("region", { name: "Sketch Navigator" });
  const tree = panel.getByRole("tree", { name: "Sketch Objects" });
  const row = (/** @type {RegExp} */ name) => tree.getByRole("treeitem", { name });
  const stateOf = async (/** @type {RegExp} */ name) => (await row(name).first().getAttribute("data-state")) ?? "";

  // A line with Horizontal inferred, a line drawn with Alt held and fixed, a free line.
  await button(page, "Line").click();
  await click(-60, 120);
  await click(140, 123);
  await page.keyboard.press("Escape");
  await button(page, "Line").click();
  await page.keyboard.down("Alt");
  await click(-260, -60);
  await click(-120, 10);
  await page.keyboard.up("Alt");
  await page.keyboard.press("Escape");
  await button(page, "Line").click();
  await page.keyboard.down("Alt");
  await click(60, -150);
  await click(220, -60);
  await page.keyboard.up("Alt");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await click(-190, -25);
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  await toolbar.getByRole("button", { name: "Fixed" }).click();
  await page.keyboard.press("Escape");
  await expectStatus(page, "Sketch needs 7 constraints");

  const lines = await tree.getByRole("treeitem", { name: /^Line \d+$/ }).all();
  check(lines.length === 3, `the navigator should list three lines, it lists ${lines.length}`);
  const states = await Promise.all(lines.map((line) => line.getAttribute("data-state")));
  check(["partial", "full", "free"].every((state) => states.includes(state)), `one line should be free, one partially and one fully constrained: ${states.join(", ")}`);
  const stateText = await panel.getByRole("status", { name: "Sketch State" }).innerText();
  check(stateText.includes("Sketch needs 7 constraints") && stateText.includes("7 degrees of freedom left"), `the navigator should say what the status line says: ${stateText}`);
  const name = async (/** @type {string} */ state) => (await lines[states.indexOf(state)].getAttribute("aria-label")) ?? "";
  const free = await name("free");
  const fixed = await name("full");
  const horizontal = await name("partial");
  await shot("states-dark");

  // From the navigator to the graphics window: the Status line names the line selected.
  await row(new RegExp(`^${free}$`)).click();
  await expectStatus(page, free);
  check((await row(new RegExp(`^${free}$`)).getAttribute("aria-selected")) === "true", "a line picked in the navigator should be selected");
  await shot("picked-in-navigator");
  await page.keyboard.press("Escape");

  // From the graphics window to the navigator.
  await click(40, 121);
  await frames(page);
  check((await row(new RegExp(`^${horizontal}$`)).getAttribute("aria-selected")) === "true", "a line picked in the graphics window should be highlighted in the navigator");
  check((await row(new RegExp(`^${free}$`)).getAttribute("aria-selected")) === "false", "the navigator kept the previous selection");
  await page.keyboard.press("Escape");

  // The relations of the fixed line, and one deleted with the Delete key.
  const fixedRow = row(new RegExp(`^${fixed}$`));
  await fixedRow.locator("span").first().click();
  const relation = tree.getByRole("treeitem", { name: /^Fixed: (Start|End) Point of Line/ });
  check((await relation.count()) === 2, `the fixed line should show its two Fixed constraints, it shows ${await relation.count()}`);
  await relation.first().click();
  await shot("relation-selected");
  await page.keyboard.press("Delete");
  check((await needs()) === 9, "deleting a Fixed constraint from the navigator should free two degrees of freedom");
  check((await stateOf(new RegExp(`^${fixed}$`))) === "partial", "the line should be partially constrained once a Fixed constraint is deleted");
  await shot("relation-deleted");

  // Top level by constraint, and its context menu.
  await panel.getByLabel("Top Level Node Objects").selectOption("constraints");
  const clicked = tree.getByRole("treeitem", { name: /^Horizontal: / });
  await clicked.click({ button: "right" });
  const rowBox = await clicked.boundingBox();
  const menuBox = await page.getByRole("menu", { name: "Context menu" }).boundingBox();
  check(rowBox !== null && menuBox !== null && Math.abs(menuBox.y - (rowBox.y + rowBox.height / 2)) < 40, "the context menu should open next to the clicked row");
  await shot("menu-next-to-row");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  check((await needs()) === 10, "Delete from the context menu of a constraint should free a degree of freedom");
  await shot("by-constraint-dark");
  await page.keyboard.press("Control+z");
  await needs();

  // The light theme has its own colours.
  await finishSketch(page);
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Theme").selectOption("light");
  await preferences.getByRole("button", { name: "Close" }).last().click();
  await page.getByLabel("Part Navigator").getByText("Sketch (1)", { exact: true }).dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await panel.getByLabel("Top Level Node Objects").selectOption("objects");
  await row(new RegExp(`^${free}$`)).click();
  await shot("states-light");
}
