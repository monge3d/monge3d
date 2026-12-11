// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, field, finishSketch, frames, hoverUntil, measure, more, okAndWait, pick, settled, tab, viewportBox } from "./helpers.js";

/**
 * What the maintainer asked after trying the application: ribbon tabs that share no group, a
 * datum coordinate system previewed and taken as a whole by another, the Type Filter with
 * coordinate systems, a Create Sketch dialog whose every option works, a point taken on the
 * ends and the middle of an edge, and the selection intent rules.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function feedback(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  const selected = navigator.locator('li[aria-selected="true"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // Each tab of the ribbon has its own groups: none shows on two tabs.
  /** @type {Map<string, string>} */
  const seen = new Map();
  for (const name of ["File", "Home", "Curve", "Analysis", "View", "Tools"]) {
    await tab(page, name);
    const groups = await page.locator("header > [role=group]").evaluateAll((all) => all.map((group) => group.getAttribute("aria-label") ?? ""));
    check(groups.length > 0, `the ${name} tab has no group`);
    for (const group of groups) {
      check(!seen.has(group), `the group ${group} shows on the tabs ${seen.get(group)} and ${name}`);
      seen.set(group, name);
    }
    if (name === "File" || name === "View") await shot(`tab-${name.toLowerCase()}`);
  }
  // What every tab needs is on the Top Border Bar.
  await tab(page, "Home");
  for (const name of ["Undo", "Redo", "Fit", "Repeat Command"]) check((await page.getByRole("toolbar", { name: "Top Border Bar" }).getByRole("button", { name, exact: true }).count()) === 1, `${name} is not on the Top Border Bar`);

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  // Datum CSYS: shown before OK; then another, offset from it, which takes it as a whole by one of its axes.
  await button(page, "DCS").click();
  await field(page, "X", "60");
  await page.waitForTimeout(600);
  await shot("csys-preview");
  await okAndWait(page, "DCS (2)");
  await button(page, "Fit").click();
  await settled(page);
  await button(page, "DCS").click();
  await dialog.getByLabel("Reference", { exact: true }).selectOption("selected");
  await expectCue(page, "Select the datum coordinate system to offset from");
  await pick(page, /^(axis|datum):feature:2:/, 8);
  await dialog.getByText("Select CSYS (1)").waitFor();
  await field(page, "X", "0");
  await field(page, "Z", "10");
  await okAndWait(page, "DCS (3)");
  await measure(page, ["DCS (2)", "DCS (3)"], "10 mm");

  // Type Filter, Coordinate System: a face is no longer designated, a part of a system designates that system.
  const filter = page.getByLabel("Type Filter");
  check((await filter.locator("option").allInnerTexts()).join("|") === "No Selection Filter|Feature|Solid Body|Face|Edge|Curve|Point|Sketch|Datums|Datum Plane|Datum Axis|Coordinate System|Multiple Types…", "the Type Filter does not list what it should");
  const onTop = await hoverUntil(page, /^face:box:1:zmax/);
  await filter.selectOption("csys");
  await clickAt(page, onTop.x, onTop.y);
  check((await selected.count()) === 0, "a face was selected under the Coordinate System filter");
  await pick(page, /^(axis|datum):feature:3:/, 8);
  await selected.getByText("DCS (3)").waitFor();
  await filter.selectOption("none");
  await page.keyboard.press("Escape");

  // Create Sketch: no block without something to do; the plane, a horizontal reference and the origin on a vertex.
  await button(page, "Sketch").click();
  const create = page.getByRole("dialog", { name: "Create Sketch" });
  await create.waitFor();
  check((await create.getByText("On Plane").count()) === 0 && (await create.getByText("Sketch Type").count()) === 0, "the Create Sketch dialog shows a block with nothing to choose");
  await clickAt(page, onTop.x, onTop.y);
  await create.getByText("Select Planar Face or Plane (1)").waitFor();
  await create.getByRole("button", { name: /Select Reference/ }).click();
  await expectCue(page, "Select an edge, an axis, a face or a plane to orient the sketch");
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:zmax\)/, 8);
  await create.getByText("Select Reference (1)").waitFor();
  await create.getByLabel("Origin Method").selectOption("point");
  await expectCue(page, "Select the point the origin of the sketch is put on");
  await pick(page, /^vertex:vertex\(box:1:xmax\|box:1:ymax\|box:1:zmax\)/, 8);
  await create.getByText("Specify Point (1)").waitFor();
  await page.waitForTimeout(400);
  await shot("create-sketch-options");
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  const { cx, cy } = await viewportBox(page);
  await button(page, "Circle").click();
  await clickAt(page, cx - 60, cy + 40);
  await clickAt(page, cx - 30, cy + 40);
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await navigator.getByText("Sketch (4)", { exact: true }).click();
  await page.keyboard.press("Control+i");
  const information = page.getByLabel("Information text");
  await information.getByText("Origin: 40, 30, 20").waitFor();
  check(/X axis: 0, -?1, 0/.test(await information.innerText()), "the sketch is not oriented along the edge given as its horizontal reference");
  await shot("sketch-frame");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // A point on an edge of the model: its end or its middle, whichever is nearest to where it is picked.
  await tab(page, "Curve");
  await button(page, "Point").click();
  await dialog.getByLabel("Specify Point Type").selectOption("controlPoint");
  await pick(page, /^edge:edge\(box:1:xmax\|box:1:zmax\)/, 8);
  await okAndWait(page, "Point (5)");
  check(/Point\s*40, (0|15|30), 20 mm/.test((await measure(page, ["Point (5)"], /40, \d+, 20 mm/)).replace(/\n/g, " ")), "the point is not on an end or the middle of the edge");

  // Selection intent: Feature Edges takes every edge of the feature a face belongs to.
  await button(page, "Edge Blend").click();
  await page.getByLabel("Curve Rule").selectOption("featureEdges");
  await pick(page, /^face:box:1:ymin/);
  await dialog.getByText("Select Edge (12)").waitFor();
  await page.keyboard.press("Escape");
  // Adjacent Faces takes the faces around a face, not the face itself.
  await more(page, "Offset Face");
  await page.getByLabel("Face Rule").selectOption("adjacentFaces");
  await pick(page, /^face:box:1:zmax/);
  await dialog.getByText("Select Face (4)").waitFor();
  await shot("adjacent-faces");
  await page.keyboard.press("Escape");
  await frames(page);
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
