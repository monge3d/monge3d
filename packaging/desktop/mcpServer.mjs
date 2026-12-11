// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Model Context Protocol as `Monge3D --mcp` serves it: JSON-RPC 2.0, one message per line
// (the stdio transport), only `initialize`, `ping`, `tools/list` and `tools/call` (decision 541).
// No Electron here, so that the protocol is tested in Node.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

/** Newest first; the first is answered to a client asking for one not listed. */
export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;
/** How often a tool call still running tells a client that gave a progress token that it is alive. */
export const PROGRESS_EVERY = 10_000;

/**
 * @typedef {{ name: string, description: string, inputSchema: object }} ToolDefinition
 * @typedef {{ content: unknown[], isError?: boolean }} ToolResult
 * @typedef {{ definitions(): Promise<readonly ToolDefinition[]>, instructions?(): Promise<string>, call(name: string, args: unknown): Promise<ToolResult> }} ToolBackend
 */

const isId = (/** @type {unknown} */ id) => typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
const isObject = (/** @type {unknown} */ value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A server answering each line it receives through `send`. Tool calls run one after the other,
 * in the order received, since they act on one part; the other requests are answered at once.
 *
 * A call whose `_meta` holds a `progressToken` is followed by `notifications/progress` every
 * `progressEvery` ms until it is answered: a client may then wait longer than its own time limit.
 *
 * @param {{ tools: ToolBackend, info: { name: string, version: string }, send: (message: object) => void, progressEvery?: number }} options
 */
export function mcpServer({ tools, info, send, progressEvery = PROGRESS_EVERY }) {
  /** @type {Promise<unknown>} */
  let calls = Promise.resolve();
  const reply = (/** @type {unknown} */ id, /** @type {unknown} */ result) => send({ jsonrpc: "2.0", id, result });
  const fail = (/** @type {unknown} */ id, /** @type {number} */ code, /** @type {string} */ message) => send({ jsonrpc: "2.0", id, error: { code, message } });

  /** @param {unknown} id @param {string} method @param {Record<string, unknown>} params */
  async function answer(id, method, params) {
    switch (method) {
      case "initialize": {
        const asked = params.protocolVersion;
        const protocolVersion = typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
        const instructions = (await tools.instructions?.()) ?? "";
        return reply(id, { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: info, ...(instructions ? { instructions } : {}) });
      }
      case "ping":
        return reply(id, {});
      case "tools/list":
        return reply(id, { tools: await tools.definitions() });
      case "tools/call": {
        const name = params.name;
        if (typeof name !== "string") return fail(id, INVALID_PARAMS, "tools/call takes the name of a tool");
        const args = params.arguments ?? {};
        if (!isObject(args)) return fail(id, INVALID_PARAMS, "the arguments of a tool are an object");
        const meta = isObject(params._meta) ? /** @type {Record<string, unknown>} */ (params._meta) : {};
        const token = meta.progressToken;
        const run = calls.then(async () => {
          if (!(await tools.definitions()).some((each) => each.name === name)) return fail(id, INVALID_PARAMS, `Unknown tool: ${name}`);
          let progress = 0;
          const started = Date.now();
          const beat = isId(token)
            ? setInterval(() => send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: ++progress, message: `${name} running for ${Math.round((Date.now() - started) / 1000)} s` } }), progressEvery)
            : null;
          try {
            reply(id, await tools.call(name, args));
          } finally {
            if (beat) clearInterval(beat);
          }
        });
        calls = run.catch(() => undefined);
        return run;
      }
      default:
        return fail(id, METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }

  return {
    /** @param {string} line */
    async receive(line) {
      if (line.trim() === "") return;
      /** @type {unknown} */
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return fail(null, PARSE_ERROR, "Parse error");
      }
      if (Array.isArray(message)) return fail(null, INVALID_REQUEST, "Batches are not supported");
      if (!isObject(message)) return fail(null, INVALID_REQUEST, "Invalid request");
      const request = /** @type {Record<string, unknown>} */ (message);
      // A response: the server sends no request, so none is awaited.
      if (request.method === undefined && ("result" in request || "error" in request)) return;
      const notification = !("id" in request);
      if (request.jsonrpc !== "2.0" || typeof request.method !== "string" || (!notification && !isId(request.id))) {
        return notification ? undefined : fail(isId(request.id) ? request.id : null, INVALID_REQUEST, "Invalid request");
      }
      if (notification) return;
      const params = request.params ?? {};
      if (!isObject(params)) return fail(request.id, INVALID_PARAMS, "params is an object");
      try {
        await answer(request.id, request.method, /** @type {Record<string, unknown>} */ (params));
      } catch (error) {
        fail(request.id, INTERNAL_ERROR, error instanceof Error ? error.message : String(error));
      }
    },
  };
}

/**
 * Feeds `server` the lines of `input` until it ends; resolves once every request has been answered.
 *
 * @param {NodeJS.ReadableStream} input
 * @param {{ receive(line: string): Promise<void> }} server
 * @returns {Promise<void>}
 */
export async function serveLines(input, server) {
  /** @type {Promise<void>[]} */
  const pending = [];
  for await (const line of createInterface({ input, crlfDelay: Infinity })) pending.push(server.receive(line));
  await Promise.all(pending);
}

/**
 * What the client writes to this process. In Electron's main process on Windows `process.stdin` is
 * a stream that ends at once, whatever the client gave: the handle itself is read instead.
 *
 * @returns {NodeJS.ReadableStream}
 */
export const standardInput = (platform = process.platform) => (platform === "win32" ? createReadStream("", { fd: 0, autoClose: false }) : process.stdin);

/** One message per line: `JSON.stringify` escapes every line break inside a string. */
export const lineWriter = (/** @type {NodeJS.WritableStream} */ output) => (/** @type {object} */ message) => void output.write(`${JSON.stringify(message)}\n`);
