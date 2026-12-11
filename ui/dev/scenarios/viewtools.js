// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, frames, more, okAndWait, settled, tab, viewportBox, typePoint } from "./helpers.js";

/**
 * The view tools of the View tab: Zoom by a rectangle measured by the scale of the view, Zoom In
 * and Out, Pan, a view saved under a name, replaced, kept across a reload and restored, Face
 * Analysis by draft, a section plane, and Fit in a layout of four views framing the part alone.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function viewtools(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  const dialog = page.getByRole("dialog");
  const menuItem = (/** @type {string} */ name) => page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name, exact: true });
  const scale = async () => Number(await viewport.getAttribute("data-scale"));
  const centre = async () => ((await viewport.getAttribute("data-centre")) ?? "").split(",").map(Number);
  const eye = async () => ((await viewport.getAttribute("data-eye")) ?? "").split(",").map(Number);
  const close = (/** @type {number} */ a, /** @type {number} */ b, tolerance = 0.02) => Math.abs(a - b) <= tolerance * Math.max(Math.abs(b), 1e-6);
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // A block 80 x 60 x 40 drilled through: top faces draw out along ZC, the bottom is an undercut, the walls are within the limit.
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "24");
  await field(page, "Height", "40");
  await typePoint(page, "Specify Point", ["40", "30", null], dialog);
  await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
  await okAndWait(page, "Cylinder (2)");
  await tab(page, "View");
  await page.keyboard.press("Control+f");
  await settled(page);

  // Zoom (F6): the rectangle becomes the view, its longer side against the edges of the window.
  const box = await viewportBox(page);
  const { cx, cy } = box;
  const fitted = await scale();
  await button(page, "Zoom").click();
  check((await viewport.getAttribute("data-view-mode")) === "zoomRectangle", "Zoom should put the view in the rectangle mode");
  await page.mouse.move(cx - 100, cy - 50);
  await page.mouse.down();
  await page.mouse.move(cx + 20, cy, { steps: 4 });
  await page.mouse.move(cx + 100, cy + 50, { steps: 4 });
  await shot("zoom-rectangle-drawn");
  await page.mouse.up();
  await settled(page);
  const expected = fitted * Math.max(200 / box.width, 100 / box.height);
  const zoomed = await scale();
  check(close(zoomed, expected), `the rectangle should become the view: the scale should be ${expected.toFixed(2)}, it is ${zoomed}`);
  await shot("zoomed-to-rectangle");
  await page.keyboard.press("Escape");
  check((await viewport.getAttribute("data-view-mode")) === "", "Esc should leave the rectangle mode");

  // Zoom In/Out by a step, and Pan as a mode: the scale stays, the centre moves.
  await button(page, "Zoom In/Out").click();
  await menuItem("Zoom Out").click();
  await settled(page);
  check(close(await scale(), zoomed * 1.25), `Zoom Out should show a quarter more: ${zoomed} then ${await scale()}`);
  const before = await centre();
  await button(page, "Pan").click();
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy + 30, { steps: 6 });
  await page.mouse.up();
  await frames(page);
  const after = await centre();
  check(Math.hypot(...after.map((value, index) => value - (before[index] ?? 0))) > 1, `Pan should move the view, its centre stayed at ${after}`);
  await page.mouse.click(cx, cy, { button: "middle" });
  check((await viewport.getAttribute("data-view-mode")) === "", "MB2 should leave Pan");
  await shot("panned");

  // A view saved under a name with the part: Top, zoomed in.
  await button(page, "Top").click();
  await settled(page);
  await button(page, "Zoom In/Out").click();
  await menuItem("Zoom In").click();
  await settled(page);
  const saved = { scale: await scale(), eye: await eye() };
  await button(page, "Named Views").click();
  await menuItem("Save View As…").click();
  await dialog.getByLabel("View name").fill("Plan detail");
  await shot("save-view-as");
  await button(page, "OK").click();
  await expectStatus(page, "View saved as Plan detail");
  await button(page, "Trimetric").click();
  await page.keyboard.press("Control+f");
  await settled(page);
  await button(page, "Named Views").click();
  await shot("views-menu");
  await menuItem("Plan detail").click();
  await settled(page);
  check(close(await scale(), saved.scale) && Math.abs((await eye())[2] - 1) < 0.02, `the saved view should come back: scale ${saved.scale}, eye ${saved.eye}; now ${await scale()}, ${await eye()}`);

  // Replace View: the same name, whatever its case, takes the Work View.
  await button(page, "Front").click();
  await settled(page);
  await button(page, "Named Views").click();
  await menuItem("Save View As…").click();
  await dialog.getByLabel("View name").fill("plan DETAIL");
  await button(page, "Replace").waitFor();
  await button(page, "Replace").click();
  await expectStatus(page, "View plan DETAIL replaced");
  const front = await scale();

  // The views are kept with the part: a reload brings them back.
  await page.waitForTimeout(700);
  await page.reload();
  await navigator.getByText("Cylinder (2)", { exact: true }).waitFor();
  await settled(page);
  await tab(page, "View");
  await button(page, "Named Views").click();
  await menuItem("plan DETAIL").click();
  await settled(page);
  check(close(await scale(), front) && Math.abs(Math.abs((await eye())[1]) - 1) < 0.02, `after a reload the replaced view should be Front at scale ${front}; it is ${await eye()} at ${await scale()}`);
  await shot("named-view-after-reload");

  // Face Analysis by draft against ZC.
  await button(page, "Trimetric").click();
  await page.keyboard.press("Control+f");
  await settled(page);
  await button(page, "Face Analysis").click();
  await frames(page);
  check((await viewport.getAttribute("data-face-analysis")) === "draft", "Face Analysis should colour the faces");
  await shot("face-analysis");
  await button(page, "Face Analysis").click();
  await frames(page);
  check((await viewport.getAttribute("data-face-analysis")) === "", "Face Analysis should switch off");

  // Edit Section: a plane across the middle of the part, then across X; Clip Section takes it away.
  await button(page, "Edit Section").click();
  await dialog.getByText("Section Plane").waitFor();
  await frames(page);
  check((await viewport.getAttribute("data-clip-section")) === "one:0,0,1:40,30,20", `the section should start across the middle of ZC, it is ${await viewport.getAttribute("data-clip-section")}`);
  await shot("section-z");
  await dialog.getByRole("button", { name: "X", exact: true }).click();
  await dialog.getByLabel("Section offset").fill("30");
  await frames(page);
  check((await viewport.getAttribute("data-clip-section")) === "one:1,0,0:30,0,0", `the section should be across X at 30, it is ${await viewport.getAttribute("data-clip-section")}`);
  await shot("section-x");
  await dialog.getByRole("button", { name: "OK", exact: true }).click();
  await button(page, "Clip Section").click();
  await frames(page);
  check((await viewport.getAttribute("data-clip-section")) === "", "Clip Section should show the part whole");

  // Fit in a layout of four views frames the part alone, centred, in every orientation.
  await button(page, "Layout").click();
  await menuItem("L4: four views, Top, Isometric, Front and Right").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Views"] section canvas').length === 4);
  await page.waitForTimeout(300);
  await button(page, "Fit All Views").click();
  await menuItem("Fit All Views").click();
  await settled(page);
  const area = page.locator('div[aria-label="Views"]');
  const centreOf = async (/** @type {number} */ index) => ((await area.locator(`section[data-view-index="${index}"] [data-view]`).getAttribute("data-centre")) ?? "").split(",").map(Number);
  const [top, , frontView, right] = await Promise.all([0, 1, 2, 3].map(centreOf));
  check(Math.abs(top[0] - 40) < 1 && Math.abs(top[1] - 30) < 1, `Top should be centred on the part (40, 30), it is on ${top}`);
  check(Math.abs(frontView[0] - 40) < 1 && Math.abs(frontView[2] - 20) < 1, `Front should be centred on the part (40, 20), it is on ${frontView}`);
  check(Math.abs(right[1] - 30) < 1 && Math.abs(right[2] - 20) < 1, `Right should be centred on the part (30, 20), it is on ${right}`);
  await shot("layout-fit-all");
  await button(page, "Layout").click();
  await menuItem("L1: one view").click();
  await settled(page);
}
