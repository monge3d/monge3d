// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, settled, newFile, tab } from "./helpers.js";

/**
 * A drawing treated as an assembly: a block and a cylinder in the session, a drawing of the block, and a
 * Base View whose Part list offers the drawing's component first and the cylinder after it; the cylinder
 * chosen, the preview shows it, and placing the view adds it to the drawing as a second component. The
 * Assemblies application, on from the Application tab, gives the Assembly Navigator and Add Component in
 * the drawing, whose sheet still shows only views.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function drawingpart(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const sheet = page.getByTestId("drawing-sheet");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");

  await newFile(page, "Model");
  await navigator.getByText("The part is empty").waitFor();
  await more(page, "Cylinder");
  await field(page, "Diameter", "30");
  await field(page, "Height", "70");
  await okAndWait(page, "Cylinder (1)");

  await newFile(page, "A3 - Size", "Drawing", { part: "model1" });
  await sheet.waitFor();
  await page.getByRole("tree", { name: "Drawing" }).getByRole("treeitem", { name: "Sheet 1" }).waitFor();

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

  // Base View: the drawing's block is chosen at first; the cylinder is listed after it, to be added on placement.
  await button(page, "Base View").click();
  const base = page.getByRole("dialog", { name: "Base View" });
  await base.waitFor();
  const parts = base.getByRole("listbox", { name: "Loaded Parts" }).getByRole("option");
  await parts.nth(1).waitFor();
  check((await parts.count()) === 2, "the Part list should hold the block of the drawing and the cylinder");
  check((await parts.nth(0).getAttribute("aria-selected")) === "true", "the part of the drawing should be chosen by default");
  check(((await parts.nth(1).textContent()) ?? "").includes("not in the drawing yet"), "a part that is no component yet should say so");
  await shot("base-view-part-list");

  await parts.nth(1).click();
  await moveTo(150, 190);
  await sheet.locator("[data-preview] [data-category]").first().waitFor({ state: "attached" });
  await moveTo(140, 185);
  await moveTo(150, 190);
  const preview = await sheet.locator("[data-preview]").boundingBox();
  check(Boolean(preview && preview.height > preview.width), "the preview should be that of the cylinder, taller than wide");
  await shot("base-view-cylinder-preview");

  await page.mouse.down();
  await page.mouse.up();
  await sheet.locator('[data-view-type="base"] [data-category]').first().waitFor({ state: "attached" });
  const box = await sheet.locator('[data-view-type="base"]').first().boundingBox();
  check(Boolean(box && box.height > box.width), "the view placed should show the cylinder");
  await page.getByRole("dialog", { name: "Projected View" }).waitFor();
  await page.keyboard.press("Escape");
  await shot("cylinder-view");

  // The Assemblies application: the Assembly Navigator lists both components, and Add Component is there.
  await tab(page, "Application");
  const assemblies = button(page, "Assemblies");
  if ((await assemblies.getAttribute("aria-pressed")) !== "true") await assemblies.click();
  check((await assemblies.getAttribute("aria-pressed")) === "true", "Application > Assemblies should be on");
  check((await page.getByRole("tab", { name: "Assemblies", exact: true }).count()) === 0, "a drawing sheet has no Assemblies tab");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const components = page.getByLabel("Assembly Navigator");
  await components.getByText(/model2/).first().waitFor();
  await settled(page);
  check((await sheet.locator('[data-view-type="base"]').count()) === 1, "adding components should not put anything on the sheet");
  await shot("drawing-components");

  // A second Base View lists the components first, each by its part.
  await tab(page, "Home");
  await button(page, "Base View").click();
  await base.waitFor();
  await parts.nth(1).waitFor();
  check((await parts.count()) === 2 && !((await parts.nth(1).textContent()) ?? "").includes("not in the drawing yet"), "both parts should now be components of the drawing");
  check((await parts.nth(1).getAttribute("aria-selected")) === "true", "the part last used should be chosen");
  await shot("base-view-two-components");
}
