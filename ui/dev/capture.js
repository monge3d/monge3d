// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
/* global document -- read inside the page, in the function given to page.evaluate */
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { chromium } from "playwright";
import { createServer } from "vite";

// Visual bench: serves the interface, drives it in a headless browser through
// one scenario and saves screenshots. WebGL is rendered in software, so the
// images show what is drawn, not how fast: this is no measure of fluidity.
//
// Usage: node dev/capture.js <scenario> [output directory]
//        node dev/capture.js --all [--jobs N]   every scenario, N at a time (default 1), each
//        worker in a browser of its own: software WebGL renders in the browser's one GPU process,
//        so workers sharing a browser queue behind it

// The engine the bench runs against can be set aside once with "--keep-engine" (a copy of the one
// last built) and is then used by every later run, whatever happens to the engine being worked on
// and to the pinned one, which cannot be replaced while the development server runs it.
const keptEngine = "/work/build/bench/monge3d-engine";
if (process.argv[2] === "--keep-engine") {
  await mkdir(path.dirname(keptEngine), { recursive: true });
  await copyFile("/work/build/dev/engine/monge3d-engine", `${keptEngine}.new`);
  await rename(`${keptEngine}.new`, keptEngine);
  console.log(`kept ${keptEngine}`);
  process.exit(0);
}
if (process.argv[2] === "--forget-engine") {
  await rm(keptEngine, { force: true });
  process.exit(0);
}
if (existsSync(keptEngine)) process.env.ENGINE_BIN = keptEngine;

// The servers made below let a scenario restart and taint their engine (`engineBridge`); the development
// server published by compose.yaml never does.
process.env.MONGE3D_BENCH = "1";

const browserArgs = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-dev-shm-usage"];

/**
 * Serves the interface on its own port, with an engine of its own: a scenario that restarts the
 * engine must not pull it from under another one running at the same time.
 *
 * @param {number} port
 */
async function serve(port) {
  // The page under test must not change while it is driven: without this, a source file saved during a
  // run is hot-reloaded into the page, which resets the state of the application under the scenario.
  const server = await createServer({ server: { host: "127.0.0.1", port, strictPort: true, hmr: false, watch: null }, logLevel: "warn" });
  await server.listen();
  return server;
}

/**
 * Plays one scenario in a fresh browser context, so that nothing stored by another one is seen.
 *
 * @param {import("playwright").Browser} browser
 * @param {number} port
 * @param {string} name
 * @param {string} outputDirectory
 * @param {(line: string) => void} log
 * @returns {Promise<string[]>} the problems met, none when the scenario passed
 */
async function play(browser, port, name, outputDirectory, log) {
  const { default: scenario, locale, answersFixPrompt } = await import(`./scenarios/${name}.js`);
  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(outputDirectory, { recursive: true });
  /** @type {string[]} */
  const problems = [];
  // The engine outlives the browser context: parts opened by the previous scenario would still be
  // offered, under the same names, to this one (Add Component, Open), so each starts on a new engine.
  const restarted = await fetch(`http://127.0.0.1:${port}/engine/restart`, { method: "POST" });
  if (restarted.status !== 204) problems.push(`the engine could not be restarted before the scenario: ${restarted.status}`);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: locale ?? "en-US" });
  const page = await context.newPage();
  try {
    page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
    // A part with changes holds a reload with the browser's own question, which a scenario always answers Leave.
    page.on("dialog", (dialog) => void (dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss()));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`console error: ${message.text()}`);
    });
    let index = 0;
    /**
     * @param {string} shotName
     * @param {{ clip?: { x: number, y: number, width: number, height: number }, density?: number, of?: import("playwright").Page }} [options] a part of the page only, at `density` pixels to the pixel; `of` another window of the page, a popup
     */
    const shot = async (shotName, { of, ...options } = {}) => {
      if (of) {
        const file = path.join(outputDirectory, `${String(++index).padStart(2, "0")}-${shotName}.png`);
        await of.screenshot({ path: file, timeout: 60000, ...options });
        log(`capture ${path.relative(path.resolve(".."), file)}`);
        return;
      }
      const file = path.join(outputDirectory, `${String(++index).padStart(2, "0")}-${shotName}.png`);
      if (options.density && options.clip) {
        // Playwright's own screenshot scales back to the density it set: the page is drawn and taken through the protocol.
        const cdp = await page.context().newCDPSession(page);
        const size = page.viewportSize() ?? { width: 1440, height: 900 };
        await cdp.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: options.density, mobile: false });
        await page.waitForTimeout(800);
        const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip: { ...options.clip, scale: 1 } });
        await writeFile(file, Buffer.from(data, "base64"));
        await cdp.send("Emulation.clearDeviceMetricsOverride");
        await cdp.detach();
        log(`capture ${path.relative(path.resolve(".."), file)}`);
        return;
      }
      // A screenshot waits for a rendered frame, which a page busy with software WebGL on a loaded machine delivers late.
      await page.screenshot({ path: file, timeout: 60000, ...options }).catch(() => page.screenshot({ path: file, timeout: 60000, ...options }));
      log(`capture ${path.relative(path.resolve(".."), file)}`);
    };
    // The Fix offered on the first component added is declined, unless the scenario answers it itself.
    if (!answersFixPrompt) await page.addLocatorHandler(page.getByRole("alertdialog", { name: "Create Fix Constraint" }), (prompt) => prompt.getByRole("button", { name: "Cancel" }).click(), { noWaitAfter: true });
    await page.goto(`http://127.0.0.1:${port}/`);
    await scenario(page, shot);
  } catch (error) {
    problems.push(`scenario failed: ${error instanceof Error ? error.message : String(error)}`);
    // What the interface said when the scenario gave up.
    const said = await page
      .evaluate(() => ({
        cue: document.querySelector('[aria-label="Cue"]')?.textContent,
        status: document.querySelector('[aria-label="Status"]')?.textContent,
        hover: document.querySelector('[data-testid="viewport"]')?.getAttribute("data-hover"),
        alerts: [...document.querySelectorAll('[role="alert"], [role="alertdialog"]')].map((element) => element.textContent),
      }))
      .catch(() => null);
    if (said) problems.push(`at that moment: ${JSON.stringify(said)}`);
    // What the interface looked like when the scenario gave up.
    await page.screenshot({ path: path.join(outputDirectory, "failure.png") }).catch(() => {});
  } finally {
    await context.close();
  }
  return problems;
}

if (process.argv[2] === "--all") {
  const jobsAt = process.argv.indexOf("--jobs");
  const jobs = Math.max(1, Number(jobsAt > 0 ? process.argv[jobsAt + 1] : 1) || 1);
  const queue = (await readdir("dev/scenarios"))
    .filter((file) => file.endsWith(".js") && file !== "helpers.js")
    .map((file) => file.slice(0, -3))
    .sort();
  const total = queue.length;
  /** @type {string[]} */
  const failed = [];
  const started = Date.now();
  /** @param {number} worker */
  const work = async (worker) => {
    const browser = await chromium.launch({ args: browserArgs });
    const server = await serve(5180 + worker);
    try {
      for (let name = queue.shift(); name; name = queue.shift()) {
        const begun = Date.now();
        const problems = await play(browser, 5180 + worker, name, path.resolve(`../.logs/captures/${name}`), () => {});
        const seconds = Math.round((Date.now() - begun) / 1000);
        if (problems.length === 0) console.log(`ok    ${name} (${seconds} s)`);
        else {
          failed.push(name);
          console.log(`FAIL  ${name} (${seconds} s)`);
          for (const problem of problems) console.log(`      ${problem}`);
        }
      }
    } finally {
      await server.close();
      await browser.close();
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, total) }, (_, worker) => work(worker)));
  const minutes = ((Date.now() - started) / 60000).toFixed(1);
  console.log(failed.length === 0 ? `GREEN  ${total} scenarios in ${minutes} min` : `RED    ${failed.length} of ${total} scenarios failed: ${failed.join(" ")}`);
  process.exit(failed.length === 0 ? 0 : 1);
}

const scenarioName = process.argv[2];
if (!scenarioName) {
  console.error("usage: node dev/capture.js <scenario> [output directory] | --all [--jobs N]");
  process.exit(2);
}
const server = await serve(5180);
const browser = await chromium.launch({ args: browserArgs });
/** @type {string[]} */
let problems;
try {
  problems = await play(browser, 5180, scenarioName, path.resolve(process.argv[3] ?? `../.logs/captures/${scenarioName}`), (line) => console.log(line));
} finally {
  await browser.close();
  await server.close();
}
for (const problem of problems) console.error(problem);
process.exit(problems.length > 0 ? 1 : 0);
