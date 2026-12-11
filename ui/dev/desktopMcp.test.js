// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtempSync, rmSync, statSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it } from "vitest";

import { mcpArguments } from "../../packaging/desktop/mcp.mjs";
import { attachAddress, attachTokenFile, bridgeAttach, listenAttach } from "../../packaging/desktop/mcpAttach.mjs";
import { lineWriter, mcpServer, serveLines, standardInput } from "../../packaging/desktop/mcpServer.mjs";

const { setTimeout } = globalThis;

const DEFINITIONS = [{ name: "describe_part", description: "d", inputSchema: { type: "object", properties: {} } }];

/** A backend whose calls answer in the order `delays` gives, to show that they still run one by one. */
function backend(/** @type {number[]} */ delays = []) {
  /** @type {string[]} */
  const log = [];
  return {
    log,
    tools: {
      definitions: async () => DEFINITIONS,
      call: async (/** @type {string} */ name, /** @type {any} */ args) => {
        log.push(`start ${args.n ?? ""}`);
        await new Promise((resolve) => setTimeout(resolve, delays.shift() ?? 0));
        log.push(`end ${args.n ?? ""}`);
        if (args.fail) return { content: [{ type: "text", text: "no face named F9" }], isError: true };
        if (args.throw) throw new Error("the page is closed");
        return { content: [{ type: "text", text: `${name} ok` }] };
      },
    },
  };
}

function session(tools = backend().tools) {
  /** @type {any[]} */
  const sent = [];
  const server = mcpServer({ tools, info: { name: "monge3d", version: "0.0.1" }, send: (message) => sent.push(message) });
  return { sent, server, ask: async (/** @type {unknown} */ message) => (await server.receive(typeof message === "string" ? message : JSON.stringify(message)), sent.at(-1)) };
}

describe("the command line of an MCP server", () => {
  const cwd = path.resolve("/work/parts");
  const exe = ["/opt/Monge3D/monge3d"];

  it("is absent without --mcp, and takes part files or --attach", () => {
    expect(mcpArguments([...exe, "a.mprt"], cwd)).toBeNull();
    expect(mcpArguments([...exe, "--ozone-platform=headless", "--mcp", "a.mprt", "sub/b.MPRT"], cwd)).toEqual({ attach: false, files: [path.resolve(cwd, "a.mprt"), path.resolve(cwd, "sub/b.MPRT")] });
    expect(mcpArguments([...exe, "--mcp"], cwd)).toEqual({ attach: false, files: [] });
    expect(mcpArguments([...exe, "--mcp", "--attach"], cwd)).toEqual({ attach: true, files: [] });
  });

  it("is refused when malformed", () => {
    expect(mcpArguments([...exe, "--mcp", "notes.txt"], cwd)).toEqual({ error: "notes.txt is not a part file (.mprt)" });
    expect(mcpArguments([...exe, "--mcp", "--attach", "a.mprt"], cwd)).toEqual({ error: "--attach takes no part file: the window's parts are served" });
    expect(mcpArguments([...exe, "--mcp", "--mcp"], cwd)).toEqual({ error: "--mcp is given twice" });
  });
});

describe("the JSON-RPC layer", () => {
  it("negotiates the protocol revision and names itself", async () => {
    const { ask } = session();
    expect(await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } })).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { protocolVersion: "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "monge3d", version: "0.0.1" } },
    });
    expect((await ask({ jsonrpc: "2.0", id: "b", method: "initialize", params: { protocolVersion: "1999-01-01" } })).result.protocolVersion).toBe("2025-06-18");
    expect(await ask({ jsonrpc: "2.0", id: 2, method: "ping" })).toEqual({ jsonrpc: "2.0", id: 2, result: {} });
  });

  it("answers initialize with the instructions of the page", async () => {
    const { ask } = session({ ...backend().tools, instructions: async () => "Read describe_part first." });
    expect((await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).result.instructions).toBe("Read describe_part first.");
  });

  it("lists the tools and passes a tool's result and its error through untouched", async () => {
    const { ask } = session();
    expect(await ask({ jsonrpc: "2.0", id: 3, method: "tools/list" })).toEqual({ jsonrpc: "2.0", id: 3, result: { tools: DEFINITIONS } });
    expect(await ask({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "describe_part", arguments: {} } })).toEqual({ jsonrpc: "2.0", id: 4, result: { content: [{ type: "text", text: "describe_part ok" }] } });
    expect(await ask({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "describe_part", arguments: { fail: true } } })).toEqual({
      jsonrpc: "2.0",
      id: 5,
      result: { content: [{ type: "text", text: "no face named F9" }], isError: true },
    });
  });

  it("answers the protocol's errors", async () => {
    const { ask, sent } = session();
    expect(await ask("{not json")).toEqual({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    expect((await ask([{ jsonrpc: "2.0", id: 1, method: "ping" }])).error.code).toBe(-32600);
    expect(await ask({ jsonrpc: "1.0", id: 6, method: "ping" })).toEqual({ jsonrpc: "2.0", id: 6, error: { code: -32600, message: "Invalid request" } });
    expect(await ask({ jsonrpc: "2.0", id: 7, method: "resources/list" })).toEqual({ jsonrpc: "2.0", id: 7, error: { code: -32601, message: "Method not found: resources/list" } });
    expect(await ask({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "drill" } })).toEqual({ jsonrpc: "2.0", id: 8, error: { code: -32602, message: "Unknown tool: drill" } });
    expect((await ask({ jsonrpc: "2.0", id: 9, method: "tools/call", params: {} })).error.code).toBe(-32602);
    expect((await ask({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "describe_part", arguments: [1] } })).error.code).toBe(-32602);
    expect(await ask({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "describe_part", arguments: { throw: true } } })).toEqual({
      jsonrpc: "2.0",
      id: 11,
      error: { code: -32603, message: "the page is closed" },
    });
    const before = sent.length;
    await ask({ jsonrpc: "2.0", method: "notifications/initialized" });
    await ask({ jsonrpc: "2.0", method: "anything/else" });
    await ask({ jsonrpc: "2.0", id: 1, result: {} });
    await ask("   ");
    expect(sent.length).toBe(before);
  });

  it("runs tool calls one after the other, in the order received", async () => {
    const { log, tools } = backend([30, 0]);
    const { server, sent } = session(tools);
    await Promise.all([
      server.receive(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "describe_part", arguments: { n: 1 } } })),
      server.receive(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "describe_part", arguments: { n: 2 } } })),
    ]);
    expect(log).toEqual(["start 1", "end 1", "start 2", "end 2"]);
    expect(sent.map((each) => each.id)).toEqual([1, 2]);
  });

  it("tells a client that gave a progress token that a long call is alive, and stops once it is answered", async () => {
    /** @type {any[]} */
    const sent = [];
    const server = mcpServer({ tools: backend([75]).tools, info: { name: "monge3d", version: "0.0.1" }, send: (message) => sent.push(message), progressEvery: 20 });
    await server.receive(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "describe_part", arguments: {}, _meta: { progressToken: "t1" } } }));
    const beats = sent.filter((each) => each.method === "notifications/progress");
    expect(beats.length).toBeGreaterThanOrEqual(2);
    expect(beats.map((each) => each.params.progress)).toEqual(beats.map((_, at) => at + 1));
    expect(beats.every((each) => each.params.progressToken === "t1" && each.id === undefined)).toBe(true);
    expect(sent.at(-1)).toEqual({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "describe_part ok" }] } });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(sent.at(-1).id).toBe(1);
    const quiet = session(backend([75]).tools);
    await quiet.ask({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "describe_part", arguments: {} } });
    expect(quiet.sent.map((each) => each.id)).toEqual([2]);
  });

  it("reads one message per line, split anywhere and ended by CRLF, and writes one per line", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    /** @type {string[]} */
    const chunks = [];
    output.on("data", (chunk) => chunks.push(String(chunk)));
    const server = mcpServer({ tools: backend().tools, info: { name: "monge3d", version: "0" }, send: lineWriter(output) });
    const served = serveLines(input, server);
    const text = `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\r\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`;
    input.write(text.slice(0, 17));
    input.write(text.slice(17));
    input.end();
    await served;
    const lines = chunks.join("").split("\n");
    expect(lines.at(-1)).toBe("");
    expect(lines.slice(0, -1).map((line) => JSON.parse(line).id)).toEqual([1, 2]);
  });

  it("reads the client's handle itself on Windows, and leaves it open", () => {
    expect(standardInput("linux")).toBe(process.stdin);
    const input = /** @type {import("node:fs").ReadStream & { fd: number, autoClose: boolean }} */ (standardInput("win32"));
    expect(input.fd).toBe(0);
    expect(input.autoClose).toBe(false);
    input.pause();
    input.destroy();
  });
});

describe("the attached server", () => {
  /** @type {string | null} */
  let folder = null;
  afterEach(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
    folder = null;
  });

  it("is reached at a pipe on Windows and a socket of the user data elsewhere, never a network address", () => {
    expect(attachAddress("/home/u/.config/Monge3D", "linux")).toBe("/home/u/.config/Monge3D/mcp.sock");
    expect(attachAddress("C:\\Users\\U\\AppData\\Roaming\\Monge3D", "win32")).toMatch(/^\\\\\.\\pipe\\monge3d-mcp-[0-9a-f]{16}$/);
  });

  it.skipIf(process.platform === "win32")("serves a client that gives the token, and closes on one that does not", async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), "monge3d-mcp-test-"));
    const address = attachAddress(folder);
    const tokenFile = attachTokenFile(folder);
    const server = await listenAttach({ address, tokenFile, open: (send) => mcpServer({ tools: backend().tools, info: { name: "monge3d", version: "0" }, send }) });
    try {
      expect(statSync(tokenFile).mode & 0o777).toBe(0o600);
      expect(statSync(address).mode & 0o777).toBe(0o600);

      const stranger = net.connect(address);
      /** @type {string[]} */
      const heard = [];
      stranger.on("data", (chunk) => heard.push(String(chunk)));
      stranger.write(`wrong\n${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
      await new Promise((resolve) => stranger.on("close", resolve));
      expect(heard).toEqual([]);

      const input = new PassThrough();
      const output = new PassThrough();
      /** @type {string[]} */
      const chunks = [];
      output.on("data", (chunk) => chunks.push(String(chunk)));
      const bridged = bridgeAttach({ address, tokenFile, input, output, warn: () => undefined });
      input.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "describe_part" } })}\n`);
      expect(await bridged).toBe(0);
      expect(chunks.join("").trim().split("\n").map((line) => JSON.parse(line))).toEqual([
        { jsonrpc: "2.0", id: 1, result: { tools: DEFINITIONS } },
        { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "describe_part ok" }] } },
      ]);
    } finally {
      server.close();
    }
  });

  it("fails without a window to attach to", async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), "monge3d-mcp-test-"));
    /** @type {string[]} */
    const warned = [];
    const code = await bridgeAttach({ address: attachAddress(folder), tokenFile: attachTokenFile(folder), input: new PassThrough(), output: new PassThrough(), warn: (line) => warned.push(line) });
    expect(code).toBe(1);
    expect(warned).toEqual(["no Monge3D window is open to attach to"]);
  });
});
