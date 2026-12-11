// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Batch runs: `Monge3D --batch <journal.js or .py> [--params name=value ...] [--save] [--report <file>]
// <part files...>`. The shell reads the journal and each part, a page shown in no window runs the
// journal on it in the same worker sandbox as the window's, and only the shell writes, back to the
// files named here. Chromium's own switches on the command line are left to it.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const PARAM = /^([A-Za-z_$][A-Za-z0-9_$]*)=(.*)$/s;
const OWN = new Set(["--batch", "--params", "--save", "--report"]);

/**
 * @typedef {{ journal: string, params: Record<string, string>, save: boolean, report: string | null, files: string[] }} BatchArguments
 */

/**
 * The batch run a command line asks for: null without `--batch`, `{ error }` when it is malformed.
 *
 * @param {readonly string[]} argv
 * @param {string} cwd
 * @returns {BatchArguments | { error: string } | null}
 */
export function batchArguments(argv, cwd) {
  const at = argv.indexOf("--batch");
  if (at < 0) return null;
  const rest = argv.slice(at + 1);
  const journal = rest.shift();
  if (!journal || journal.startsWith("-") || !/\.(js|py)$/i.test(journal)) return { error: "--batch takes a journal file (.js or .py) first" };
  /** @type {Record<string, string>} */
  const params = Object.create(null);
  /** @type {string[]} */
  const files = [];
  let save = false;
  /** @type {string | null} */
  let report = null;
  let inParams = false;
  while (rest.length > 0) {
    const arg = /** @type {string} */ (rest.shift());
    if (arg === "--params") {
      inParams = true;
      continue;
    }
    const param = inParams ? PARAM.exec(arg) : null;
    if (param) {
      if (param[1] in params) return { error: `the parameter ${param[1]} is given twice` };
      params[/** @type {string} */ (param[1])] = /** @type {string} */ (param[2]);
      continue;
    }
    inParams = false;
    if (arg === "--save") save = true;
    else if (arg === "--report") {
      const file = rest.shift();
      if (!file || file.startsWith("-")) return { error: "--report takes a file" };
      report = path.resolve(cwd, file);
    } else if (arg.startsWith("-")) {
      if (OWN.has(arg)) return { error: `${arg} is given twice` };
    } else if (/\.mprt$/i.test(arg)) files.push(path.resolve(cwd, arg));
    else return { error: `${arg} is not a part file (.mprt)` };
  }
  if (files.length === 0) return { error: "--batch takes at least one part file (.mprt)" };
  return { journal: path.resolve(cwd, journal), params: { ...params }, save, report, files };
}

export const USAGE = "Usage: Monge3D --batch <journal.js|journal.py> [--params name=value ...] [--save] [--report <file>] <part files...>";

/**
 * The report's line for one part, then the lines the journal printed.
 *
 * @param {string} file
 * @param {{ ok: boolean, status: string, lines?: string[], saved?: boolean }} result
 */
export function reportLines(file, result) {
  const head = `${result.ok ? "ok    " : "failed"}  ${file}  ${result.ok ? (result.saved ? "saved" : result.status) : result.status}`;
  return [head, ...(result.lines ?? []).map((line) => `  > ${line}`)];
}

/** @param {{ ok: boolean }[]} results */
export function summaryLine(results) {
  const failed = results.filter((each) => !each.ok).length;
  return `${results.length} part${results.length === 1 ? "" : "s"}: ${results.length - failed} ok, ${failed} failed`;
}

/** 0 when every part ran, 1 when one failed or the run could not start. */
export const exitCode = (/** @type {{ ok: boolean }[]} */ results, started = true) => (started && results.every((each) => each.ok) ? 0 : 1);

/** A result the page sends: anything else is a failure, never a file written. */
function resultOf(/** @type {unknown} */ value) {
  const given = /** @type {Record<string, unknown>} */ (typeof value === "object" && value !== null ? value : {});
  return {
    ok: given.ok === true,
    status: typeof given.status === "string" ? given.status.slice(0, 10_000) : "no result",
    lines: Array.isArray(given.lines) ? given.lines.filter((line) => typeof line === "string").slice(0, 500) : [],
    content: given.ok === true && typeof given.content === "string" ? given.content : undefined,
  };
}

/**
 * Runs a batch in a page shown in no window, under `origin`, and resolves with the exit code.
 *
 * @param {BatchArguments} job
 * @param {{ BrowserWindow: typeof import("electron").BrowserWindow, ipcMain: import("electron").IpcMain, origin: string, preload: string, print: (line: string) => void }} shell
 * @returns {Promise<number>}
 */
export async function runBatch(job, { BrowserWindow, ipcMain, origin, preload, print }) {
  /** @type {string[]} */
  const written = [];
  const say = (/** @type {string} */ line) => {
    written.push(line);
    print(line);
  };
  let source;
  try {
    source = await readFile(job.journal, "utf8");
  } catch (error) {
    say(`failed  ${job.journal}  cannot be read: ${error instanceof Error ? error.message : String(error)}`);
    return finish(1);
  }
  /** @type {{ ok: boolean }[]} */
  const results = [];
  let index = -1;
  let started = true;
  const window = new BrowserWindow({
    show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, sandbox: true, webSecurity: true, spellcheck: false },
  });
  const ours = (/** @type {import("electron").IpcMainInvokeEvent | import("electron").IpcMainEvent} */ event) =>
    event.sender === window.webContents && Boolean(event.senderFrame?.url.startsWith(`${origin}/`));
  /** @type {(code: number) => void} */
  let end = () => {};
  const ended = new Promise((resolve) => (end = resolve));

  ipcMain.handle("monge3d-batch:job", (event) => (ours(event) ? { source, language: /\.py$/i.test(job.journal) ? "python" : "javascript", params: job.params, save: job.save } : null));
  ipcMain.handle("monge3d-batch:next", async (event) => {
    if (!ours(event)) return null;
    while (++index < job.files.length) {
      const file = /** @type {string} */ (job.files[index]);
      try {
        return { content: await readFile(file, "utf8") };
      } catch (error) {
        results.push({ ok: false });
        for (const line of reportLines(file, { ok: false, status: `cannot be read: ${error instanceof Error ? error.message : String(error)}` })) say(line);
      }
    }
    return null;
  });
  ipcMain.handle("monge3d-batch:result", async (event, value) => {
    if (!ours(event) || index < 0 || index >= job.files.length) return;
    const file = /** @type {string} */ (job.files[index]);
    const result = resultOf(value);
    let saved = false;
    if (result.content !== undefined) {
      try {
        await writeFile(file, result.content, "utf8");
        saved = true;
      } catch (error) {
        Object.assign(result, { ok: false, status: `not saved: ${error instanceof Error ? error.message : String(error)}` });
      }
    }
    results.push(result);
    for (const line of reportLines(file, { ...result, saved })) say(line);
  });
  ipcMain.on("monge3d-batch:fail", (event, message) => {
    if (!ours(event)) return;
    started = false;
    say(`failed  ${job.journal}  ${typeof message === "string" ? message.slice(0, 10_000) : "refused"}`);
    end(1);
  });
  ipcMain.on("monge3d-batch:done", (event) => ours(event) && end(exitCode(results)));
  window.webContents.on("render-process-gone", (_event, details) => {
    say(`failed  the batch page stopped (${details.reason})`);
    end(1);
  });
  window.webContents.once("did-fail-load", (_event, _code, description) => {
    say(`failed  the batch page did not load (${description})`);
    end(1);
  });
  await window.loadURL(`${origin}/batch.html`).catch(() => undefined);
  const code = /** @type {number} */ (await ended);
  window.destroy();
  if (started) say(summaryLine(results));
  return finish(code);

  async function finish(/** @type {number} */ code) {
    if (job.report) await writeFile(job.report, `${written.join("\n")}\n`, "utf8").catch(() => print(`the report could not be written to ${job.report}`));
    return code;
  }
}
