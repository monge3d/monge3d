// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, frames, hoverUntil, more, okAndWait, settled, tab, unpackAll, viewportBox, typePoint } from "./helpers.js";

/**
 * The View tab's rendering: the six rendering styles, Restore, Set to WCS, perspective with zoom,
 * Fit and designation still right, the graduated background edited and kept in this browser, the
 * styles in the background menu, and the light theme.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function rendering(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // A block drilled through, so that hidden edges exist.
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
  await settled(page);

  await tab(page, "View");
  const styles = [
    ["Shaded", "shaded"],
    ["Wireframe with Dim Edges", "wireframe"],
    ["Wireframe with Hidden Edges", "hiddenWireframe"],
    ["Static Wireframe", "staticWireframe"],
    ["Studio", "studio"],
    ["Shaded with Edges", "shadedEdges"],
  ];
  for (const [label, style] of styles) {
    await button(page, label).click();
    await frames(page);
    check((await viewport.getAttribute("data-render-style")) === style, `${label} should be the rendering style, it is ${await viewport.getAttribute("data-render-style")}`);
    await shot(`style-${style}`);
  }

  // Restore goes back to the view before the last view operation.
  await button(page, "Top").click();
  await settled(page);
  await button(page, "Restore").click();
  await settled(page);
  await shot("restored-to-trimetric");
  await button(page, "Set to WCS").click();
  await settled(page);
  await shot("set-to-wcs");
  await button(page, "Trimetric").click();
  await settled(page);

  // Perspective: the part keeps its place and size at the centre, the wheel zooms, Fit frames it, faces are designated.
  await button(page, "Perspective").click();
  await frames(page);
  check((await viewport.getAttribute("data-projection")) === "perspective", "Perspective should switch the projection");
  await shot("perspective");
  const { cx, cy } = await viewportBox(page);
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -400);
  await frames(page);
  await shot("perspective-zoomed");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("perspective-fit");
  await page.mouse.move(cx - 200, cy - 200);
  await hoverUntil(page, /^face:|^edge:/, 12);
  await shot("perspective-preselection");
  await button(page, "Perspective").click();
  await frames(page);
  check((await viewport.getAttribute("data-projection")) === "parallel", "Perspective again should come back to parallel projection");

  // Edit Background: a graduated background from dark blue to white, kept for the next visit.
  await button(page, "Background").click();
  const edit = page.getByRole("dialog", { name: "Edit Background" });
  await edit.getByLabel("Top").fill("#103a66");
  await edit.getByLabel("Bottom").fill("#ffffff");
  await frames(page);
  const graduated = await viewport.evaluate((node) => node.style.background);
  check(graduated.includes("rgb(16, 58, 102)") && graduated.includes("rgb(255, 255, 255)"), `the background should run from the chosen top to the chosen bottom, it is ${graduated}`);
  await shot("background-edited");
  const stored = await page.evaluate(() => window.localStorage.getItem("monge3d.view"));
  check(stored !== null && stored.includes("[16,58,102]"), `the background should be kept in this browser, the stored view is ${stored}`);
  await edit.getByLabel("Background type").selectOption("plain");
  await frames(page);
  await shot("background-plain");
  await edit.getByLabel("Background type").selectOption("graduated");
  await edit.getByRole("button", { name: "Default Graduated Colors" }).click();
  await edit.getByRole("button", { name: "Close" }).last().click();

  // The background menu lists the rendering styles and the projection.
  const box = await viewport.boundingBox();
  if (!box) throw new Error("no viewport");
  await page.mouse.click(box.x + box.width - 30, box.y + 30, { button: "right" });
  const menu = page.getByRole("menu");
  await menu.getByText("Studio", { exact: true }).waitFor();
  await menu.getByText("Perspective", { exact: true }).waitFor();
  await shot("background-menu");
  await menu.getByText("Wireframe with Hidden Edges", { exact: true }).click();
  await frames(page);
  check((await viewport.getAttribute("data-render-style")) === "hiddenWireframe", "the background menu should change the rendering style");

  // The light theme: the default graduated background follows it.
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Theme").selectOption("light");
  await preferences.getByRole("button", { name: "Close" }).last().click();
  await tab(page, "View");
  await button(page, "Studio").click();
  await frames(page);
  const light = await viewport.evaluate((node) => node.style.background);
  check(light.includes("rgb(181, 183, 185)") && light.includes("rgb(230, 232, 234)"), `the light theme should use default graduated background, it is ${light}`);
  await shot("light-studio");
  await button(page, "Shaded with Edges").click();
  await button(page, "Perspective").click();
  await frames(page);
  await shot("light-perspective");
  await button(page, "Perspective").click();

  // An assembly of the drilled block twice: every rendering style applies to every component.
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("drilled");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;
  await file(page, "New Assembly");
  await unpackAll(page);
  const assemblies = page.getByRole("tab", { name: "Assemblies", exact: true });
  await assemblies.waitFor();
  await assemblies.click();
  const tree = page.getByRole("tree", { name: "Components" });
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (let k = 1; k <= 2; k++) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: "drilled" }).click();
    await button(page, "OK").click();
    await page.waitForFunction((count) => document.querySelectorAll("li[data-component-id]").length === count, k);
  }
  await tree.getByRole("treeitem").last().click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("100");
  await button(page, "OK").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+f");
  await settled(page);
  await tab(page, "View");
  for (const [label, style] of styles) {
    await button(page, label).click();
    await frames(page);
    check((await viewport.getAttribute("data-render-style")) === style, `${label} should be the rendering style of the assembly, it is ${await viewport.getAttribute("data-render-style")}`);
    await shot(`assembly-style-${style}`);
  }
}
