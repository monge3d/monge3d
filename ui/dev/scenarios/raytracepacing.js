// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, more, okAndWait, orient, settled, status, tab, viewportBox } from "./helpers.js";

/**
 * Ray Traced Studio traces in batches sized by how long the GPU takes for them, the first one
 * small, and queues none while the last is on the GPU, a turn of the view included. Turned off and
 * on, it leaves nothing on the card. A lost context that does not come back stops it after a wait;
 * given back later, the rendering resumes by itself.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function raytracepacing(page, shot) {
  await page.setViewportSize({ width: 800, height: 560 });
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await tab(page, "Render");
  await settled(page);

  const viewport = page.getByTestId("viewport");
  const rayTraced = button(page, "Ray Traced Studio");
  const state = () => viewport.getAttribute("data-ray-traced");
  /** @returns {Promise<{ budget: number, pixels: number, sizedBy: number, ms: number, grid: number, tile: number, phase: string }>} */
  const pacing = async () => JSON.parse((await viewport.getAttribute("data-ray-pacing")) ?? "{}");
  const samplesAtLeast = (/** @type {number} */ count) => page.waitForFunction((want) => Number(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-samples") ?? -1) >= want, count, { polling: "raf", timeout: 240000 });
  const withinBudget = (/** @type {Awaited<ReturnType<typeof pacing>>} */ pace) => pace.pixels <= Math.max(pace.sizedBy, pace.tile);

  await rayTraced.click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-pacing") ?? "{}").pixels > 0, undefined, { polling: "raf", timeout: 240000 });
  const first = await pacing();
  check(first.phase === "first pass" && first.pixels <= first.sizedBy, `the first batch is the low resolution pass, within the first budget: ${JSON.stringify(first)}`);
  await samplesAtLeast(2);
  const settledPace = await pacing();
  check(settledPace.phase === "samples" && withinBudget(settledPace), `a full size batch stays within the budget it was sized by: ${JSON.stringify(settledPace)}`);
  console.log(`pacing, first batch ${JSON.stringify(first)}, after 2 samples ${JSON.stringify(settledPace)}`);

  // A turn of the view: each frame restarts the samples, and no batch goes past its budget.
  const box = await viewportBox(page);
  await page.mouse.move(box.cx, box.cy);
  await page.mouse.down({ button: "middle" });
  const seen = [];
  for (let step = 1; step <= 12; step++) {
    await page.mouse.move(box.cx + step * 10, box.cy - step * 3);
    await frames(page);
    seen.push(await pacing());
  }
  await page.mouse.up({ button: "middle" });
  check(seen.every(withinBudget), `while the view turns, every batch is within its budget: ${JSON.stringify(seen.at(-1))}`);
  await samplesAtLeast(1);
  check(/^Ray Traced Studio: \d+ \/ \d+ samples$/.test(await status(page)), `the samples count again after the turn: "${await status(page)}"`);
  await shot("after-turn");

  // Off and on: the card holds as many textures, geometries and programs after each run.
  /** @type {string[]} */
  const held = [];
  for (let run = 0; run < 3; run++) {
    await rayTraced.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "off");
    await settled(page);
    held.push((await viewport.getAttribute("data-gl-memory")) ?? "");
    await rayTraced.click();
    await samplesAtLeast(1);
  }
  console.log(`held on the card after each run (textures|geometries|programs): ${held.join(", ")}`);
  check(held.every((each) => each === held[0]), `nothing is left on the card from one run to the next: ${held.join(", ")}`);

  // A context that does not come back: the bar waits, then says Ray Traced Studio stopped.
  const extension = await page.evaluateHandle(() => document.querySelector('[data-testid="viewport"] canvas')?.getContext("webgl2")?.getExtension("WEBGL_lose_context"));
  const loseContext = (/** @type {"loseContext" | "restoreContext"} */ call) => extension.evaluate((lose, name) => lose?.[name](), call);
  const bar = page.getByTestId("ray-trace-bar");
  await loseContext("loseContext");
  await bar.getByText("Ray Traced Studio: graphics context lost, waiting for it to come back", { exact: true }).waitFor({ timeout: 10000 });
  check((await status(page)) === "Ray Traced Studio: graphics context lost, waiting for it to come back", `the status line says it waits: "${await status(page)}"`);
  await bar.getByText("Ray Traced Studio stopped: graphics context lost", { exact: true }).waitFor({ timeout: 30000 });
  check((await state()) === "failed", `a context that does not come back stops it, state ${await state()}`);
  await shot("context-not-back");
  // Given back after all, the rendering resumes and the status line says so until the first sample.
  await loseContext("restoreContext");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-ray-traced") === "on", undefined, { timeout: 60000 });
  const resumed = await status(page);
  check(resumed === "Ray Traced Studio: resumed, graphics context restored" || /^Ray Traced Studio: \d+ \/ \d+ samples$/.test(resumed), `the status line says it resumed: "${resumed}"`);
  await samplesAtLeast(1);
  await bar.getByRole("button", { name: "Pause" }).click();
  await shot("resumed");
}
