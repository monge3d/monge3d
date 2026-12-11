// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, file, finishSketch, frames, hoverUntil, okAndWait, pick, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * The Part Navigator as a user arranges it: widened by dragging its right edge, the graphics window
 * giving way, and the width kept after a reload. Selecting a feature colours its direct parents
 * and children in the tree, as Dependencies do: the extrusion of a sketch followed by a blend
 * has the sketch as parent and the blend as child.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function navigator(page, shot) {
  const panel = page.getByLabel("Part Navigator");
  const history = panel.getByRole("list", { name: "Model History" });
  const row = (/** @type {string} */ name) => history.locator("li", { has: page.getByText(name, { exact: true }) });
  await panel.getByText("The part is empty").waitFor();
  await settled(page);

  await sketchOn(page, /^datum:XY/);
  const box = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, box.cx - 120, box.cy + 60);
  await clickAt(page, box.cx + 120, box.cy - 80);
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await panel.getByText("Sketch (1)", { exact: true }).waitFor();

  await page.mouse.move(box.x + 8, box.y + 8);
  await button(page, "Extrude").click();
  await page.getByRole("dialog", { name: "Extrude" }).waitFor();
  const curve = await hoverUntil(page, /^sketch:1/, 10);
  await clickAt(page, curve.x, curve.y);
  await page.getByText("Select Curve (1)").waitFor();
  await okAndWait(page, "Extrude (2)");

  await button(page, "Edge Blend").click();
  await pick(page, /^edge:/, 8);
  await okAndWait(page, "Edge Blend (3)");

  // Drag the right edge of the navigator: the graphics window shrinks by as much.
  const before = await panel.boundingBox();
  const viewBefore = await viewportBox(page);
  const handle = page.getByRole("separator", { name: "Resize Navigator" });
  const grip = await handle.boundingBox();
  if (!before || !grip) throw new Error("the Part Navigator has no box");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 140, grip.y + grip.height / 2, { steps: 10 });
  await page.mouse.up();
  await frames(page);
  await page.waitForTimeout(300);
  const after = await panel.boundingBox();
  const viewAfter = await viewportBox(page);
  check(after !== null && Math.abs(after.width - before.width - 140) <= 2, `the navigator should be 140 px wider, it went from ${before.width} to ${after?.width}`);
  check(Math.abs(viewBefore.width - viewAfter.width - 140) <= 4, `the graphics window should be 140 px narrower, it went from ${viewBefore.width} to ${viewAfter.width}`);

  // Dragged far past the bound, the width stops at its maximum.
  const wide = await handle.boundingBox();
  if (!wide) throw new Error("the resize handle has no box");
  await page.mouse.move(wide.x + wide.width / 2, wide.y + 100);
  await page.mouse.down();
  await page.mouse.move(wide.x + 900, wide.y + 100, { steps: 10 });
  await page.mouse.up();
  const widest = await panel.boundingBox();
  check(widest !== null && widest.width <= 562, `the navigator should stop at its maximum width, it is ${widest?.width}`);
  await page.mouse.move(widest.x + widest.width - 1, wide.y + 100);
  await page.mouse.down();
  await page.mouse.move(after.x + after.width - 1, wide.y + 100, { steps: 10 });
  await page.mouse.up();
  await frames(page);

  // Drag the border on the left of the Layer column: its header and every row follow, and the width is kept.
  const layerHeader = panel.getByRole("columnheader", { name: "Layer" });
  const layerCells = async () => await panel.locator('li [data-col="layer"]').evaluateAll((each) => each.map((cell) => Math.round(cell.getBoundingClientRect().width)));
  const headerBefore = (await layerHeader.boundingBox())?.width ?? 0;
  const edge = await panel.getByRole("separator", { name: "Resize Column" }).last().boundingBox();
  if (!edge) throw new Error("the Layer column has no border");
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 - 30, edge.y + edge.height / 2, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  const headerAfter = (await layerHeader.boundingBox())?.width ?? 0;
  const rowWidths = await layerCells();
  check(Math.abs(headerAfter - headerBefore - 30) <= 2, `the Layer header should be 30 px wider, it went from ${headerBefore} to ${headerAfter}`);
  check(rowWidths.length > 0 && rowWidths.every((width) => Math.abs(width - headerAfter) <= 1), `the rows should follow the Layer header at ${headerAfter}, they are ${rowWidths.join(", ")}`);
  const keptWidths = await page.evaluate(() => window.localStorage.getItem("monge3d.columnWidths.part"));
  check(keptWidths !== null && JSON.parse(keptWidths).layer === 70, `the Layer width should be kept, the browser holds ${keptWidths}`);
  await shot("part-navigator-column-resized");

  // The Extrude selected: the sketch is coloured as its parent, the blend as its child.
  await history.getByText("Extrude (2)", { exact: true }).click();
  await frames(page);
  check((await row("Sketch (1)").getAttribute("data-relation")) === "parent", "the sketch should be marked as a parent of the extrusion");
  check((await row("Edge Blend (3)").getAttribute("data-relation")) === "child", "the blend should be marked as a child of the extrusion");
  const colours = await Promise.all(["Sketch (1)", "Extrude (2)", "Edge Blend (3)"].map((name) => row(name).evaluate((node) => node.ownerDocument.defaultView?.getComputedStyle(node).backgroundColor)));
  check(new Set(colours).size === 3, `parent, selected and child rows should have three colours, they have ${colours.join(", ")}`);
  await page.mouse.move(box.x + 8, box.y + 8);
  await shot("dependencies-dark");

  // The blend selected: only the extrusion is its parent; the sketch is a grandparent and stays plain.
  await history.getByText("Edge Blend (3)", { exact: true }).click();
  await frames(page);
  check((await row("Extrude (2)").getAttribute("data-relation")) === "parent", "the extrusion should be the parent of the blend");
  check((await row("Sketch (1)").getAttribute("data-relation")) === null, "the sketch is no direct parent of the blend");

  // The light theme has its own two colours.
  await history.getByText("Extrude (2)", { exact: true }).click();
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Theme").selectOption("light");
  await preferences.getByRole("button", { name: "Close" }).last().click();
  await page.mouse.move(box.x + 8, box.y + 8);
  await frames(page);
  const light = await Promise.all(["Sketch (1)", "Extrude (2)", "Edge Blend (3)"].map((name) => row(name).evaluate((node) => node.ownerDocument.defaultView?.getComputedStyle(node).backgroundColor)));
  check(new Set(light).size === 3 && light[0] !== colours[0], `the light theme should have its own parent and child colours, it has ${light.join(", ")}`);
  await shot("dependencies-light");

  // Rolled back features lose their check box to the mark of the rollback bar, in this theme too.
  const partNavigator = page.getByLabel("Part Navigator");
  await partNavigator.getByLabel("Make First Feature Current").click();
  await partNavigator.getByRole("img", { name: "Edge Blend (3) rolled back" }).waitFor();
  check((await partNavigator.getByLabel("Suppress Extrude (2)").count()) === 0, "a rolled back feature should have no suppression check box");
  await page.mouse.move(box.x + 8, box.y + 8);
  await frames(page);
  await shot("rolled-back-light");
  await partNavigator.getByLabel("Make Last Feature Current").click();
  await partNavigator.getByLabel("Suppress Edge Blend (3)").waitFor();

  // Shift selects the features between the anchor and the row clicked, Ctrl toggles one, both add a range.
  const selectedFeatures = () => history.locator('li[data-feature-id][aria-selected="true"]').count();
  await row("Sketch (1)").getByRole("button", { name: "Sketch (1)" }).click();
  await row("Edge Blend (3)").getByRole("button", { name: "Edge Blend (3)" }).click({ modifiers: ["Shift"] });
  check((await selectedFeatures()) === 3, `Shift from the sketch to the blend should select three features, ${await selectedFeatures()} are selected`);
  await page.getByLabel("Status", { exact: true }).getByText("3 objects selected").waitFor();
  await shot("range-selected");
  await row("Extrude (2)").getByRole("button", { name: "Extrude (2)" }).click({ modifiers: ["Control"] });
  check((await selectedFeatures()) === 2, "Ctrl on a selected feature should take it out");
  await row("Edge Blend (3)").getByRole("button", { name: "Edge Blend (3)" }).click();
  await row("Sketch (1)").getByRole("button", { name: "Sketch (1)" }).click({ modifiers: ["Shift"] });
  check((await selectedFeatures()) === 3, "Shift upward from the anchor should select the range too");
  await row("Sketch (1)").getByRole("button", { name: "Sketch (1)" }).click();
  check((await selectedFeatures()) === 1, "a plain click should select one feature");

  // The width outlives a reload.
  const kept = (await panel.boundingBox())?.width ?? 0;
  await page.reload();
  await panel.waitFor();
  await settled(page);
  const reloaded = (await panel.boundingBox())?.width ?? 0;
  check(Math.abs(reloaded - kept) <= 1, `the navigator width should survive a reload, it went from ${kept} to ${reloaded}`);
  await shot("reloaded");
}
