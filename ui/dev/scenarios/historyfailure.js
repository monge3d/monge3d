// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, pick, settled, status, typePoint } from "./helpers.js";

/**
 * An update that breaks features: the block of a pocket, a chamfer on its rim and a blend of radius
 * 15 made 10 wide. The status line counts the failures, the messages say what was lost in the
 * user's words, and a value refused in the Details
 * names the parameter as the panel does.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function historyfailure(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const history = navigator.getByRole("list", { name: "Model History" });
  const row = (/** @type {string} */ name) => history.getByText(name, { exact: true });
  const item = (/** @type {string} */ name) => history.locator("li[data-feature-id]").filter({ has: page.getByText(name, { exact: true }) });
  const typeInDetails = async (/** @type {string} */ feature, /** @type {string} */ parameter, /** @type {string} */ value) => {
    await row(feature).click();
    const cell = navigator.getByLabel(`${parameter} value`);
    await cell.dblclick();
    await cell.fill(value);
    await cell.press("Enter");
    await settled(page);
    await page.waitForTimeout(500);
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
  await button(page, "Chamfer").click();
  await pick(page, /^edge:edge\((box:1:zmax\|cylinder:2|cylinder:2:wall\|box:1:zmax)/, 6);
  await okAndWait(page, "Chamfer (3)");
  await button(page, "Edge Blend").click();
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:ymin\)/, 8);
  await page.getByRole("dialog").getByLabel(/Radius/).first().fill("15");
  await okAndWait(page, "Edge Blend (4)");

  // The block made 10 wide: the pocket and its chamfer fail, the blend rolls on the far edge.
  await typeInDetails("Block (1)", "Width (YC)", "10");
  const said = await status(page);
  check(/Block \(1\) updated, 2 features failed/.test(said), `the status line does not count the failures: ${said}`);
  check((await item("Cylinder (2)").getAttribute("data-state")) === "failed" && (await item("Chamfer (3)").getAttribute("data-state")) === "failed", "the pocket and its chamfer do not fail");
  check((await item("Edge Blend (4)").getAttribute("data-state")) === "up to date", "the blend of radius 15 fails on a block 10 wide");
  // Radius 15 tangent to the front, through the back edge of the end: 20000 - 20 x 38.2935 mm3.
  const volume = await navigator.getByTestId("volume").innerText();
  check(volume.startsWith("19234.1"), `the rolled blend does not have the volume of a true radius 15: ${volume}`);
  const messages = (await navigator.getByRole("alert").allInnerTexts()).join(" | ");
  check(!/rule|tangentEdges|\(edgeBlend\)|\(block\)/.test(messages), `the failures speak the engine's words: ${messages}`);
  check(/Chamfer \(3\): The edges chosen \(tangent edges\) are lost/.test(messages) && /Edit the feature and select them again/.test(messages), `the lost chamfer edges are not said in words: ${messages}`);
  await shot("blend-rolled-two-failed");

  // A name that is no expression, typed in the Details: the refusal names the parameter.
  await typeInDetails("Block (1)", "Height (ZC)", "thikness");
  const refusal = page.getByText(/"thikness" is neither a number nor an expression of the part/).first();
  await refusal.waitFor({ timeout: 10000 });
  const alert = await refusal.innerText();
  check(/Height \(ZC\)/.test(alert) && !/\bdz:/.test(alert), `the refusal does not name Height (ZC): ${alert}`);
  await shot("unknown-name");
}
