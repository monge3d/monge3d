// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// `Monge3D --mcp --attach`: the protocol's lines carried between the MCP client of this process and
// the open window, over a Unix socket or a Windows named pipe, never a network address. The window
// writes a token to a file of its user data, readable by its user only, and a connection whose
// first line is not that token is closed: another user of the machine reaches neither.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";

import { lineWriter } from "./mcpServer.mjs";

const TOKEN_WAIT_MS = 5000;

/** @param {string} userData @param {NodeJS.Platform} [platform] */
export function attachAddress(userData, platform = process.platform) {
  if (platform !== "win32") return path.join(userData, "mcp.sock");
  return `\\\\.\\pipe\\monge3d-mcp-${createHash("sha256").update(userData.toLowerCase()).digest("hex").slice(0, 16)}`;
}

export const attachTokenFile = (/** @type {string} */ userData) => path.join(userData, "mcp-token");

const sameToken = (/** @type {string} */ given, /** @type {string} */ token) => {
  const a = Buffer.from(given.trim());
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Listens at `address`; each connection that gives the token is served by the session `open` makes.
 *
 * @param {{ address: string, tokenFile: string, open: (send: (message: object) => void) => { receive(line: string): Promise<void> } }} options
 * @returns {Promise<net.Server>}
 */
export async function listenAttach({ address, tokenFile, open }) {
  const token = randomBytes(32).toString("hex");
  await writeFile(tokenFile, `${token}\n`, { mode: 0o600 });
  chmodSync(tokenFile, 0o600);
  // Half open: the client ends its side after its last request, and still reads the answers.
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    socket.on("error", () => socket.destroy());
    const timer = setTimeout(() => socket.destroy(), TOKEN_WAIT_MS);
    /** @type {{ receive(line: string): Promise<void> } | null} */
    let session = null;
    /** @type {Promise<void>[]} */
    const pending = [];
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    lines.on("line", (line) => {
      if (session) return void pending.push(session.receive(line));
      clearTimeout(timer);
      if (!sameToken(line, token)) return void socket.destroy();
      session = open(lineWriter(socket));
    });
    lines.on("close", () => {
      clearTimeout(timer);
      void Promise.all(pending).then(() => socket.end());
    });
  });
  if (!address.startsWith("\\\\")) rmSync(address, { force: true });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, () => resolve(undefined));
  });
  if (!address.startsWith("\\\\")) chmodSync(address, 0o600);
  return server;
}

/**
 * Carries `input` to the window and its answers to `output`; resolves with the exit code once the
 * window has answered everything and closed, or 1 when no window listens.
 *
 * @param {{ address: string, tokenFile: string, input: NodeJS.ReadableStream, output: NodeJS.WritableStream, warn: (line: string) => void }} options
 * @returns {Promise<number>}
 */
export async function bridgeAttach({ address, tokenFile, input, output, warn }) {
  let token;
  try {
    token = (await readFile(tokenFile, "utf8")).trim();
  } catch {
    warn("no Monge3D window is open to attach to");
    return 1;
  }
  return new Promise((resolve) => {
    let connected = false;
    const socket = net.connect(address);
    socket.on("error", (error) => {
      if (!connected) warn(`no Monge3D window is open to attach to (${error.message})`);
      resolve(connected ? 0 : 1);
    });
    socket.on("connect", () => {
      connected = true;
      socket.write(`${token}\n`);
      input.pipe(socket);
      socket.pipe(output, { end: false });
    });
    socket.on("close", () => resolve(connected ? 0 : 1));
  });
}
