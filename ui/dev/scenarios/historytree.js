// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, pick, settled, status, typePoint } from "./helpers.js";

/**
 * The Part Navigator on a block with a pocket, a blend and a chamfer: suppressing a parent suppresses
 * its children with it and Unsuppress brings them back, each in one step of undo; a Delete with
 * children is undone at once; the empty space of the tree opens its menu; a renamed feature keeps its
 * system name; a second click does not rename; a group can be suppressed; Edit with Rollback greys
 * what follows and does not ask again for the body of a one-body part.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function historytree(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const history = navigator.getByRole("list", { name: "Model History" });
  const row = (/** @type {string} */ name) => history.getByText(name, { exact: true });
  const item = (/** @type {string} */ name) => history.locator("li[data-feature-id]").filter({ has: page.getByText(name, { exact: true }) });
  const stateOf = async (/** @type {string} */ name) => await item(name).getAttribute("data-state");
  const menu = page.getByRole("menu", { name: "Context menu" });
  const alerts = () => navigator.getByRole("alert").count();
  const undo = async () => {
    await page.keyboard.press("Control+z");
    await settled(page);
    await page.waitForTimeout(300);
  };
  await navigator.getByText("The part is empty").waitFor({ timeout: 60000 });
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "20");
  await typePoint(page, "Specify Point", ["30", "30", "0"], page.getByRole("dialog"));
  await page.getByRole("dialog").getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await okAndWait(page, "Cylinder (2)");
  await button(page, "Edge Blend").click();
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymin\)/, 8);
  await okAndWait(page, "Edge Blend (3)");
  await button(page, "Chamfer").click();
  await pick(page, /^edge:edge\((box:1:zmax\|cylinder:2|cylinder:2:wall\|box:1:zmax)/, 6);
  await okAndWait(page, "Chamfer (4)");
  const volume = await navigator.getByTestId("volume").innerText();
  await shot("built");

  // Suppress the block: every feature goes with it, nothing fails.
  await item("Block (1)").getByRole("checkbox").click();
  await settled(page);
  for (const name of ["Block (1)", "Cylinder (2)", "Edge Blend (3)", "Chamfer (4)"]) check((await stateOf(name)) === "suppressed", `${name} is not suppressed with the block`);
  check((await alerts()) === 0, "suppressing the block leaves failures under the tree");
  await shot("block-suppressed");
  await undo();
  for (const name of ["Block (1)", "Cylinder (2)", "Chamfer (4)"]) check((await stateOf(name)) === "up to date", `one undo does not bring back ${name}`);
  check((await navigator.getByTestId("volume").innerText()) === volume, "one undo does not give the part back");

  // The pocket and the chamfer on its rim: suppressed together, unsuppressed together from the parent.
  await row("Cylinder (2)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Suppress", exact: true }).click();
  await settled(page);
  check((await stateOf("Chamfer (4)")) === "suppressed" && (await stateOf("Edge Blend (3)")) === "up to date", "the chamfer on the pocket is not suppressed with it, or the blend is");
  await item("Cylinder (2)").getByRole("checkbox").click();
  await settled(page);
  check((await stateOf("Chamfer (4)")) === "up to date" && (await stateOf("Cylinder (2)")) === "up to date", "unsuppressing the pocket leaves its chamfer suppressed");
  check((await navigator.getByTestId("volume").innerText()) === volume, "the part is not back after Unsuppress");

  // The empty space of the tree: a menu, the order kept.
  const tree = await navigator.locator('[tabindex="-1"]').first().boundingBox();
  if (!tree) throw new Error("no tree");
  await page.mouse.click(tree.x + tree.width / 2, tree.y + tree.height - 20, { button: "right" });
  await menu.waitFor();
  for (const entry of ["Timestamp Order", "Expand All", "Collapse All"]) check((await menu.getByRole("menuitem", { name: entry }).count()) === 1, `the background menu has no ${entry}`);
  check(await navigator.getByLabel("Timestamp Order").isChecked(), "a right-click in the tree changed the order");
  await shot("background-menu");
  await page.keyboard.press("Escape");

  // Rename: the given name follows the system name; a second click only selects.
  await row("Edge Blend (3)").click();
  await page.keyboard.press("F2");
  await navigator.getByLabel("Feature name").fill("CORNER_R8");
  await navigator.getByLabel("Feature name").press("Enter");
  await row('Edge Blend (3) "CORNER_R8"').waitFor();
  await page.waitForTimeout(700);
  await row('Edge Blend (3) "CORNER_R8"').click();
  await page.waitForTimeout(1200);
  check((await navigator.getByLabel("Feature name").count()) === 0, "a second click on a selected row renames it");
  await shot("renamed");

  // A feature cannot be dropped before its parent: the drop is not offered, and nothing stays on screen.
  await item("Chamfer (4)").dragTo(item("Block (1)"));
  await settled(page);
  check((await page.getByRole("alertdialog").count()) === 0 && (await alerts()) === 0, "a refused drop leaves a message standing");
  check((await history.locator("li[data-feature-id]").first().innerText()).includes("Block (1)"), "the chamfer went before the block");

  // Select Whole Branch on the pocket: it and its chamfer.
  await row("Cylinder (2)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Select Whole Branch" }).click();
  check((await item("Cylinder (2)").getAttribute("aria-selected")) === "true" && (await item("Chamfer (4)").getAttribute("aria-selected")) === "true" && (await item('Edge Blend (3) "CORNER_R8"').getAttribute("aria-selected")) === "false", "Select Whole Branch does not select the pocket and its chamfer only");

  // A group of the blend and the chamfer: its check box and its menu act on both.
  await row('Edge Blend (3) "CORNER_R8"').click();
  await row("Chamfer (4)").click({ modifiers: ["Control"] });
  await row("Chamfer (4)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Feature Group" }).click();
  const group = navigator.getByLabel("Group Feature Group 1");
  await group.waitFor();
  await group.getByRole("checkbox").click();
  await settled(page);
  check((await stateOf("Chamfer (4)")) === "suppressed" && (await stateOf('Edge Blend (3) "CORNER_R8"')) === "suppressed", "the check box of a group does not suppress its features");
  await group.click({ button: "right" });
  for (const entry of ["Unsuppress", "Make Current Feature", "Delete"]) check((await menu.getByRole("menuitem", { name: entry, exact: true }).count()) === 1, `the menu of a group has no ${entry}`);
  await menu.getByRole("menuitem", { name: "Unsuppress", exact: true }).click();
  await history.locator('li[data-state="up to date"]').filter({ has: page.getByText("Chamfer (4)", { exact: true }) }).waitFor({ timeout: 15000 }).catch(() => {});
  check((await stateOf("Chamfer (4)")) === "up to date", "Unsuppress of a group leaves its features suppressed");
  await shot("group");

  // Edit with Rollback of the pocket: what follows is greyed, the body of a one-body part is not asked for.
  await row("Cylinder (2)").dblclick();
  const dialog = page.getByRole("dialog").first();
  await dialog.getByLabel("Diameter", { exact: true }).waitFor();
  await settled(page);
  check((await stateOf("Chamfer (4)")) === "inactive" && (await stateOf('Edge Blend (3) "CORNER_R8"')) === "inactive", "the features after the one edited are not shown rolled back");
  check(!/Select target body/.test(await page.getByLabel("Cue", { exact: true }).innerText()), "editing the pocket asks again for the target body");
  await shot("edit-with-rollback");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await settled(page);
  check((await stateOf("Chamfer (4)")) === "up to date", "the features after the one edited stay greyed after Cancel");

  // Delete with children, undone at once.
  await row("Cylinder (2)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete All" }).click();
  await settled(page);
  check((await row("Chamfer (4)").count()) === 0 && (await row("Cylinder (2)").count()) === 0, "Delete All left a feature");
  await undo();
  check((await row("Cylinder (2)").count()) === 1 && (await row("Chamfer (4)").count()) === 1, "one undo does not bring back every feature deleted");
  check((await navigator.getByTestId("volume").innerText()) === volume, "the part is not back after one undo of Delete");
  await shot("delete-undone");
  console.log(`status: ${await status(page)}`);
}
