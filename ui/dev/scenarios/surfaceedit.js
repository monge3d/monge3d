// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectCue, field, frames, more, okAndWait, orient, pick, probe, screenOf, settled, tab, typePoint } from "./helpers.js";

/**
 * The commands that edit sheet bodies, driven as a user does from the Surface tab: a planar sheet
 * trimmed by a slanted line, a copy of its face untrimmed onto the rectangle around it, the sheet
 * extended past an edge and offset into a second sheet, the top of a block unsewn from it, two walls
 * offset each by its own distance, and the top extended until the face of another block.
 * Each result is checked by the area Measure Body gives.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function surfaceedit(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  /** The area Measure Body gives for the body of a face, in mm². */
  const areaOf = async (/** @type {RegExp} */ face) => {
    await tab(page, "Analysis");
    await button(page, "Measure Body").click();
    await pick(page, face, 8);
    const results = page.getByRole("dialog", { name: "Measure Body" }).getByLabel("Results", { exact: true });
    await results.getByText(/mm²/).first().waitFor({ timeout: 8000 });
    const text = await results.innerText();
    await page.keyboard.press("Escape");
    await tab(page, "Surface");
    const found = /([\d.]+) mm²/.exec(text.replace(/,/g, ""));
    check(found !== null, `Measure Body gives no area: ${text}`);
    return Number(found?.[1]);
  };
  const near = (/** @type {number} */ actual, /** @type {number} */ expected, /** @type {string} */ what) => check(Math.abs(actual - expected) < 0.05, `${what}: ${actual} mm² instead of ${expected}`);

  // A planar sheet 40 x 30, and a line that crosses it at a slant.
  await tab(page, "Curve");
  await more(page, "Rectangle");
  await dialog.getByLabel("Type", { exact: true }).selectOption("originAndSize");
  await typePoint(page, "Specify Origin", [0, 0, 0]);
  await field(page, "Width", "40");
  await field(page, "Height", "30");
  await okAndWait(page, "Rectangle (1)");
  await row("Rectangle (1)").click();
  await tab(page, "Surface");
  await button(page, "Bounded Plane").click();
  await okAndWait(page, "Bounded Plane (2)");
  await tab(page, "Curve");
  await button(page, "Line").click();
  await typePoint(page, "Specify Start Point", [10, -10, 0]);
  await typePoint(page, "Specify End Point", [30, 40, 0]);
  await okAndWait(page, "Line (3)");
  await tab(page, "Surface");
  await button(page, "Fit").click();
  await settled(page);

  // Trim Sheet: the line projected onto the sheet, the region on the side of x = 35 kept, a trapezoid of 600.
  await button(page, "Trim Sheet").click();
  await row("Bounded Plane (2)").click();
  await dialog.getByText("Select Sheet Body (1)").waitFor();
  await row("Line (3)").click();
  await dialog.getByText("Select Object (1)").waitFor();
  // The region is designated by a click on the sheet: the point of the sheet under the pointer.
  await dialog.getByRole("button", { name: "Select Region", exact: true }).click();
  await expectCue(page, "Click the sheet inside the region");
  await pick(page, /^face:boundedPlane:2:face/, 8);
  await expectCue(page, "Specify a point in the region, then click OK");
  check(await dialog.getByText("Select Object (1)").isVisible(), "the click on the sheet went to the Boundary step");
  check((await dialog.getByText("Face of Bounded Plane (2)").count()) === 0, "the sheet was taken as a boundary object");
  // The line runs from (14, 0) to (26, 30): the region on its right starts at x = 14, the one on its left at 0.
  const viewport = page.getByTestId("viewport");
  const leftOfLine = async () => {
    await page.waitForTimeout(1500);
    const bounds = (await viewport.getAttribute("data-preview-bounds"))?.split(",").map(Number) ?? [];
    check(bounds.length === 6, "the trim shows no preview");
    return Math.abs(bounds[0]) < 1e-3;
  };
  if (await leftOfLine()) await dialog.getByLabel("Region", { exact: true }).selectOption("discard");
  check(!(await leftOfLine()), "the trim preview does not keep the region right of the line");
  await page.waitForTimeout(1500);
  await shot("trim-sheet-dialog");
  await dialog.getByRole("button", { name: "Show Result" }).click();
  await page.waitForTimeout(1500);
  await shot("trim-sheet-show-result");
  // The selection highlight covers the sheet: the preview is read from what the viewport publishes, the trapezoid from x = 14 to 40.
  const extent = await page.getByTestId("viewport").getAttribute("data-preview-extent");
  check(extent === "26.00,30.00,0.00", `the trim preview spans ${extent}`);
  await okAndWait(page, "Trim Sheet (4)");
  near(await areaOf(/^face:boundedPlane:2:face/), 600, "the trimmed sheet");
  await shot("trimmed");

  // Untrim: a copy of the face on the rectangle of its plane around it, 26 x 30; the sheet stays.
  await button(page, "Untrim").click();
  await pick(page, /^face:boundedPlane:2:face/, 8);
  await page.waitForTimeout(600);
  await shot("untrim-dialog");
  await okAndWait(page, "Untrim (5)");
  near(await areaOf(/^face:untrim:5:/), 780, "the untrimmed face");
  await navigator.getByLabel("Timestamp Order").uncheck();
  await navigator.getByRole("button", { name: /^Hide Sheet Body "Untrim \(5\)"/ }).click();
  await navigator.getByLabel("Timestamp Order").check();
  await settled(page);

  // Extend Sheet: an edge of the trimmed sheet pushed out by 5.
  await button(page, "Extend Sheet").click();
  await pick(page, /^edge:edge\(boundedPlane:2:face\)/, 8);
  await dialog.getByText("Select Edge (1)").waitFor();
  await field(page, "Distance", "5");
  await page.waitForTimeout(600);
  await shot("extend-sheet-dialog");
  await okAndWait(page, "Extend Sheet (6)");
  const extended = await areaOf(/^face:boundedPlane:2:face/);
  check(extended > 600 + 50 && extended < 600 + 5 * 40, `the extended sheet has ${extended} mm²`);

  // Offset Surface: the face copied 10 up, as a sheet of its own of the same area.
  await button(page, "Offset Surface").click();
  await pick(page, /^face:boundedPlane:2:face/, 8);
  await field(page, "Offset 1", "10");
  await orient(page, "Isometric");
  await tab(page, "Surface");
  await page.waitForTimeout(600);
  await shot("offset-surface-dialog");
  await okAndWait(page, "Offset Surface (7)");
  near(await areaOf(/^face:offsetSurface:7:/), extended, "the offset sheet");
  await shot("offset");

  // Unsew, by face: the top of a block comes away as a sheet of 80 x 60, the rest an open box.
  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await typePoint(page, "Specify Point", [60, 0, 0]);
  await okAndWait(page, "Block (8)");
  await button(page, "Fit").click();
  await tab(page, "Surface");
  await button(page, "Unsew").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("face");
  await pick(page, /^face:box:8:zmax/, 8);
  await page.waitForTimeout(600);
  await shot("unsew-dialog");
  await okAndWait(page, "Unsew (9)");
  near(await areaOf(/^face:box:8:zmax/), 4800, "the face unsewn");
  near(await areaOf(/^face:box:8:xmax/), 2 * 80 * 40 + 2 * 60 * 40 + 80 * 60, "the open box");
  await navigator.getByLabel("Timestamp Order").uncheck();
  await navigator.getByText('Sheet Body "Unsew (9)"', { exact: false }).first().waitFor();
  await shot("sheets");
  await navigator.getByLabel("Timestamp Order").check();

  // Offset Surface in two sets: the wall at XC 140 out by 5, the wall at YC 0, in sight, by 10, a sheet each.
  await button(page, "Offset Surface").click();
  await pick(page, /^face:box:8:xmax/, 8);
  await field(page, "Offset 1", "5");
  await dialog.getByRole("button", { name: "Add New Set" }).click();
  await pick(page, /^face:box:8:ymin/, 8);
  await field(page, "Offset 2", "10");
  await page.waitForTimeout(600);
  await shot("offset-sets-dialog");
  await okAndWait(page, "Offset Surface (10)");
  near(await areaOf(/^face:offsetSurface:10:box:8:xmax/), 2400, "the first offset set");
  near(await areaOf(/^face:offsetSurface:10:box:8:ymin/), 3200, "the second offset set");
  await shot("offset-sets");

  // Extend Sheet Until Selected: the top, its edge at XC 60 carried to the face at XC 40 of a block beside it.
  await tab(page, "Home");
  await more(page, "Block");
  await field(page, "Length (XC)", "10");
  await field(page, "Width (YC)", "80");
  await field(page, "Height (ZC)", "80");
  await typePoint(page, "Specify Point", [30, -10, 0]);
  await okAndWait(page, "Block (11)");
  await navigator.getByLabel("Timestamp Order").uncheck();
  await navigator.getByRole("button", { name: /^Hide Sheet Body "Block \(8\)"/ }).click();
  await navigator.getByLabel("Timestamp Order").check();
  await button(page, "Fit").click();
  await settled(page);
  await tab(page, "Surface");
  await button(page, "Extend Sheet").click();
  await dialog.getByLabel("Limit", { exact: true }).selectOption("untilSelected");
  const edge = await screenOf(page, [60, 30, 40]);
  await page.mouse.move(edge.x, edge.y);
  await frames(page);
  check(/^edge:/.test((await probe(page)) ?? ""), `the edge at XC 60 is not under the pointer: ${await probe(page)}`);
  await clickAt(page, edge.x, edge.y);
  await dialog.getByText("Select Edge (1)").waitFor();
  await dialog.getByRole("button", { name: /^Select Face or Plane/ }).click();
  await pick(page, /^face:box:11:xmax/, 8);
  await page.waitForTimeout(600);
  await shot("extend-until-dialog");
  await okAndWait(page, "Extend Sheet (12)");
  near(await areaOf(/^face:box:8:zmax/), 6000, "the top extended until the block");
  await shot("extend-until");
}
