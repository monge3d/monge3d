// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Curvature analysis of a cylinder of diameter 20: Curve Curvature on a circular edge draws a comb
 * of even needles, gives 0.1 per millimetre as both extremes and no inflection; Face Curvature on a
 * face colours it by its maximum curvature with a legend fixed from 0 to 0.2; Reflection draws black
 * and white lines on a face. Each is kept with the part in the Analysis node of the Part Navigator:
 * the comb hidden by its check box, the face analysis deleted from its shortcut menu, its legend going
 * with it, and brought back by Undo. Draft Analysis of the whole cylinder drawn along XC colours its side in
 * four bands with a legend of its limits; Section Analysis cuts it every 6 mm along ZC into circles whose
 * combs read 0.1 per millimetre; the reflection, edited, shows colored lines. Surface Continuity of the
 * whole cylinder finds the two edges where its side meets its ends at 90 degrees; Deviation Gauge colours
 * the cylinder by its distance to one of its faces, blended then stepped.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function curvature(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "30");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await orient(page, "Isometric");
  await settled(page);

  await pick(page, /^edge:/, 8);
  await tab(page, "Analysis");
  await button(page, "Curve Curvature").click();
  const comb = page.getByRole("dialog", { name: "Curve Curvature" });
  const extremes = comb.getByLabel("Curvature extremes");
  await extremes.waitFor();
  const read = await extremes.innerText();
  check((read.match(/0\.1 \/mm, radius 10 mm/g) ?? []).length === 2, `a circle of radius 10 should give 0.1 per mm at both extremes, the dialog reads ${read}`);
  check((await comb.getByLabel("Inflections", { exact: true }).innerText()).trim() === "0", "a circle has no inflection");
  await field(page, "Scale", "60");
  await settled(page);
  await shot("comb");
  await comb.getByRole("button", { name: "OK" }).click();
  const node = page.getByLabel("Part Navigator").getByLabel("Analysis", { exact: true });
  await node.getByText("Curve Curvature 1", { exact: true }).waitFor();

  await pick(page, /^face:/, 8);
  await button(page, "Face Curvature").click();
  const shade = page.getByRole("dialog", { name: "Face Curvature" });
  await shade.getByLabel("Type").selectOption("maximum");
  const legend = page.getByRole("figure", { name: "Curvature legend" });
  await legend.getByText("Maximum (1/mm)").waitFor();
  await shade.getByText("Fix Data Range").click();
  await field(page, "Low", "0");
  await field(page, "High", "0.2");
  await legend.getByText("Maximum (1/mm), fixed").waitFor();
  await legend.getByText("0.2", { exact: true }).waitFor();
  await settled(page);
  await shot("shade");
  await shade.getByRole("button", { name: "OK" }).click();
  await node.getByText("Face Curvature 2", { exact: true }).waitFor();
  check((await node.locator('[data-analysis="Face Curvature 2"]').innerText()).includes("(Maximum)"), "the face analysis row should tell its result type");

  await page.keyboard.press("Escape");
  await pick(page, /^face:/, 8);
  await button(page, "Reflection").click();
  const reflection = page.getByRole("dialog", { name: "Reflection" });
  await reflection.waitFor();
  await field(page, "Number of Lines", "12");
  await settled(page);
  await shot("reflection");
  await shot("reflection-contrast");
  await reflection.getByRole("button", { name: "OK" }).click();
  await node.getByText("Reflection 3", { exact: true }).waitFor();

  await node.getByLabel("Show Curve Curvature 1").uncheck();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Show Curve Curvature 1"]')?.checked === false);
  await settled(page);
  await shot("comb-hidden");

  await node.locator('[data-analysis="Face Curvature 2"]').click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await legend.waitFor({ state: "detached" });
  check((await node.locator("[data-analysis]").count()) === 2, "two analysis objects should be left after the face analysis is deleted");
  await page.keyboard.press("Control+z");
  await node.getByText("Face Curvature 2", { exact: true }).waitFor();
  await legend.getByText("Maximum (1/mm), fixed").waitFor();
  check(!(await node.getByLabel("Show Curve Curvature 1").isChecked()), "the comb should stay hidden when the deletion is undone");

  const history = page.getByLabel("Part Navigator").getByRole("list", { name: "Model History" });
  await node.getByLabel("Show Face Curvature 2").uncheck();
  await node.getByLabel("Show Reflection 3").uncheck();
  await page.keyboard.press("Escape");
  await history.getByText("Cylinder (1)", { exact: true }).click();
  await button(page, "Draft Analysis").click();
  const draft = page.getByRole("dialog", { name: "Draft Analysis" });
  await draft.getByLabel("Specify Vector").selectOption("x");
  const draftLegend = page.getByRole("figure", { name: "Draft legend" });
  await draftLegend.getByText("> 5°").waitFor();
  await field(page, "Positive Draft Limit Angle", "10");
  await draftLegend.getByText("< -10°").waitFor();
  await settled(page);
  await shot("draft");
  await draft.getByRole("button", { name: "OK" }).click();
  await node.getByText("Draft Analysis 4", { exact: true }).waitFor();
  await node.getByLabel("Show Draft Analysis 4").uncheck();
  await draftLegend.waitFor({ state: "detached" });

  await page.keyboard.press("Escape");
  await history.getByText("Cylinder (1)", { exact: true }).click();
  await button(page, "Section Analysis").click();
  const section = page.getByRole("dialog", { name: "Section Analysis" });
  await section.getByLabel("Parallel Planes").selectOption("z");
  await field(page, "Spacing", "6");
  await field(page, "Offset", "3");
  await settled(page);
  const cut = section.getByLabel("Section extremes");
  await cut.waitFor();
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="Sections"]')?.textContent ?? 0) >= 5);
  const sections = await cut.innerText();
  check((sections.match(/0\.1 \/mm/g) ?? []).length === 2, `circles of radius 10 should read 0.1 per mm, the dialog reads ${sections}`);
  await shot("section");
  await section.getByRole("button", { name: "OK" }).click();
  await node.getByText("Section Analysis 5", { exact: true }).waitFor();

  await node.getByLabel("Show Reflection 3").check();
  await node.locator('[data-analysis="Reflection 3"]').dblclick();
  const colored = page.getByRole("dialog", { name: "Reflection" });
  await colored.getByLabel("Image").selectOption("colored");
  check((await colored.getByLabel("Line Thickness").count()) === 0, "Line Thickness belongs to black lines only");
  await settled(page);
  await shot("reflection-colored");
  await colored.getByRole("button", { name: "OK" }).click();
  await colored.waitFor({ state: "detached" });

  for (const name of ["Reflection 3", "Section Analysis 5"]) await node.getByLabel(`Show ${name}`).uncheck();
  const width = page.viewportSize()?.width ?? 0;
  for (const name of ["Surface Continuity", "Deviation Gauge"]) {
    const box = await button(page, name).boundingBox();
    check(box !== null && box.x >= 0 && box.x + box.width <= width, `${name} should be inside the ribbon of a ${width} pixel window`);
  }

  await page.keyboard.press("Escape");
  await history.getByText("Cylinder (1)", { exact: true }).click();
  await button(page, "Surface Continuity").click();
  const continuity = page.getByRole("dialog", { name: "Surface Continuity" });
  const table = continuity.getByRole("table", { name: "Continuity" });
  await table.waitFor();
  check((await table.locator("tbody tr").count()) === 2, "the side of a cylinder meets its two ends along two edges");
  const rows = await table.innerText();
  check((rows.match(/\b90\b/g) ?? []).length === 2, `the side meets each end at 90 degrees, the table reads ${rows}`);
  await continuity.getByText("Tolerance Markup").click();
  await settled(page);
  await shot("continuity");
  await continuity.getByRole("button", { name: "OK" }).click();
  await node.getByText("Surface Continuity 6", { exact: true }).waitFor();
  await node.getByLabel("Show Surface Continuity 6").uncheck();

  await page.keyboard.press("Escape");
  await history.getByText("Cylinder (1)", { exact: true }).click();
  await button(page, "Deviation Gauge").click();
  const gauge = page.getByRole("dialog", { name: "Deviation Gauge" });
  await gauge.waitFor();
  // Face priority, so that the click takes one end of the cylinder as the reference and not all of it:
  // the side measured against the side would read nothing, and the ends are meshed on their rims.
  await page.keyboard.press("Shift+G");
  await pick(page, /^face:(?!.*wall)/, 8);
  const summary = gauge.getByLabel("Deviation", { exact: true });
  await summary.waitFor();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Deviation"]')?.textContent?.includes("170 (100 %)"));
  const reading = await summary.innerText();
  check(!reading.includes("(100 %)"), `the faces of the cylinder off the reference face should deviate from it, the dialog reads ${reading}`);
  await page.getByRole("figure", { name: "Deviation legend" }).waitFor();
  await settled(page);
  await shot("deviation");
  await gauge.getByLabel("Colors").selectOption("stepped");
  await settled(page);
  await shot("deviation-stepped");
  await gauge.getByRole("button", { name: "OK" }).click();
  await node.getByText("Deviation Gauge 7", { exact: true }).waitFor();
}
