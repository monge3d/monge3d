// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, clickAt, field, more, okAndWait, orient, screenOf, settled, tab, typePoint } from "./helpers.js";

/**
 * Ray Traced Studio. A block of glossy red plastic behind a cylinder of clear glass, in a small
 * window, since software rendering takes seconds a sample. The samples refine while the view stays
 * still; the bar says Rendering from the press on, shows a first image at low resolution and the
 * progress; Pause keeps the image; a new view starts the samples again. Ray Traced Studio
 * Preferences are applied as changed and kept. High Resolution Image ray traces a small PNG for a
 * few samples off screen. A section view is traced cut and capped, and a Turntable of three frames
 * is ray traced through it. Out of Studio, a Turntable of three frames is ray traced at Draft, Studio
 * entered for it and left after. A scene of the palette and a floor on XC-ZC are shown; a mirror
 * floor kept with the part is traced, then a photographed environment turned by 90 degrees, then the
 * floor laid on a picked face. Shots follow a fixed number of samples.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function raytrace(page, shot) {
  await page.setViewportSize({ width: 960, height: 640 });
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "30");
  await field(page, "Height", "50");
  const create = page.getByRole("dialog");
  await typePoint(page, "Specify Point", ["40", "-30", null], create);
  await create.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Cylinder (2)");

  await tab(page, "Render");
  await button(page, "Visual Material").click();
  const dialog = page.getByRole("dialog", { name: "Visual Material" });
  const swatches = dialog.getByRole("listbox", { name: "Visual Materials" });
  await swatches.getByRole("option", { name: "Brushed Steel" }).waitFor();
  await navigator.getByText("Block (1)").click();
  await dialog.getByText("Select Body (1)").waitFor();
  await dialog.getByLabel("Category").selectOption("Plastics");
  await swatches.getByRole("option", { name: "Glossy Plastic Red" }).click();
  await dialog.getByRole("button", { name: "OK" }).click();
  await dialog.waitFor({ state: "detached" });
  await settled(page);
  await button(page, "Visual Material").click();
  await swatches.getByRole("option", { name: "Brushed Steel" }).waitFor();
  await navigator.getByText("Cylinder (2)").click();
  await dialog.getByText("Select Body (1)").waitFor();
  await dialog.getByLabel("Category").selectOption("Glass");
  await swatches.getByRole("option", { name: "Clear Glass" }).click();
  await dialog.getByRole("button", { name: "OK" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await settled(page);

  const samples = async () => Number((await viewport.getAttribute("data-ray-samples")) ?? "-1");
  /** Waits, frame by frame, until `count` samples are gathered, then stops them: what the shot shows is that count. */
  const gatherAndStop = async (/** @type {number} */ count) => {
    await page.waitForFunction((want) => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) >= want, count, { polling: "raf", timeout: 240000 });
    await page.getByTestId("ray-trace-bar").getByRole("button", { name: "Pause" }).click();
    await page.getByTestId("ray-trace-bar").getByText(/^Paused:/).waitFor();
  };

  const rayTraced = button(page, "Ray Traced Studio");
  check(await rayTraced.isEnabled(), `Ray Traced Studio should be available: ${await rayTraced.getAttribute("title")}`);
  await rayTraced.click();
  const bar = page.getByTestId("ray-trace-bar");
  check(/^Rendering\.\.\./.test((await bar.locator("span").first().textContent()) ?? ""), "the bar says Rendering from the press on");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "on", undefined, { timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.hasAttribute("data-ray-first-image"), undefined, { timeout: 120000 });
  const first = Number(await viewport.getAttribute("data-ray-first-image"));
  console.log(`ray traced: first image after ${first} ms`);
  // Software rendering: the shares of the phases are what is compared, never the times of a real card.
  const phases = JSON.parse((await viewport.getAttribute("data-ray-phases")) ?? "{}");
  console.log(`ray traced phases: ${JSON.stringify(phases)}`);
  check(["load", "scene", "compile", "first"].every((phase) => typeof phases[phase] === "number"), "each phase up to the first image is timed");
  check((await samples()) <= 1, "the first image shows before the first sample at full size is done");
  check((await bar.getByRole("progressbar").count()) === 1, "the bar has a progress gauge");
  await shot("first-image-progress");
  check((await viewport.getAttribute("data-render-style")) === "studio", "Ray Traced Studio draws over Studio");
  check((await rayTraced.getAttribute("aria-pressed")) === "true", "Ray Traced Studio shows pressed");
  check((await button(page, "Studio").getAttribute("aria-pressed")) === "false", "Studio is not pressed under Ray Traced Studio");
  await gatherAndStop(2);
  const stopped = await samples();
  check(stopped >= 2 && stopped <= 3, `the samples stop near 2, at ${stopped}`);
  await shot("trimetric-2-samples");
  await page.waitForTimeout(1500);
  check((await samples()) === stopped, "no sample is added once stopped");

  // A new view starts the samples again.
  await orient(page, "Front");
  await tab(page, "Render");
  await page.waitForFunction((before) => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) < before, stopped, { timeout: 30000 });
  await gatherAndStop(1);
  await shot("front-1-sample");

  // High Resolution Image, ray traced off screen.
  await orient(page, "Trimetric");
  await tab(page, "Render");
  await button(page, "High Resolution Image").click();
  const image = page.getByRole("dialog", { name: "High Resolution Image" });
  await image.getByLabel("File Name").fill("traced");
  check((await image.getByLabel("Rendering").inputValue()) === "rayTraced", "the image is ray traced when the window is");
  check((await image.getByLabel("Quality").inputValue()) === "medium", "the image is traced at Medium by default");
  check((await image.getByLabel("Samples").count()) === 0, "Samples shows for Custom only");
  await image.getByLabel("Quality").selectOption("custom");
  await image.getByLabel("Samples").fill("2");
  await image.getByLabel("Noise Threshold").fill("0");
  await image.getByLabel("Image Size").selectOption("frame");
  await field(page, "Width", "160");
  await field(page, "Height", "120");
  await shot("image-dialog");
  const download = page.waitForEvent("download", { timeout: 240000 });
  await image.getByRole("button", { name: "OK" }).click();
  const png = await download;
  check(png.suggestedFilename() === "traced.png", `the image is named ${png.suggestedFilename()}`);
  const bytes = await readFile(await png.path());
  check(bytes.subarray(1, 4).toString("latin1") === "PNG", "a PNG file is saved");
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  check(width === 160 && height === 120, `160 x 120 expected, got ${width} x ${height}`);
  await image.waitFor({ state: "detached" });
  await gatherAndStop(1);
  await shot("after-image");

  // Ray Traced Studio Preferences, from the bar: applied as changed and kept.
  await bar.getByRole("button", { name: "Preferences" }).click();
  const preferences = page.getByRole("dialog", { name: "Ray Traced Studio Preferences" });
  await preferences.waitFor();
  check(((await preferences.getByTestId("graphics-card").textContent()) ?? "").trim().length > 0, "the graphics card in use is named");
  await preferences.getByLabel("Samples").fill("2");
  await preferences.getByLabel("Render Scale").selectOption("0.5");
  await preferences.getByLabel("Maximum Bounces").fill("4");
  await shot("preferences");
  const kept = await page.evaluate(() => JSON.parse(window.localStorage.getItem("monge3d.rayTrace") ?? "null"));
  check(kept?.samples === 2 && kept?.renderScale === 0.5 && kept?.bounces === 4, `the preferences are kept: ${JSON.stringify(kept)}`);
  await bar.getByRole("button", { name: "Restart" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-state") === "done", undefined, { timeout: 240000 });
  check((await samples()) === 2, `the samples end at the target of 2, at ${await samples()}`);
  await bar.getByText(/^Done: 2 \/ 2 samples/).waitFor();
  check((await preferences.getByLabel("Time Limit").count()) === 0, "Time Limit shows for a time limited duration only");
  await preferences.getByLabel("Render Duration").selectOption("time");
  await preferences.getByLabel("Time Limit").fill("00:10:00");
  check((await preferences.getByLabel("Samples").count()) === 0, "Samples shows for a number of samples only");
  await shot("preferences-time-limited");
  await preferences.getByLabel("Render Duration").selectOption("samples");
  await preferences.getByLabel("Samples").fill("512");
  await preferences.getByLabel("Render Scale").selectOption("1");
  await preferences.getByLabel("Maximum Bounces").fill("8");
  await preferences.getByRole("button", { name: "Close", exact: true }).last().click();
  await preferences.waitFor({ state: "detached" });
  await gatherAndStop(1);

  // A user light kept with the part, traced, and the guided denoiser over the samples.
  await button(page, "Lights").click();
  const lights = page.getByRole("dialog", { name: "Lights" });
  await lights.getByLabel("New Light Type").selectOption("spot");
  await lights.getByRole("button", { name: "New", exact: true }).click();
  await lights.getByRole("button", { name: "OK" }).click();
  await lights.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-scene-lights") === "spot:observer");
  await gatherAndStop(2);
  await shot("spot-light-traced");
  // The denoiser is on by default: the same light without it.
  await button(page, "Denoiser").click();
  await settled(page);
  await shot("spot-light-not-denoised");
  await button(page, "Denoiser").click();

  // A section view traced: the top half cut away, the cut faces capped in the colour of each body.
  await tab(page, "View");
  await button(page, "Edit Section").click();
  const sectionDialog = page.getByRole("dialog");
  await sectionDialog.getByText("Section Curve Settings").waitFor();
  await sectionDialog.getByRole("button", { name: "OK", exact: true }).click();
  check(((await viewport.getAttribute("data-clip-section")) ?? "").startsWith("one:"), "the section is shown");
  await tab(page, "Render");
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) < 2, undefined, { timeout: 30000 });
  await gatherAndStop(2);
  await shot("section-traced");

  // Turntable ray traced, through the section: three frames of one sample each, encoded as WebM.
  const encoder = await page.evaluate(async () => {
    if (typeof window.VideoEncoder === "undefined") return false;
    const config = { codec: "vp09.00.31.08", width: 160, height: 120, framerate: 24, bitrate: 500000 };
    return (await window.VideoEncoder.isConfigSupported(config)).supported === true;
  });
  if (encoder) {
    await button(page, "Turntable").click();
    const movie = page.getByRole("dialog", { name: "Turntable" });
    await movie.getByLabel("File Name").fill("traced-spin");
    check((await movie.getByLabel("Rendering").inputValue()) === "rayTraced", "the movie is ray traced when the window is");
    await movie.getByLabel("Quality").selectOption("custom");
    await movie.getByLabel("Samples").fill("1");
    await movie.getByLabel("Size").selectOption("custom");
    await field(page, "Width", "160");
    await field(page, "Height", "120");
    await movie.getByLabel("Frames per Second").selectOption("24");
    await field(page, "Duration", "0.125");
    await shot("traced-movie-dialog");
    const saved = page.waitForEvent("download", { timeout: 240000 });
    await movie.getByRole("button", { name: "OK" }).click();
    const spin = await saved;
    check(spin.suggestedFilename() === "traced-spin.webm", `the movie is named ${spin.suggestedFilename()}`);
    const bytes = await readFile(await spin.path());
    const read = await page.evaluate(async (data) => {
      const webm = await import("/src/render/webm.ts");
      const summary = webm.summarizeWebm(Uint8Array.from(window.atob(data), (c) => c.charCodeAt(0)));
      return { frames: summary.frames, width: summary.width, height: summary.height };
    }, bytes.toString("base64"));
    check(read.frames === 3 && read.width === 160 && read.height === 120, `3 frames of 160 x 120 expected, got ${JSON.stringify(read)}`);
    await movie.waitFor({ state: "detached" });
  } else console.log("ray traced movie: no VP9 encoder in the capture browser, left out");
  await gatherAndStop(1);
  await shot("section-after-movie");
  await tab(page, "View");
  await button(page, "Clip Section").click();
  await tab(page, "Render");

  // A context lost while the shaders compile, as a reset graphics card does: the bar says so at once
  // and the window draws Studio again; pressed off and on, the rendering starts anew.
  const rayState = () => viewport.getAttribute("data-ray-traced");
  // The extension is taken while the context lives: a lost context gives no extension, so none to restore it.
  const extension = await page.evaluateHandle(() => document.querySelector('[data-testid="viewport"] canvas')?.getContext("webgl2")?.getExtension("WEBGL_lose_context"));
  const loseContext = (/** @type {"loseContext" | "restoreContext"} */ call) => extension.evaluate((lose, name) => lose?.[name](), call);
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "off");
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "on", undefined, { timeout: 60000 });
  await loseContext("loseContext");
  await bar.getByText("Ray Traced Studio stopped: graphics context lost", { exact: true }).waitFor({ timeout: 10000 });
  check((await rayState()) === "failed", `a lost context stops Ray Traced Studio, state ${await rayState()}`);
  await loseContext("restoreContext");
  await settled(page);
  await shot("context-lost");
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "off");
  check((await page.getByTestId("ray-trace-bar").count()) === 0, "the failure goes with Ray Traced Studio");
  await rayTraced.click();
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) >= 1, undefined, { timeout: 240000, polling: "raf" });
  await page.getByTestId("ray-trace-bar").getByRole("button", { name: "Pause" }).click();
  await shot("after-context-restored");

  // Pressed again, back to Studio; Studio pressed again leaves it.
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "off");
  check((await viewport.getAttribute("data-render-style")) === "studio", "Ray Traced Studio pressed again goes back to Studio");
  check((await page.getByTestId("ray-trace-bar").count()) === 0, "the sample counter goes with it");
  await settled(page);
  await shot("studio-again");

  // A scene of the palette, and the floor laid on XC-ZC under the part, from Scene Preferences.
  const palette = page.getByRole("combobox", { name: "Scene", exact: true });
  await palette.selectOption("Sunset");
  await settled(page);
  check(((await viewport.getAttribute("data-studio-scene")) ?? "").startsWith("1|shadow|environment|sunset|"), `the Sunset scene is shown: ${await viewport.getAttribute("data-studio-scene")}`);
  await shot("scene-sunset");
  await button(page, "Scene Preferences").click();
  const scenePreferences = page.getByRole("dialog", { name: "Scene Preferences" });
  const sceneIs = (/** @type {string} */ want) => page.waitForFunction((value) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-studio-scene") === value, want, { timeout: 30000 });
  const floorIs = (/** @type {string} */ want) => page.waitForFunction((value) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-floor") === value, want, { timeout: 30000 });
  await scenePreferences.getByLabel("Ground Plane").selectOption("xz");
  await sceneIs("1|shadow|environment|sunset|xz:under");
  await settled(page);
  check((await palette.inputValue()) === "Sunset", "the floor is no change of the scene");
  await shot("floor-on-y");
  await scenePreferences.getByLabel("Ground Plane").selectOption("xy");
  await sceneIs("1|shadow|environment|sunset|xy:under");

  // A reflecting floor, kept with the part, traced by the path tracer under the part.
  await scenePreferences.getByLabel("Ground Material").selectOption("mirror");
  await floorIs("mirror|0,0,1");
  await scenePreferences.getByLabel("Roughness").fill("0.05");
  await scenePreferences.getByLabel("Roughness").press("Enter");
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "on", undefined, { timeout: 60000 });
  await gatherAndStop(2);
  await shot("reflective-floor");

  // A photographed environment from the Scenes palette, turned about the floor's up.
  const scenes = scenePreferences;
  await scenes.getByRole("button", { name: "Venice Sunset" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-environment-loaded") === "venice_sunset", undefined, { timeout: 60000 });
  await scenes.getByLabel("Rotation").fill("90");
  await sceneIs("1|shadow|environment|venice_sunset@90|xy:under");
  check((await palette.inputValue()) === "Venice Sunset", "a turned environment is still its scene");
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) < 2, undefined, { timeout: 30000 });
  // Scene Preferences covers the sample bar in the bench's small window.
  await scenes.getByRole("button", { name: "Close", exact: true }).last().click();
  await gatherAndStop(2);
  await shot("hdri-scene");
  await button(page, "Scene Preferences").click();
  // Moved to the left edge, off the part to be picked in the bench's small window.
  const title = await scenePreferences.getByTestId("dialog-title").boundingBox();
  if (!title) throw new Error("the Preferences dialog has no title bar");
  await page.mouse.move(title.x + 60, title.y + title.height / 2);
  await page.mouse.down();
  await page.mouse.move(60, title.y + title.height / 2, { steps: 8 });
  await page.mouse.up();

  // The floor laid on a picked face: the back face of the block, so the part stands before a mirror wall.
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "off");
  await scenePreferences.getByLabel("Ground Plane").selectOption("face");
  await orient(page, "Back");
  await settled(page);
  const back = await screenOf(page, [20, 60, 20]);
  await clickAt(page, back.x, back.y);
  await floorIs("mirror|0,-1,0");
  await sceneIs("1|shadow|environment|venice_sunset@90|face:-60");
  // Out of the way of the sample bar, which it covers at the left edge.
  await scenePreferences.getByRole("button", { name: "Close", exact: true }).last().click();
  await orient(page, "Trimetric");
  await tab(page, "Render");
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "on", undefined, { timeout: 60000 });
  await gatherAndStop(2);
  await shot("floor-on-face");
  await rayTraced.click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "off");
  // The floor follows the face it was laid on: the block made wider, the mirror wall stands back with its face.
  await navigator.getByText("Block (1)").dblclick();
  await field(page, "Width (YC)", "70");
  await okAndWait(page, "Block (1)");
  await sceneIs("1|shadow|environment|venice_sunset@90|face:-70");
  await floorIs("mirror|0,-1,0");
  await settled(page);
  await shot("floor-follows-face");

  await tab(page, "Render");
  await button(page, "Scene Preferences").click();
  await scenePreferences.getByLabel("Ground Plane").selectOption("xy");
  await scenePreferences.getByLabel("Ground Material").selectOption("shadowCatcher");
  await floorIs("shadowCatcher|0,0,1");
  await scenePreferences.getByRole("button", { name: "Close", exact: true }).last().click();
  await palette.selectOption("Grey Studio");
  await button(page, "Studio").click();
  await settled(page);

  // Out of Studio, a movie can still be ray traced: Studio is entered for it and left after.
  if (encoder) {
    check((await viewport.getAttribute("data-render-style")) !== "studio", "Studio was left");
    await button(page, "Turntable").click();
    const movie = page.getByRole("dialog", { name: "Turntable" });
    await movie.getByLabel("File Name").fill("draft-spin");
    await movie.getByLabel("Rendering").selectOption("rayTraced");
    await movie.getByLabel("Quality").selectOption("draft");
    await movie.getByLabel("Size").selectOption("custom");
    await field(page, "Width", "160");
    await field(page, "Height", "120");
    await movie.getByLabel("Frames per Second").selectOption("24");
    await field(page, "Duration", "0.125");
    await shot("draft-movie-dialog");
    const saved = page.waitForEvent("download", { timeout: 480000 });
    await movie.getByRole("button", { name: "OK" }).click();
    const spin = await saved;
    check(spin.suggestedFilename() === "draft-spin.webm", `the movie is named ${spin.suggestedFilename()}`);
    await movie.waitFor({ state: "detached" });
    check((await viewport.getAttribute("data-render-style")) !== "studio", "the style left for the movie comes back");
    await settled(page);
    await shot("after-draft-movie");
  }
}
