// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, more, okAndWait, orient, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Machined visual materials: a bead blasted aluminium block with a milled face, a turned steel
 * cylinder and a knurled one, shown in Shaded, Studio and Ray Traced Studio. A texture is chosen
 * in the parameters of an edited material.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function machinedfinish(page, shot) {
  await page.setViewportSize({ width: 960, height: 640 });
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  for (const [y, name] of [["15", "Cylinder (2)"], ["50", "Cylinder (3)"]]) {
    await more(page, "Cylinder");
    await field(page, "Diameter", "30");
    await field(page, "Height", "50");
    const create = page.getByRole("dialog");
    await typePoint(page, "Specify Point", ["120", y, null], create);
    await create.getByLabel("Boolean", { exact: true }).selectOption("none");
    await okAndWait(page, name);
  }

  await tab(page, "Render");
  await button(page, "Visual Material").click();
  const dialog = page.getByRole("dialog", { name: "Visual Material" });
  const swatches = dialog.getByRole("listbox", { name: "Visual Materials" });
  await swatches.getByRole("option", { name: "Brushed Steel" }).waitFor();
  const give = async (/** @type {string} */ material) => {
    await dialog.getByLabel("Category").selectOption("Machined");
    await swatches.getByRole("option", { name: material }).click();
    await dialog.getByRole("button", { name: "Apply" }).click();
    await settled(page);
  };
  for (const [body, material] of [["Block (1)", "Bead Blasted Aluminium"], ["Cylinder (2)", "Turned Steel"], ["Cylinder (3)", "Knurled Steel"]]) {
    await navigator.getByText(body).click();
    await dialog.getByText("Select Body (1)").waitFor();
    await give(material);
  }
  await dialog.getByLabel("Type Filter").selectOption("face");
  await frames(page);
  await pick(page, /^face:box:1/);
  await dialog.getByText("Select Face (1)").waitFor();
  await give("Milled Aluminium");
  const drawn = await viewport.getAttribute("data-aspects");
  check(drawn === "Bead Blasted Aluminium+1|Turned Steel+0|Knurled Steel+0", `the bodies should be drawn with their finishes, not ${drawn}`);
  await swatches.getByRole("option", { name: "Spun Aluminium" }).click();
  check((await dialog.getByLabel("Texture").inputValue()) === "spun", "a spun material shows its texture");
  await shot("machined-palette");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");

  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("shaded");
  await tab(page, "View");
  await button(page, "Studio").click();
  await frames(page);
  await shot("studio");

  await tab(page, "Render");
  await button(page, "Ray Traced Studio").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "on", undefined, { timeout: 60000 });
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) >= 16, undefined, { polling: "raf", timeout: 480000 });
  await page.getByTestId("ray-trace-bar").getByRole("button", { name: "Pause" }).click();
  await page.getByTestId("ray-trace-bar").getByText(/^Paused:/).waitFor();
  await shot("ray-traced");
}
