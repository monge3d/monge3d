// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tries the desktop shell on Linux, in the toolchain container: starts the staged folder of
// scripts/linux/package --stage-only through Playwright's Electron driver, plays the `firstpart`
// bench scenario in its window, checks that the page sees the desktop API and that the loopback
// server refuses a request without the shell's token, then closes the window, which asks Exit for
// the part left with changes, answers Exit Without Saving and expects the engine child to be gone. On the way, a part window is floated to a window of its own and closed.
//
// With --display, the shell opens on the display of the environment (DISPLAY, WAYLAND_DISPLAY)
// with the platform and GPU Chromium picks there (software WebGL where it gets none), its windows keep the size they open at, and the
// screens, the window bounds and the GPU it got are printed.
//
// Usage: node packaging/desktop/smoke.mjs <staged folder> [screenshot directory] [--display] [-- shell flags]
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const cut = process.argv.indexOf("--");
const own = cut < 0 ? process.argv.slice(2) : process.argv.slice(2, cut);
const extra = cut < 0 ? [] : process.argv.slice(cut + 1);
const display = own.includes("--display");
const [stage, shots = "/work/.logs/captures/desktop"] = own.filter((a) => a !== "--display");
if (!stage) {
  console.error("usage: node packaging/desktop/smoke.mjs <staged folder> [screenshot directory] [--display]");
  process.exit(2);
}
const { _electron: electron } = createRequire("/work/ui/package.json")("playwright");
const { default: firstpart } = await import("../../ui/dev/scenarios/firstpart.js");

/** @returns {string[]} */
const engines = () => {
  try {
    return execFileSync("pgrep", ["-f", path.join(stage, "resources/app/engine/monge3d-engine")], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
};

await rm(shots, { recursive: true, force: true });
await mkdir(shots, { recursive: true });
const problems = [];
// No display in the container: Chromium's headless platform, with software WebGL.
// A profile of its own: a part the last run left open would come back in the window.
const profile = await mkdtemp(path.join(os.tmpdir(), "monge3d-smoke-"));
const app = await electron.launch({
  executablePath: path.join(stage, "monge3d"),
  env: { ...process.env, XDG_CONFIG_HOME: profile },
  args: (display
    ? ["--enable-unsafe-swiftshader", "--disable-dev-shm-usage"]
    : ["--ozone-platform=headless", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-dev-shm-usage"]
  ).concat(extra),
});
app.process().on("exit", (code, signal) => console.log(`shell exited ${code ?? signal}`));
let output = "";
app.process().stdout?.on("data", (chunk) => {
  output += chunk;
  process.stdout.write(`shell| ${chunk}`);
});
app.process().stderr?.on("data", (chunk) => process.stdout.write(`shell| ${chunk}`));
let index = 0;
try {
  // The splash window comes first; the main one is the page at the root of the origin.
  const deadline = Date.now() + 30000;
  let page = app.windows().find((w) => w.url() === "forge3d://app/");
  while (!page && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    page = app.windows().find((w) => w.url() === "forge3d://app/");
  }
  if (!page) throw new Error("the main window did not open");
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (message) => message.type() === "error" && problems.push(`console error: ${message.text()}`));
  await page.waitForLoadState("load");
  if (!display) await page.setViewportSize({ width: 1440, height: 900 });
  const seen = await page.evaluate(() => ({ origin: location.origin, desktop: typeof window.monge3dDesktop?.openFile, node: typeof window.require }));
  console.log(`page ${JSON.stringify(seen)}`);
  if (seen.origin !== "forge3d://app") problems.push(`origin ${seen.origin}`);
  if (seen.desktop !== "function") problems.push("the desktop API is missing");
  if (seen.node !== "undefined") problems.push("the page sees Node's require");
  // The splash window closes once the page has played Ready, and the main window is then shown.
  const listWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ url: w.webContents.getURL(), title: w.getTitle(), visible: w.isVisible(), bounds: w.getBounds() })));
  for (let wait = 0; wait < 300 && !(await listWindows()).some((w) => w.url === "forge3d://app/" && w.visible); wait++) await new Promise((resolve) => setTimeout(resolve, 100));
  const windows = await listWindows();
  console.log(`windows ${JSON.stringify(windows)}`);
  const title = windows.find((w) => w.url === "forge3d://app/")?.title;
  if (!windows.some((w) => w.url === "forge3d://app/" && w.visible)) problems.push("the main window is not visible");
  if (windows.length !== 1) problems.push("the splash window is still open");
  if (title !== "Monge3D") problems.push(`window title ${title}`);
  if (engines().length === 0) problems.push("no engine child is running");
  if (display) {
    await app.evaluate(({ app, BrowserWindow }) => {
      const say = (what) => console.log(`event ${what} ${new Date().toISOString()}`);
      for (const w of BrowserWindow.getAllWindows()) {
        w.on("close", () => say("close"));
        w.on("unresponsive", () => say("unresponsive"));
      }
      app.on("browser-window-created", (_e, w) => w.on("close", () => say("close of a created window")));
      app.on("before-quit", () => say("before-quit"));
      app.on("child-process-gone", (_e, d) => say(`child-process-gone ${JSON.stringify(d)}`));
    });
    const where = await app.evaluate(({ app, screen, BrowserWindow }) => ({
      platform: process.env.XDG_SESSION_TYPE ?? null,
      ozone: app.commandLine.getSwitchValue("ozone-platform") || null,
      screens: screen.getAllDisplays().map((d) => ({ bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor })),
      windows: BrowserWindow.getAllWindows().map((w) => ({ bounds: w.getBounds(), content: w.getContentBounds(), maximized: w.isMaximized() })),
      gpu: app.getGPUFeatureStatus(),
    }));
    console.log(`display ${JSON.stringify(where)}`);
    const gl = await page.evaluate(() => {
      const c = document.createElement("canvas").getContext("webgl2");
      const info = c?.getExtension("WEBGL_debug_renderer_info");
      return { renderer: info ? c.getParameter(info.UNMASKED_RENDERER_WEBGL) : null, dpr: devicePixelRatio, inner: [innerWidth, innerHeight], fonts: getComputedStyle(document.body).fontFamily };
    });
    console.log(`webgl ${JSON.stringify(gl)}`);
    await page.screenshot({ path: path.join(shots, "00-opened.png") });
  }
  await firstpart(page, async (name) => {
    const file = path.join(shots, `${String(++index).padStart(2, "0")}-${name}.png`);
    await page.screenshot({ path: file });
    console.log(`capture ${file}`);
  });
  // A part window floated to a window of its own, active there, then closed: its tab docks back.
  const tabs = page.locator('[aria-label="Graphics windows"] [role="tab"]');
  const before = await tabs.count();
  await tabs.first().click({ button: "right" });
  const opened = app.waitForEvent("window");
  opened.catch(() => {});
  await page.getByRole("menuitem", { name: "Float Tab", exact: true }).click();
  const float = await opened;
  await float.locator("[data-float-windows] canvas").first().waitFor({ timeout: 15000 });
  await float.locator('[data-float-windows] section[data-active="true"]').waitFor({ timeout: 10000 }).catch(() => problems.push("the floating window is not the active one"));
  const floating = await listWindows();
  console.log(`floating ${JSON.stringify(floating)}`);
  await page.screenshot({ path: path.join(shots, `${String(++index).padStart(2, "0")}-main-while-floating.png`) });
  if (floating.length !== 2) problems.push(`${floating.length} windows while one floats`);
  if ((await tabs.count()) !== before - 1) problems.push("the floated tab is still in the main window");
  if ((await float.evaluate(() => typeof window.require)) !== "undefined") problems.push("the floating window sees Node's require");
  await float.screenshot({ path: path.join(shots, `${String(++index).padStart(2, "0")}-floating.png`) });
  console.log("capture floating window");
  await float.close();
  await page
    .waitForFunction((count) => document.querySelectorAll('[aria-label="Graphics windows"] [role="tab"]').length === count, before, { timeout: 10000 })
    .catch(() => problems.push("closing the floating window did not dock its tab"));
  // A dialog dragged past the main window's edge goes on in a window of its own; Escape there ends its command.
  await page.getByRole("button", { name: "Sketch", exact: true }).first().click();
  const grip = await page.getByRole("dialog").getByTestId("dialog-title").boundingBox();
  if (!grip) problems.push("the Create Sketch dialog did not open");
  else {
    const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const out = app.waitForEvent("window", { timeout: 10000 });
    out.catch(() => {});
    await page.mouse.move(grip.x + 40, grip.y + grip.height / 2);
    await page.mouse.down();
    // Steps of a few pixels, as a hand moves a mouse: the overshoot past the edge has to add up.
    await page.mouse.move(size.width + 260, grip.y + grip.height / 2, { steps: Math.ceil((size.width + 220 - grip.x) / 4) });
    const own = await out.catch(() => null);
    await page.mouse.up();
    if (!own) problems.push("a dialog dragged out of the main window got no window of its own");
    else {
      await own.locator('form[role="dialog"]').waitFor({ timeout: 10000 }).catch(() => problems.push("the dialog's own window does not hold it"));
      if ((await page.locator('form[role="dialog"]').count()) !== 0) problems.push("the dialog is still drawn in the main window");
      await own.screenshot({ path: path.join(shots, `${String(++index).padStart(2, "0")}-dialog-window.png`) }).catch(() => {});
      await own.locator('form[role="dialog"] input, form[role="dialog"] button').first().focus().catch(() => {});
      await own.keyboard.press("Escape");
      await own.waitForEvent("close", { timeout: 10000 }).catch(() => problems.push("Escape in the dialog's own window did not end its command"));
    }
  }
  const port = /loopback 127\.0\.0\.1:(\d+)/.exec(output)?.[1];
  if (!port) problems.push("the shell did not say its loopback port");
  else {
    const foreign = await fetch(`http://127.0.0.1:${port}/engine`, { method: "POST", body: "x" });
    if (foreign.status !== 403) problems.push(`a request without the token was answered ${foreign.status}`);
  }
  // The part left with changes: closing the window asks Exit, a second close keeps the question, Cancel keeps the
  // program, and Exit Without Saving quits.
  const closeMain = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === "forge3d://app/")?.close());
  const question = page.getByRole("alertdialog", { name: "Exit" });
  await closeMain();
  if (!(await question.waitFor({ timeout: 15000 }).then(() => true, () => false))) problems.push("closing the window with changes did not ask Exit");
  else {
    await closeMain();
    await page.waitForTimeout(500);
    if ((await question.count()) !== 1) problems.push("a second close did not keep the one question");
    await page.screenshot({ path: path.join(shots, `${String(++index).padStart(2, "0")}-exit-asked.png`) });
    await question.getByRole("button", { name: "Cancel" }).click();
    await page.waitForTimeout(500);
    if (!(await listWindows()).some((w) => w.url === "forge3d://app/")) problems.push("Cancel did not keep the window");
    if (engines().length === 0) problems.push("Cancel did not keep the engine");
    await closeMain();
    const quit = new Promise((resolve) => app.process().once("exit", resolve));
    await question.getByRole("button", { name: "Exit Without Saving" }).click();
    if (!(await Promise.race([quit.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 15000))]))) problems.push("Exit Without Saving did not quit");
  }
} catch (error) {
  problems.push(`scenario failed: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (app.process().exitCode === null && app.process().signalCode === null) await app.close();
}
await new Promise((resolve) => setTimeout(resolve, 1000));
if (engines().length > 0) problems.push("the engine still runs after the window was closed");
await rm(profile, { recursive: true, force: true });
for (const problem of problems) console.log(`FAIL ${problem}`);
console.log(problems.length === 0 ? "ok    desktop shell" : `${problems.length} problem(s)`);
process.exit(problems.length === 0 ? 0 : 1);
