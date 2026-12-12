// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Main process of the desktop shell (Electron): starts the engine, serves the built interface
// through the shared local server, and shows it in one window under the fixed origin
// `forge3d://app`. Bundled into one file by the package scripts, `electron` left external.
//
// Environment, for testing: MONGE3D_ENGINE (engine binary), MONGE3D_UI (the built interface),
// MONGE3D_USER_DATA (the window's user data, which `--mcp --attach` must be given too).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, net, protocol, safeStorage, screen, session, shell } from "electron";

import { EngineProcess } from "../../ui/dev/engineProcess.js";
import { batchArguments, runBatch, USAGE } from "./batch.mjs";
import { MCP_USAGE, mcpArguments, pageTools, startMcpPage } from "./mcp.mjs";
import { attachAddress, attachTokenFile, bridgeAttach, listenAttach } from "./mcpAttach.mjs";
import { lineWriter, mcpServer, serveLines, standardInput } from "./mcpServer.mjs";
import { makeProfile, removeProfile, sweepProfiles } from "./profiles.mjs";
import { colourShare, GPU_PREFERENCE_KEY, gpuLogLine, gpuPreferenceCommand, graphicsAdapters, parseRegQuery, readGpuSettings } from "./gpu.mjs";
import { holdQuit } from "./quit.mjs";
import { reopenFiles, relaunchArguments } from "./restart.mjs";
import { registerPartFiles } from "./partFiles.mjs";
import { llmEndpoint, registerLlm } from "./llmEndpoint.mjs";
import { registerRecent } from "./recent.mjs";
import { createAppServer } from "./server.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const iconFile = path.join(here, process.platform === "win32" ? "icon.ico" : "icon.png");
const icon = existsSync(iconFile) ? { icon: iconFile } : {};
const engineBinary = path.resolve(process.env.MONGE3D_ENGINE ?? path.join(here, "engine", process.platform === "win32" ? "monge3d-engine.exe" : "monge3d-engine"));
const uiRoot = path.resolve(process.env.MONGE3D_UI ?? path.join(here, "ui"));

// The page's storage (its autosave in IndexedDB, its preferences) belongs to its origin. A custom
// scheme gives an origin that no port, taken or free, can change from one launch to the next.
// It keeps the working name for good: the data stored under that origin would be lost with another.
const scheme = "forge3d";
const origin = `${scheme}://app`;
protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

app.setName("Monge3D");
// `--gpu-report=<file>`: no window shown, no engine; the graphics adapters and the times of a ray traced
// first image are written to the file, on the high-performance card unless `--gpu-report-default-card`.
// Its profile sits beside the file and is kept, so that a second run shows what the shader cache saved.
const reportFile = app.commandLine.getSwitchValue("gpu-report");
const batch = reportFile ? null : batchArguments(process.argv, process.cwd());
const mcp = reportFile || batch ? null : mcpArguments(process.argv, process.cwd());
// A batch run and an MCP server take no single-instance lock, so that they run beside an open window,
// and a profile of their own, whose storage no other instance holds. An attached server reads only
// the window's address and token in the window's.
const chosenUserData = process.env.MONGE3D_USER_DATA ? path.resolve(process.env.MONGE3D_USER_DATA) : null;
const windowUserData = chosenUserData ?? app.getPath("userData");
const throwaway = Boolean(batch || (mcp && !("error" in mcp)));
if (throwaway) sweepProfiles(os.tmpdir());
const batchProfile = throwaway ? makeProfile(os.tmpdir(), batch ? "monge3d-batch-" : "monge3d-mcp-") : null;
if (batchProfile) app.setPath("userData", batchProfile);
else if (reportFile) app.setPath("userData", path.join(path.dirname(path.resolve(reportFile)), "monge3d-gpu-report-profile"));
else if (chosenUserData) app.setPath("userData", chosenUserData);
else adoptFormerUserData();
const logFile = path.join(app.getPath("userData"), "desktop.log");
const gpuFile = path.join(app.getPath("userData"), "gpu.json");
const macroFile = path.join(app.getPath("userData"), "macros.json");
const gpuSettings = readGpuSettings(readText(gpuFile));
const highPerformance = reportFile ? !app.commandLine.hasSwitch("gpu-report-default-card") : gpuSettings.highPerformance;
let preferenceAdded = false;
// A batch run draws without the graphics card: none of its switches, and Windows' settings left as they are.
if (batch) startBatch(batch);
else if (mcp) startMcp(mcp);
else {
  openLog();
  // Chromium takes its switches before the app is ready, so the choices made in Preferences count from the next start.
  if (highPerformance) app.commandLine.appendSwitch("force_high_performance_gpu");
  preferenceAdded = applyWindowsGpuPreference(highPerformance);
  if (process.platform === "win32" && !app.commandLine.hasSwitch("use-angle")) app.commandLine.appendSwitch("use-angle", gpuSettings.graphicsInterface);
  // Chromium keeps compiled programs from one start to the next, but not one larger than its cache's bound (6 MB by default).
  app.commandLine.appendSwitch("gpu-program-cache-size-kb", String(64 * 1024));
  // A graphics process reset by a driver watchdog loses every WebGL context: its reason tells a timeout from a crash or a lack of memory.
  app.on("child-process-gone", (_event, details) => {
    if (details.type === "GPU") log(`Graphics process gone: ${details.reason}, exit code ${details.exitCode}`);
  });
  log(`Monge3D shell, Electron ${process.versions.electron}, Chrome ${process.versions.chrome}, ${process.platform} ${process.arch}, high-performance graphics card ${highPerformance ? "on" : "off"}, ANGLE ${app.commandLine.getSwitchValue("use-angle") || "default"}`);
  if (reportFile) void report(path.resolve(reportFile));
  else if (!app.requestSingleInstanceLock()) app.quit();
  else start();
}

/**
 * Without a window: the engine and the local server as for the window, the journal run in a page
 * shown in none (decision 338). The report goes to the standard output, and to `--report`.
 *
 * @param {import("./batch.mjs").BatchArguments | { error: string }} job
 */
function startBatch(job) {
  const out = (/** @type {string} */ line) => process.stdout.write(`${line}\n`);
  const leave = (/** @type {number} */ code) => {
    if (batchProfile) removeProfile(batchProfile);
    app.exit(code);
  };
  if ("error" in job) {
    out(`${job.error}\n${USAGE}`);
    app.whenReady().then(() => leave(2));
    return;
  }
  app.disableHardwareAcceleration();
  if (process.platform === "linux") app.commandLine.appendSwitch("ozone-platform", "headless");
  const engine = new EngineProcess(engineBinary);
  const token = randomBytes(32).toString("hex");
  const server = createAppServer({ uiRoot, engine, token });
  app.on("window-all-closed", () => undefined);
  app.whenReady().then(async () => {
    let code = 1;
    try {
      if (!existsSync(engineBinary)) throw new Error(`the engine is missing: ${engineBinary}`);
      const port = await listen(server);
      engine.ensure();
      serveScheme(port, token);
      code = await runBatch(job, { BrowserWindow, ipcMain, origin, preload: path.join(here, "batchPreload.cjs"), print: out });
    } catch (error) {
      out(`failed  ${error instanceof Error ? error.message : String(error)}`);
    }
    engine.dispose();
    server.close();
    leave(code);
  });
}

/**
 * `--mcp`: the protocol on stdin and stdout, which carries nothing else; the engine, the local
 * server and a page shown in no window as for a batch run, or, with `--attach`, the open window.
 *
 * @param {import("./mcp.mjs").McpArguments | { error: string }} job
 */
function startMcp(job) {
  console.log = console.info = console.debug = console.error;
  const warn = (/** @type {string} */ line) => void process.stderr.write(`${line}\n`);
  const leave = (/** @type {number} */ code) => {
    if (batchProfile) removeProfile(batchProfile);
    app.exit(code);
  };
  if ("error" in job) {
    warn(`${job.error}\n${MCP_USAGE}`);
    app.whenReady().then(() => leave(2));
    return;
  }
  app.disableHardwareAcceleration();
  if (process.platform === "linux") app.commandLine.appendSwitch("ozone-platform", "headless");
  app.on("window-all-closed", () => undefined);
  if (job.attach) {
    app.whenReady().then(async () => leave(await bridgeAttach({ address: attachAddress(windowUserData), tokenFile: attachTokenFile(windowUserData), input: standardInput(), output: process.stdout, warn })));
    return;
  }
  const engine = new EngineProcess(engineBinary);
  const token = randomBytes(32).toString("hex");
  const server = createAppServer({ uiRoot, engine, token });
  app.whenReady().then(async () => {
    let code = 1;
    try {
      if (!existsSync(engineBinary)) throw new Error(`the engine is missing: ${engineBinary}`);
      const port = await listen(server);
      engine.ensure();
      serveScheme(port, token);
      const page = await startMcpPage(job, { BrowserWindow, ipcMain, origin, preload: path.join(here, "mcpPreload.cjs"), warn });
      const served = mcpServer({ tools: page.tools, info: { name: "monge3d", version: app.getVersion() }, send: lineWriter(process.stdout) });
      code = await Promise.race([serveLines(standardInput(), served).then(() => 0), page.stopped.then(() => 1)]);
      page.close();
    } catch (error) {
      warn(`failed  ${error instanceof Error ? error.message : String(error)}`);
    }
    engine.dispose();
    server.close();
    leave(code);
  });
}

/** Serves the window's tools to `--mcp --attach`; a failure leaves the window as it is. */
function serveAttached(/** @type {() => BrowserWindow | undefined} */ windowOf) {
  const userData = app.getPath("userData");
  const tools = pageTools({
    ipcMain,
    contents: () => windowOf()?.webContents,
    accept: (event) => event.sender === windowOf()?.webContents && Boolean(event.senderFrame?.url.startsWith(`${origin}/`)),
  });
  const tokenFile = attachTokenFile(userData);
  const info = { name: "monge3d", version: app.getVersion() };
  const listening = listenAttach({ address: attachAddress(userData), tokenFile, open: (send) => mcpServer({ tools, info, send }) }).catch((error) => {
    log(`MCP attach not served: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  });
  app.on("will-quit", () => {
    tools.dispose();
    rmSync(tokenFile, { force: true });
    void listening.then((attached) => attached?.close());
  });
}

/**
 * @param {import("node:http").Server} server
 * @returns {Promise<number>}
 */
function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(/** @type {import("node:net").AddressInfo} */ (server.address()).port));
  });
}

/** The page's origin, served by the loopback server, every request carrying the shell's token. */
function serveScheme(/** @type {number} */ port, /** @type {string} */ token) {
  protocol.handle(scheme, (request) => {
    const url = new URL(request.url);
    if (url.host !== "app") return new Response(null, { status: 404 });
    const headers = new Headers(request.headers);
    headers.delete("origin");
    headers.set("x-monge3d-token", token);
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    return net.fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      // fetch requires `duplex` for a streamed body.
      duplex: hasBody ? "half" : undefined,
      bypassCustomProtocolHandlers: true,
    });
  });
}

/** `desktop.log` in the user data: what the shell and the page report about the graphics card, over the last starts. */
function openLog() {
  try {
    mkdirSync(path.dirname(logFile), { recursive: true });
    if (existsSync(logFile) && statSync(logFile).size > 256 * 1024) writeFileSync(logFile, "");
  } catch {
    // A log that cannot be written leaves the shell as it is.
  }
}

function log(/** @type {string} */ line) {
  try {
    appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // As in `openLog`.
  }
}

/**
 * Windows gives a process the card its Graphics settings name for the executable, which Chromium's
 * switch alone does not override on a laptop with two. Chromium's graphics process is this same
 * executable, started once the app is ready, so a value written now counts from this start.
 */
function applyWindowsGpuPreference(/** @type {boolean} */ on) {
  if (process.platform !== "win32") return false;
  const reg = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe");
  const exe = process.execPath;
  let current = null;
  try {
    current = parseRegQuery(execFileSync(reg, ["query", GPU_PREFERENCE_KEY, "/v", exe], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }), exe);
  } catch {
    // `reg query` fails when the value is absent.
  }
  const command = gpuPreferenceCommand(exe, on, current);
  if (!command) {
    log(`graphics settings for ${exe}: ${current ?? "none"}`);
    return false;
  }
  try {
    execFileSync(reg, command, { windowsHide: true, stdio: "ignore" });
    log(`graphics settings for ${exe}: ${command[0] === "add" ? "high performance" : "removed"} (was ${current ?? "none"})`);
    return command[0] === "add";
  } catch (error) {
    log(`graphics settings for ${exe} not written: ${error}`);
    return false;
  }
}

/** @type {Promise<unknown> | undefined} */
let gpuInfo;
/** Asked once the app is ready; "complete" is what names the adapters on Windows. */
function readGpuInfo() {
  gpuInfo ??= app.getGPUInfo("complete").then(
    (info) => (log(gpuLogLine(info)), info),
    (error) => (log(`gpu info: ${error}`), {}),
  );
  return gpuInfo;
}

/** The `--gpu-report` run: a hidden window traces the probe scene, then the shell writes what it found and quits. */
async function report(/** @type {string} */ file) {
  await app.whenReady();
  // Each probe window is closed before the next opens: the run quits by itself once written.
  app.on("window-all-closed", () => undefined);
  Menu.setApplicationMenu(null);
  const info = await readGpuInfo();
  const root = path.resolve(uiRoot);
  protocol.handle(scheme, (request) => {
    const url = new URL(request.url);
    const wanted = path.resolve(root, decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html");
    if (url.host !== "app" || !wanted.startsWith(root + path.sep)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(wanted).toString());
  });
  const window = new BrowserWindow({
    show: false,
    width: 960,
    height: 600,
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  const probe = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ error: "no answer from the page within 240 s" }), 240000);
    ipcMain.once("monge3d:probe-result", (_event, result) => (clearTimeout(timer), resolve(result)));
    window.loadURL(`${origin}/?probe=raytrace`).catch((error) => (clearTimeout(timer), resolve({ error: String(error) })));
  });
  log(`gpu report: ${JSON.stringify(probe)}`);
  window.destroy();
  /** @type {Record<string, unknown>} */
  const restore = {};
  for (const [name, settings] of /** @type {const} */ ([["bare", { throttle: true, redraw: false }], ["redraw", { throttle: true, redraw: true }], ["unthrottled", { throttle: false, redraw: false }], ["shell", { throttle: false, redraw: true }]])) {
    restore[name] = await restoreRun(settings).catch((error) => ({ error: String(error) }));
    log(`gpu report, restore ${name}: ${JSON.stringify(restore[name])}`);
  }
  const found = /** @type {{ auxAttributes?: unknown }} */ (info);
  const written = { electron: process.versions.electron, chrome: process.versions.chrome, highPerformance, adapters: graphicsAdapters(info), gpu: gpuLogLine(info), auxAttributes: found.auxAttributes ?? null, featureStatus: app.getGPUFeatureStatus(), probe, restore };
  try {
    writeFileSync(file, JSON.stringify(written, null, 2));
  } catch (error) {
    console.error(`Monge3D: the report was not written to ${file}: ${error}`);
  }
  // A report run's executable is usually a copy that does not stay.
  if (preferenceAdded) applyWindowsGpuPreference(false);
  // Chromium writes compiled programs to its disk cache a while after they are made: an exit at once would lose them.
  setTimeout(() => app.exit(0), 10000);
}

const RESTORE_TITLE = "Monge3D restore probe";
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A shown window whose left half the page paints and whose right half a WebGL canvas clears once
 * (`ui/src/render/restoreProbe.ts`), minimized then restored: the share of each half still in its
 * colour, as the compositor gives it (`capturePage`) and as Windows shows it (`desktopCapturer`).
 *
 * @param {{ throttle: boolean; redraw: boolean }} settings
 */
async function restoreRun({ throttle, redraw }) {
  const window = new BrowserWindow({
    title: RESTORE_TITLE,
    width: 800,
    height: 500,
    backgroundColor: "#000000",
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: throttle },
  });
  window.on("page-title-updated", (event) => event.preventDefault());
  if (redraw) repaintWhenShown(window);
  try {
    const ready = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 30000);
      ipcMain.once("monge3d:probe-result", (_event, result) => (clearTimeout(timer), resolve(result)));
    });
    await window.loadURL(`${origin}/?probe=restore&redraw=${redraw ? "on" : "off"}`);
    const started = await ready;
    if (!started) return { error: "the page did not draw" };
    await wait(1500);
    const before = await restoreShares(window);
    window.minimize();
    await wait(3000);
    const minimized = window.isMinimized();
    window.restore();
    await wait(2500);
    const after = await restoreShares(window);
    const record = await window.webContents.executeJavaScript("window.restoreProbe ?? null").catch(() => null);
    return { started, minimized, before, after, record };
  } finally {
    window.destroy();
  }
}

/** @param {BrowserWindow} window */
async function restoreShares(window) {
  /** @param {import("electron").NativeImage} image */
  const halves = (image) => {
    const bitmap = image.toBitmap();
    const size = image.getSize();
    const scale = Math.sqrt(bitmap.length / 4 / Math.max(size.width * size.height, 1));
    const width = Math.round(size.width * scale);
    const height = Math.round(size.height * scale);
    const near = (/** @type {readonly number[]} */ want) => (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => Math.abs(r - want[0]) < 40 && Math.abs(g - want[1]) < 40 && Math.abs(b - want[2]) < 40;
    const rows = { y: Math.round(height * 0.3), height: Math.round(height * 0.6) };
    const share = (/** @type {number} */ from, /** @type {readonly number[]} */ want) => Number(colourShare(bitmap, width, { x: Math.round(width * from), width: Math.round(width * 0.25), ...rows }, near(want)).toFixed(3));
    return { page: share(0.1, [46, 125, 50]), canvas: share(0.65, [230, 26, 26]) };
  };
  const compositor = halves(await window.webContents.capturePage());
  const sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 800, height: 500 } }).catch(() => []);
  const shown = sources.find((source) => source.name === RESTORE_TITLE);
  return { compositor, screen: shown ? halves(shown.thumbnail) : null };
}

/**
 * Windows may give a restored window back its surface without the last frame: Chromium is asked to
 * paint again, and the page to draw its graphics windows, which draw only when something changed.
 *
 * @param {BrowserWindow} window
 * @param {() => BrowserWindow | undefined} page the window whose page listens, `window` itself by default
 */
function repaintWhenShown(window, page = () => window) {
  const shown = () => {
    if (window.isDestroyed()) return;
    window.webContents.invalidate();
    const target = page();
    if (target && !target.isDestroyed()) target.webContents.send("monge3d:window-shown");
  };
  window.on("restore", shown);
  window.on("show", shown);
  window.on("maximize", shown);
  window.on("unmaximize", shown);
}

// `app.setName` decides the user data folder, so the folder of the working name (autosave, settings,
// `folders.json`) is copied whole once, while the new one does not exist. It runs before the
// single-instance lock and before the app is ready, both of which create the new folder.
function adoptFormerUserData() {
  const current = app.getPath("userData");
  const former = path.join(app.getPath("appData"), "forge3d");
  if (existsSync(current) || !existsSync(former)) return;
  try {
    cpSync(former, current, { recursive: true });
  } catch (error) {
    console.error(`Monge3D: the data of ${former} were not taken over: ${error}`);
  }
}

/** @returns {string | null} */
function readText(/** @type {string} */ file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** Kept for the next start; the other field of `gpu.json` stays as it is. */
function writeGpuSettings(/** @type {Partial<import("./gpu.mjs").GpuSettings>} */ patch) {
  writeFileSync(gpuFile, JSON.stringify({ ...readGpuSettings(readText(gpuFile)), ...patch }));
}

function fail(/** @type {string} */ message) {
  dialog.showErrorBox("Monge3D", message);
  app.exit(1);
}

/** Room for a hundred buttons, each holding a journal of the browser's size. */
const MAX_MACRO_BYTES = 25_000_000;

/** The names the page gives the windows of its floating frames. */
const FLOAT_NAME = /^monge3d-float-\d+$/;
const DIALOG_NAME = /^monge3d-dialog-\d+$/;

/**
 * A floating frame is framed by the system, so that it moves to another screen, maximizes and snaps
 * as any window does, and gets the main window's hardening: sandboxed, isolated, without Node.
 *
 * @returns {import("electron").BrowserWindowConstructorOptions}
 */
function floatOptions() {
  return {
    title: "Monge3D",
    backgroundColor: "#1c1d1f",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  };
}

/**
 * A dialog of its own: the page draws its title bar and moves it, so the system frames nothing; a
 * child of the main window, so it stays above it, and shown without taking the focus from it.
 *
 * @param {import("electron").BrowserWindow} parent
 * @returns {import("electron").BrowserWindowConstructorOptions}
 */
function dialogOptions(parent) {
  return {
    ...floatOptions(),
    parent,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    show: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
  };
}

function start() {
  /** @type {BrowserWindow | undefined} */
  let window;
  const engine = new EngineProcess(engineBinary);
  const token = randomBytes(32).toString("hex");
  // Tells the page a start of the program from a reload of its window: only a reload brings the parts back.
  const launch = randomBytes(8).toString("hex");
  const server = createAppServer({ uiRoot, engine, token });
  const splash = startupScreen(() => window);

  // Part files to open: those of this launch's command line, then those of every later launch.
  // They wait until the page says it listens, after its session is restored.
  const waiting = launchedFiles(process.argv, process.cwd());
  let listening = false;
  ipcMain.on("monge3d:open-files-ready", (event) => {
    if (!window || event.sender !== window.webContents || !event.senderFrame?.url.startsWith(`${origin}/`)) return;
    listening = true;
    if (waiting.length > 0) window.webContents.send("monge3d:open-files", waiting.splice(0));
  });

  // A dialog's window is moved by the shell: Chromium keeps a page's `moveTo` on the screen of the
  // window, so a dialog could not reach another screen. A place asked before its window exists waits.
  /** @type {Map<string, BrowserWindow>} */
  const dialogWindows = new Map();
  /** @type {Map<string, Partial<Electron.Rectangle>>} */
  const dialogPlaces = new Map();
  ipcMain.on("monge3d:place-dialog", (event, name, bounds) => {
    if (!window || event.sender !== window.webContents || !event.senderFrame?.url.startsWith(`${origin}/`)) return;
    if (typeof name !== "string" || !DIALOG_NAME.test(name) || typeof bounds !== "object" || bounds === null) return;
    /** @type {Partial<Electron.Rectangle>} */
    const rect = {};
    for (const key of /** @type {const} */ (["x", "y", "width", "height"])) {
      const value = bounds[key];
      if (Number.isFinite(value) && Math.abs(value) < 100000) rect[key] = Math.round(value);
    }
    if (rect.width !== undefined && rect.width < 1) delete rect.width;
    if (rect.height !== undefined && rect.height < 1) delete rect.height;
    const child = dialogWindows.get(name);
    if (child && !child.isDestroyed()) child.setBounds(rect);
    else if (dialogPlaces.size < 64) dialogPlaces.set(name, { ...dialogPlaces.get(name), ...rect });
  });

  app.on("second-instance", (_event, argv, workingDirectory) => {
    const files = launchedFiles(argv, workingDirectory);
    if (window && listening && files.length > 0) window.webContents.send("monge3d:open-files", files);
    else waiting.push(...files);
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(({ url, frameName }) => {
      // A floating frame of part windows: a blank window of the page's own origin, which the page fills itself.
      if (window && contents === window.webContents && (url === "" || url === "about:blank") && FLOAT_NAME.test(frameName)) {
          return { action: "allow", overrideBrowserWindowOptions: floatOptions() };
      }
      // A dialog dragged out of the main window: frameless, above its parent, placed and sized by the page.
      if (window && contents === window.webContents && (url === "" || url === "about:blank") && DIALOG_NAME.test(frameName)) {
        return { action: "allow", overrideBrowserWindowOptions: dialogOptions(window) };
      }
      openOutside(url);
      return { action: "deny" };
    });
    // A redirect and a navigation of a sub-frame are checked like the main frame's own.
    for (const kind of ["will-navigate", "will-redirect", "will-frame-navigate"]) {
      contents.on(/** @type {"will-navigate"} */ (kind), (event) => {
        if (!event.url.startsWith(`${origin}/`)) {
          event.preventDefault();
          openOutside(event.url);
        }
      });
    }
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => {
    engine.dispose();
    server.close();
    server.closeAllConnections();
  });
  process.on("exit", () => engine.dispose());

  app.whenReady().then(async () => {
    splash.tell({ lines: [{ name: "Monge3D", what: `desktop shell, Electron ${process.versions.electron}` }] });
    for (const [what, file] of [
      ["engine", engineBinary],
      ["interface", path.join(uiRoot, "index.html")],
    ]) {
      if (!existsSync(file)) return fail(`The ${what} is missing: ${file}`);
    }
    const port = await listen(server).catch((error) => fail(`The local server did not start: ${error instanceof Error ? error.message : String(error)}`));
    if (!server.listening || port === undefined) return;
    engine.ensure();
    splash.tell({ lines: [{ name: path.basename(engineBinary), what: "engine process started" }] });
    serveScheme(port, token);

    splash.open();
    registerPermissions();
    registerDialogs(() => window);
    const owner = ownerOf(() => window);
    ipcMain.handle("monge3d:launch", (event) => (owner(event), launch));
    ipcMain.handle("monge3d:set-high-performance-gpu", (event, on) => {
      owner(event);
      writeGpuSettings({ highPerformance: on === true });
      applyWindowsGpuPreference(on === true);
    });
    ipcMain.handle("monge3d:set-graphics-interface", (event, chosen) => {
      owner(event);
      if (chosen === "gl" || chosen === "d3d11") writeGpuSettings({ graphicsInterface: chosen });
    });
    ipcMain.handle("monge3d:restart", (event, files) => {
      owner(event);
      const args = relaunchArguments(process.argv, reopenFiles(files));
      log(`restart with ${args.length} argument(s)`);
      engine.dispose();
      app.relaunch({ args });
      app.exit(0);
    });
    ipcMain.handle("monge3d:graphics-interface", (event) => (owner(event), gpuSettings.graphicsInterface));
    ipcMain.handle("monge3d:screens", (event) => (owner(event), screen.getAllDisplays().map((display) => display.workArea)));
    ipcMain.handle("monge3d:graphics-cards", async (event) => (owner(event), graphicsAdapters(await readGpuInfo())));
    ipcMain.on("monge3d:log", (event, line) => {
      if (window && event.sender === window.webContents && typeof line === "string") log(`page: ${line.slice(0, 2000)}`);
    });
    // The page checks every button it reads back; here only the size and the kind are held to.
    ipcMain.handle("monge3d:read-macro-buttons", async (event) => (owner(event), readFile(macroFile, "utf8").catch(() => null)));
    ipcMain.handle("monge3d:write-macro-buttons", async (event, text) => {
      owner(event);
      if (typeof text !== "string" || text.length > MAX_MACRO_BYTES) throw new Error("the macro buttons are too large");
      await writeFile(macroFile, text, "utf8");
    });
    registerRecent(ownerOf(() => window), ipcMain, path.join(app.getPath("userData"), "recent.json"), app);
    registerLlm(owner, ipcMain, llmEndpoint({ store: path.join(app.getPath("userData"), "llm.json"), safeStorage, fetch: (url, init) => net.fetch(url, init) }));
    registerPartFiles(ownerOf(() => window), ipcMain, path.join(app.getPath("userData"), "folders.json"), path.join(app.getPath("documents"), "Monge3D", "Standard Parts"));
    serveAttached(() => window);
    const quit = holdQuit(app, ipcMain, owner);

    Menu.setApplicationMenu(null);
    window = new BrowserWindow({
      title: "Monge3D",
      ...icon,
      width: 1440,
      height: 900,
      show: false,
      backgroundColor: "#1c1d1f",
      webPreferences: {
        preload: path.join(here, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false,
        // Minimized, the page stays visible to itself: Chromium keeps the graphics windows' last frames, and a ray trace goes on.
        backgroundThrottling: false,
      },
    });
    window.on("page-title-updated", (event) => event.preventDefault());
    quit.watch(window);
    repaintWhenShown(window);
    // Shown when the page says it started; a page that never says so is shown all the same.
    window.webContents.once("did-finish-load", () => setTimeout(() => splash.showMain(), 15000));
    window.webContents.once("did-fail-load", () => splash.showMain());
    // A floating frame takes the title the page gives it, the names of the windows it shows.
    window.webContents.on("did-create-window", (child, { frameName }) => {
      child.removeMenu();
      repaintWhenShown(child, () => window);
      if (!DIALOG_NAME.test(frameName)) return;
      dialogWindows.set(frameName, child);
      child.once("closed", () => dialogWindows.get(frameName) === child && dialogWindows.delete(frameName));
      const asked = dialogPlaces.get(frameName);
      dialogPlaces.delete(frameName);
      if (asked) child.setBounds(asked);
      child.showInactive();
    });
    window.on("closed", () => {
      window = undefined;
      // The floating frames belong to the main window: closing it closes them, and the application quits.
      for (const other of BrowserWindow.getAllWindows()) other.destroy();
    });
    let reloaded = false;
    window.webContents.on("render-process-gone", (_event, details) => {
      quit.release();
      if (details.reason === "clean-exit") return;
      if (!reloaded && window) {
        reloaded = true;
        void window.loadURL(`${origin}/`);
      } else fail(`The window stopped (${details.reason}).`);
      splash.showMain();
    });
    void readGpuInfo();
    await window.loadURL(`${origin}/`);
    console.log(`Monge3D: window open on ${origin}/, loopback 127.0.0.1:${port}, engine ${engineBinary}`);
  });
}

/**
 * The frameless splash window (`ui/splash.html`): it plays what the shell and then the main window
 * report as they start, and the main window is shown, the splash closed, when it has played "Ready".
 *
 * @param {() => BrowserWindow | undefined} main
 */
function startupScreen(main) {
  /** @type {BrowserWindow | undefined} */
  let splash;
  /** @type {unknown[]} */
  const backlog = [];
  let listening = false;
  let shown = false;

  /** @param {unknown} event */
  const tell = (event) => {
    if (shown) return;
    backlog.push(event);
    if (listening && splash && !splash.isDestroyed()) splash.webContents.send("monge3d:splash-event", event);
  };
  const showMain = () => {
    const window = main();
    if (shown || !window) return;
    shown = true;
    window.show();
    if (splash && !splash.isDestroyed()) splash.close();
    splash = undefined;
  };

  ipcMain.handle("monge3d:splash-backlog", (event) => {
    if (!splash || event.sender !== splash.webContents) throw new Error("refused");
    listening = true;
    return backlog;
  });
  ipcMain.on("monge3d:splash-done", (event) => {
    if (splash && event.sender === splash.webContents) showMain();
  });
  ipcMain.on("monge3d:startup", (event, value) => {
    const window = main();
    if (!window || event.sender !== window.webContents || !event.senderFrame?.url.startsWith(`${origin}/`)) return;
    const checked = startupEvent(value);
    if (checked) tell(checked);
    // Without its splash window, the main one is shown as soon as the page is ready.
    if (checked && "ready" in checked && !splash) showMain();
  });

  return {
    tell,
    showMain,
    open() {
      splash = new BrowserWindow({
        title: "Monge3D",
        ...icon,
        width: 720,
        height: 450,
        frame: false,
        resizable: false,
        maximizable: false,
        fullscreenable: false,
        center: true,
        show: false,
        backgroundColor: "#16181b",
        webPreferences: {
          preload: path.join(here, "splashPreload.cjs"),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          spellcheck: false,
        },
      });
      splash.once("ready-to-show", () => splash?.show());
      splash.on("closed", () => {
        splash = undefined;
        showMain();
      });
      splash.webContents.once("did-fail-load", () => splash?.close());
      void splash.loadURL(`${origin}/splash.html`);
    },
  };
}

/**
 * A startup event of the page, as `SplashEvent` in `ui/src/splash/sequence.ts` has it, with short texts; anything else is dropped.
 *
 * @param {unknown} value
 * @returns {{ ready: true } | { lines: { name: string, what: string, quick: boolean }[] } | null}
 */
function startupEvent(value) {
  if (!value || typeof value !== "object") return null;
  const given = /** @type {{ ready?: unknown, lines?: unknown }} */ (value);
  if (given.ready === true) return { ready: true };
  if (!Array.isArray(given.lines) || given.lines.length > 4000) return null;
  const text = (/** @type {unknown} */ t) => (typeof t === "string" ? t.slice(0, 200) : "");
  return { lines: given.lines.filter((l) => l && typeof l === "object").map((l) => ({ name: text(l.name), what: text(l.what), quick: l.quick === true })) };
}

// The vendor ids `ui/src/app/spacemouse.ts` filters on (3Dconnexion, Logitech).
const spaceMouseVendors = [0x256f, 0x046d];

/** @param {{ origin?: string, requestingUrl?: string } | undefined} details */
function fromApp(details) {
  const from = details?.requestingUrl ?? details?.origin ?? "";
  return from === origin || from.startsWith(`${origin}/`);
}

// Everything is refused but the clipboard write and, from the page itself, a SpaceMouse over HID.
function registerPermissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(permission === "clipboard-sanitized-write" || (permission === "hid" && fromApp(details))),
  );
  ses.setPermissionCheckHandler((_contents, permission, requestingOrigin) => permission === "hid" && fromApp({ origin: requestingOrigin }));
  ses.setDevicePermissionHandler((details) => details.deviceType === "hid" && fromApp(details) && spaceMouseVendors.includes(/** @type {Electron.HIDDevice} */ (details.device).vendorId));
  ses.on("select-hid-device", (event, details, callback) => {
    event.preventDefault();
    const device = fromApp({ requestingUrl: details.frame?.url }) ? details.deviceList.find((d) => spaceMouseVendors.includes(d.vendorId)) : undefined;
    callback(device?.deviceId);
  });
}

/**
 * The part files named on a command line, as the file explorer gives them (`"%1"`, see
 * `packaging/windows/installer.nsi`) or a shell does: Chromium's switches and the app folder of a
 * development run are not `.mprt` files.
 *
 * @param {readonly string[]} argv
 * @param {string} cwd
 */
function launchedFiles(argv, cwd) {
  return argv
    .slice(1)
    .filter((arg) => !arg.startsWith("-") && /\.mprt$/i.test(arg))
    .flatMap((arg) => {
      try {
        // The Linux menu entry passes `%U`, URIs.
        const file = arg.startsWith("file://") ? fileURLToPath(arg) : path.resolve(cwd, arg);
        return existsSync(file) ? [file] : [];
      } catch {
        return [];
      }
    });
}

/** @param {string} url */
function openOutside(url) {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

/**
 * @param {unknown} value
 * @returns {Electron.FileFilter[] | undefined}
 */
function filters(value) {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((f) => f && typeof f.name === "string" && Array.isArray(f.extensions))
    .map((f) => ({ name: String(f.name), extensions: f.extensions.filter((/** @type {unknown} */ e) => typeof e === "string" && /^[\w*]+$/.test(e)) }));
}

/** @param {() => BrowserWindow | undefined} current */
function ownerOf(current) {
  /** @param {Electron.IpcMainInvokeEvent} event */
  return (event) => {
    const window = current();
    if (!window || event.sender !== window.webContents || !event.senderFrame?.url.startsWith(`${origin}/`)) throw new Error("refused");
    return window;
  };
}

/** @param {() => BrowserWindow | undefined} current */
function registerDialogs(current) {
  const owner = ownerOf(current);
  ipcMain.handle("monge3d:open-file", async (event, options) => {
    const window = owner(event);
    const result = await dialog.showOpenDialog(window, {
      title: typeof options?.title === "string" ? options.title : undefined,
      filters: filters(options?.filters),
      properties: ["openFile"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle("monge3d:save-file", async (event, options) => {
    const window = owner(event);
    const result = await dialog.showSaveDialog(window, {
      title: typeof options?.title === "string" ? options.title : undefined,
      defaultPath: typeof options?.defaultPath === "string" ? options.defaultPath : undefined,
      filters: filters(options?.filters),
      properties: ["showOverwriteConfirmation", "createDirectory"],
    });
    return result.canceled ? null : (result.filePath ?? null);
  });
}
