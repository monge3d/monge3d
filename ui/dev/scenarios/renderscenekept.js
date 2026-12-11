// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, field, more, okAndWait, orient, settled, tab, typePoint } from "./helpers.js";

/**
 * The scene kept with the part, and Scene Preferences as its one place: a scene and its intensity
 * chosen, saved, the browser's own scene forgotten, the part opened again with its scene; a part
 * saved without a scene opens with the browser's. Scene Preferences holds the palette with a
 * picture for every scene, background, environment, shadow and ground; Ray Traced Studio
 * Preferences keeps the tracing alone. Lights show their coordinates rounded.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function renderscenekept(page, shot) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "15");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "30");
  await field(page, "Height", "40");
  const cylinder = page.getByRole("dialog");
  await typePoint(page, "Specify Point", ["25", "30", "15"], cylinder);
  await cylinder.getByLabel("Boolean", { exact: true }).selectOption("unite");
  await okAndWait(page, "Cylinder (2)");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await button(page, "Studio").click();
  await settled(page);
  const sceneIs = (/** @type {RegExp} */ want) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-studio-scene") ?? ""), want.source, { timeout: 30000 });

  // One place for the scene: Scene Preferences, from the Scene group.
  await button(page, "Scene Preferences").click();
  const scene = page.getByRole("dialog", { name: "Scene Preferences" });
  await scene.waitFor();
  for (const label of ["Environment Background", "Intensity", "Rotation", "Ground Shadow", "Ground Visibility", "Ground Plane", "Ground Material"]) check((await scene.getByLabel(label, { exact: true }).count()) === 1, `Scene Preferences holds ${label}`);
  const tiles = await scene.locator("button[aria-pressed]").count();
  const pictured = (await scene.locator("button[aria-pressed] img").count()) + (await scene.locator("button[aria-pressed] [data-swatch]").count());
  check(tiles >= 18 && pictured === tiles, `every scene has a picture: ${pictured} of ${tiles}`);
  check((await scene.getByRole("button", { name: "Grey Studio", exact: true }).count()) === 1, "the default scene is Grey Studio, not a second Studio");
  await shot("scene-preferences");
  await scene.getByRole("button", { name: "Sunset", exact: true }).click();
  await scene.getByLabel("Intensity").selectOption("1.5");
  await scene.getByLabel("Ground Shadow", { exact: true }).uncheck();
  await sceneIs(/^1\.5\|none\|environment\|sunset\|/);
  await settled(page);
  await shot("scene-sunset");
  await scene.getByRole("button", { name: "Close", exact: true }).last().click();

  // Ray Traced Studio Preferences: no scene or ground in it any more, a Quality at Medium by default.
  await button(page, "Ray Traced Studio Preferences").click();
  const preferences = page.getByRole("dialog", { name: "Ray Traced Studio Preferences" });
  await preferences.waitFor();
  check((await preferences.getByLabel("Ground Plane").count()) === 0, "the ground left Ray Traced Studio Preferences");
  check((await preferences.getByLabel("Quality", { exact: true }).inputValue()) === "medium", "the window's quality is Medium by default");
  check(await preferences.getByLabel("Denoiser").isChecked(), "the denoiser is on by default");
  await shot("ray-traced-preferences");
  await preferences.getByRole("button", { name: "Close", exact: true }).last().click();

  // Lights: a new light's coordinates read in full in their fields.
  await button(page, "Lights").click();
  const lights = page.getByRole("dialog", { name: "Lights" });
  await lights.getByRole("button", { name: "New", exact: true }).click();
  const source = await lights.getByLabel("Source X").inputValue();
  check(/^-?\d+(\.\d{1,3})?$/.test(source), `the source is shown to three decimals at most: ${source}`);
  await shot("lights");
  await lights.getByRole("button", { name: "Cancel", exact: true }).click();

  // Saved with the part.
  await tab(page, "File");
  await button(page, "Save As").click();
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("scenekept");
  const download = page.waitForEvent("download");
  await button(page, "OK").click();
  const content = await readFile((await (await download).path()) ?? "", "utf8");
  const saved = JSON.parse(content);
  check(saved.scene?.map === "sunset" && saved.scene?.environment === 1.5 && saved.scene?.groundShadow === false && saved.scene?.background === "environment", `the part file keeps the scene: ${JSON.stringify(saved.scene)}`);

  // Another browser: its own scene forgotten, the part brings its scene.
  await page.evaluate(() => window.localStorage.removeItem("monge3d.view"));
  await page.reload();
  const open = async (/** @type {string} */ text, /** @type {string} */ name) => {
    await page.getByRole("tab", { name: "File", exact: true }).click();
    await page.getByLabel("Part file").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });
    await page.getByRole("alertdialog", { name: "Open" }).getByRole("button", { name: "Replace" }).click({ timeout: 3000 }).catch(() => {});
    await navigator.getByText("Cylinder (2)").first().waitFor({ timeout: 60000 });
    await tab(page, "Render");
    await button(page, "Studio").click();
    await settled(page);
  };
  await open(content, "scenekept.mprt");
  await sceneIs(/^1\.5\|none\|environment\|sunset\|/);
  check((await page.getByLabel("Environment Intensity").inputValue()) === "1.5", "the ribbon shows the part's intensity");
  await shot("reopened-with-scene");

  // A part saved before scenes were kept: the browser's scene, as before.
  const older = { ...saved };
  delete older.scene;
  await page.evaluate(() => window.localStorage.setItem("monge3d.view", JSON.stringify({ studio: { environment: 0.75, groundShadow: true, background: "window", map: "sky", rotation: 0 } })));
  await page.reload();
  await open(JSON.stringify(older), "older.mprt");
  await sceneIs(/^0\.75\|shadow\|window\|sky\|/);
  await shot("older-part-browser-scene");
}
