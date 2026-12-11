// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createSelfHostedServer } from "../../packaging/server/server.mjs";

const token = "a-secret-of-thirty-two-characters";

function fakeEngine() {
  const engine = {
    disposed: false,
    pending: /** @type {unknown[]} */ ([]),
    ensure: () => "s1",
    restart: () => {},
    dispose: () => void (engine.disposed = true),
    request: async (/** @type {Uint8Array} */ body) => Buffer.from(String(body.length)),
  };
  return engine;
}

/**
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, body?: string }} [options]
 * @returns {Promise<{ status: number, headers: http.IncomingHttpHeaders, text: string }>}
 */
function send(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method, headers }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, text }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

describe("the self-hosted server", () => {
  /** @type {(() => void)[]} */
  const cleanups = [];
  afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

  /** @param {{ maxEngines?: number, idleMs?: number, now?: () => number }} [options] */
  async function start(options = {}) {
    const uiRoot = mkdtempSync(path.join(tmpdir(), "monge3d-ui-"));
    writeFileSync(path.join(uiRoot, "index.html"), "<!DOCTYPE html><title>app</title>");
    /** @type {ReturnType<typeof fakeEngine>[]} */
    const started = [];
    const server = createSelfHostedServer({ uiRoot, token, createEngine: () => (started.push(fakeEngine()), started.at(-1)), ...options });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
    cleanups.push(() => server.close());
    const base = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`;
    const origin = { Origin: base };
    const login = async () => {
      const answer = await send(`${base}/login`, { method: "POST", headers: { ...origin, "Content-Type": "application/x-www-form-urlencoded" }, body: `token=${token}` });
      expect(answer.status).toBe(303);
      return String(answer.headers["set-cookie"]?.[0]).split(";")[0];
    };
    return { server, base, origin, login, started };
  }

  it("refuses to start with a short token", () => {
    expect(() => createSelfHostedServer({ uiRoot: ".", token: "short", createEngine: fakeEngine })).toThrow();
  });

  it("sends a browser without the cookie to the login form and refuses its engine requests", async () => {
    const { base, origin } = await start();
    const page = await send(`${base}/`);
    expect(page.status).toBe(303);
    expect(page.headers.location).toBe("/login");
    expect((await send(`${base}/engine`, { method: "POST", headers: origin, body: "1234" })).status).toBe(401);
    expect((await send(`${base}/engine`, { method: "POST", headers: { ...origin, Cookie: "monge3d_session=00000000000000000000000000000000.00" }, body: "1234" })).status).toBe(401);
    expect((await send(`${base}/login`)).text).toContain('name="token"');
  });

  it("refuses a wrong token and a login posted by another site", async () => {
    const { base, origin } = await start();
    const form = { "Content-Type": "application/x-www-form-urlencoded" };
    expect((await send(`${base}/login`, { method: "POST", headers: { ...origin, ...form }, body: "token=wrong" })).status).toBe(403);
    expect((await send(`${base}/login`, { method: "POST", headers: { Origin: "https://example.com", ...form }, body: `token=${token}` })).status).toBe(403);
    expect((await send(`${base}/login`, { method: "POST", headers: form, body: `token=${token}` })).status).toBe(403);
  });

  it("serves the page and the engine once signed in, with an HTTP-only cookie", async () => {
    const { base, origin, login } = await start();
    const answer = await send(`${base}/login`, { method: "POST", headers: { ...origin, "Content-Type": "application/x-www-form-urlencoded" }, body: `token=${token}` });
    expect(answer.headers["set-cookie"]?.[0]).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    const cookie = await login();
    const page = await send(`${base}/`, { headers: { Cookie: cookie } });
    expect(page.status).toBe(200);
    expect(page.headers["cross-origin-embedder-policy"]).toBe("require-corp");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(await send(`${base}/engine`, { method: "POST", headers: { ...origin, Cookie: cookie }, body: "1234" })).toMatchObject({ status: 200, text: "4" });
    expect((await send(`${base}/engine`, { method: "POST", headers: { Cookie: cookie }, body: "1234" })).status).toBe(403);
  });

  it("refuses every connection upgrade", async () => {
    const { base, login } = await start();
    const cookie = await login();
    const answer = await new Promise((resolve) => {
      const request = http.request(`${base}/engine`, { headers: { Cookie: cookie, Connection: "Upgrade", Upgrade: "websocket" } });
      request.on("response", (response) => resolve(response.statusCode));
      request.on("upgrade", () => resolve(101));
      request.end();
    });
    expect(answer).toBe(404);
  });

  it("gives each browser its own engine, up to the cap, and stops an idle one", async () => {
    let clock = 0;
    const { base, origin, login, started, server } = await start({ maxEngines: 2, idleMs: 1000, now: () => clock });
    const cookies = [await login(), await login(), await login()];
    const ask = (/** @type {string} */ cookie) => send(`${base}/engine`, { method: "POST", headers: { ...origin, Cookie: cookie }, body: "12" });
    expect((await ask(cookies[0])).status).toBe(200);
    expect((await ask(cookies[0])).status).toBe(200);
    expect((await ask(cookies[1])).status).toBe(200);
    expect(started).toHaveLength(2);
    expect((await ask(cookies[2])).status).toBe(503);
    clock = 5000;
    expect((await ask(cookies[2])).status).toBe(200);
    expect(started).toHaveLength(3);
    expect(started[0].disposed && started[1].disposed).toBe(true);
    expect(server.engineCount()).toBe(1);
  });
});
