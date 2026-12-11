// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// `Monge3D --mcp [part files...]`: the tools of `ui/src/llm/` served to an MCP client over stdio by
// a page shown in no window, as a batch run does (decision 346); `--mcp --attach`: by the open
// window instead (`mcpAttach.mjs`). The page answers the calls, and only the shell writes, back to
// the files of its command line.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const MCP_USAGE = "Usage: Monge3D --mcp [part files...] | Monge3D --mcp --attach";

/**
 * @typedef {{ attach: boolean, files: string[] }} McpArguments
 */

/**
 * The server a command line asks for: null without `--mcp`, `{ error }` when it is malformed.
 * Chromium's own switches are left to it.
 *
 * @param {readonly string[]} argv
 * @param {string} cwd
 * @returns {McpArguments | { error: string } | null}
 */
export function mcpArguments(argv, cwd) {
  const at = argv.indexOf("--mcp");
  if (at < 0) return null;
  /** @type {string[]} */
  const files = [];
  let attach = false;
  for (const arg of argv.slice(at + 1)) {
    if (arg === "--attach") attach = true;
    else if (arg === "--mcp") return { error: "--mcp is given twice" };
    else if (arg.startsWith("-")) continue;
    else if (/\.mprt$/i.test(arg)) files.push(path.resolve(cwd, arg));
    else return { error: `${arg} is not a part file (.mprt)` };
  }
  if (attach && files.length > 0) return { error: "--attach takes no part file: the window's parts are served" };
  return { attach, files };
}

const NO_RESULT = { content: [{ type: "text", text: "the page gave no result" }], isError: true };

/** A result the page sends, in the shape of the protocol's or replaced by a failure. */
function resultOf(/** @type {unknown} */ value) {
  const given = /** @type {Record<string, unknown>} */ (typeof value === "object" && value !== null ? value : {});
  if (!Array.isArray(given.content)) return NO_RESULT;
  return { content: given.content, ...(given.isError === true ? { isError: true } : {}) };
}

/**
 * The tools of the page in `contents`, as `mcpServer` calls them. The page says it serves by
 * `monge3d-mcp:ready` with its definitions, again after a reload; a call it cannot answer any more
 * fails.
 *
 * @param {{ ipcMain: import("electron").IpcMain, contents: () => import("electron").WebContents | undefined, accept: (event: import("electron").IpcMainEvent) => boolean }} options
 * @returns {import("./mcpServer.mjs").ToolBackend & { dispose(): void }}
 */
export function pageTools({ ipcMain, contents, accept }) {
  /** @type {(definitions: import("./mcpServer.mjs").ToolDefinition[]) => void} */
  let ready = () => {};
  /** @type {Promise<import("./mcpServer.mjs").ToolDefinition[]>} */
  let definitions = new Promise((resolve) => (ready = resolve));
  let next = 0;
  /** @type {Map<number, (result: import("./mcpServer.mjs").ToolResult) => void>} */
  const waiting = new Map();
  const fail = (/** @type {string} */ text) => {
    for (const settle of waiting.values()) settle({ content: [{ type: "text", text }], isError: true });
    waiting.clear();
  };
  let instructions = "";
  /** @param {import("electron").IpcMainEvent} event @param {unknown} given @param {unknown} text */
  const onReady = (event, given, text) => {
    if (!accept(event) || !Array.isArray(given)) return;
    fail("the page was reloaded");
    const list = JSON.parse(JSON.stringify(given));
    instructions = typeof text === "string" ? text : "";
    ready(list);
    definitions = Promise.resolve(list);
  };
  /** @param {import("electron").IpcMainEvent} event @param {unknown} id @param {unknown} result */
  const onResult = (event, id, result) => {
    if (!accept(event) || typeof id !== "number") return;
    waiting.get(id)?.(resultOf(result));
    waiting.delete(id);
  };
  ipcMain.on("monge3d-mcp:ready", onReady);
  ipcMain.on("monge3d-mcp:result", onResult);
  return {
    definitions: () => definitions,
    instructions: () => definitions.then(() => instructions),
    call(name, args) {
      const target = contents();
      if (!target || target.isDestroyed()) return Promise.resolve({ content: [{ type: "text", text: "the page is closed" }], isError: true });
      const id = ++next;
      return new Promise((resolve) => {
        waiting.set(id, resolve);
        target.send("monge3d-mcp:call", id, name, args);
      });
    },
    dispose() {
      fail("the page is closed");
      ready([]);
      ipcMain.removeListener("monge3d-mcp:ready", onReady);
      ipcMain.removeListener("monge3d-mcp:result", onResult);
    },
  };
}

/**
 * The page of `--mcp` without `--attach`, shown in no window: it opens the files of the command
 * line, which the shell reads for it, and saves back to them only. Resolves with the tools it
 * serves and a promise that settles when the page stops.
 *
 * @param {McpArguments} job
 * @param {{ BrowserWindow: typeof import("electron").BrowserWindow, ipcMain: import("electron").IpcMain, origin: string, preload: string, warn: (line: string) => void }} shell
 */
export async function startMcpPage(job, { BrowserWindow, ipcMain, origin, preload, warn }) {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, sandbox: true, webSecurity: true, spellcheck: false },
  });
  const ours = (/** @type {import("electron").IpcMainInvokeEvent | import("electron").IpcMainEvent} */ event) =>
    event.sender === window.webContents && Boolean(event.senderFrame?.url.startsWith(`${origin}/`));
  /** @type {(reason: string) => void} */
  let stop = () => {};
  /** @type {Promise<string>} */
  const stopped = new Promise((resolve) => (stop = resolve));

  ipcMain.handle("monge3d-mcp:parts", async (event) => {
    if (!ours(event)) return null;
    /** @type {{ name: string, content: string }[]} */
    const parts = [];
    for (const file of job.files) parts.push({ name: path.basename(file, path.extname(file)), content: await readFile(file, "utf8") });
    return parts;
  });
  ipcMain.handle("monge3d-mcp:save", async (event, index, content) => {
    if (!ours(event)) return;
    const file = typeof index === "number" ? job.files[index] : undefined;
    if (file === undefined || typeof content !== "string") throw new Error("this part has no file of its own");
    await writeFile(file, content, "utf8");
  });
  ipcMain.on("monge3d-mcp:fail", (event, message) => ours(event) && stop(typeof message === "string" ? message.slice(0, 10_000) : "refused"));
  const tools = pageTools({ ipcMain, contents: () => (window.isDestroyed() ? undefined : window.webContents), accept: ours });
  window.webContents.on("render-process-gone", (_event, details) => stop(`the page stopped (${details.reason})`));
  window.webContents.once("did-fail-load", (_event, _code, description) => stop(`the page did not load (${description})`));
  void stopped.then((reason) => {
    warn(reason);
    tools.dispose();
  });
  await window.loadURL(`${origin}/mcp.html`).catch(() => undefined);
  return {
    tools,
    stopped,
    close() {
      tools.dispose();
      if (!window.isDestroyed()) window.destroy();
    },
  };
}
