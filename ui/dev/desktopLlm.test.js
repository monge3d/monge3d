// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { errorOf, llmEndpoint, normalAddress } from "../../packaging/desktop/llmEndpoint.mjs";

const { setTimeout } = globalThis;
const KEY = "sk-secret-0123456789";

/** Reverses the text: enough to tell an encrypted key from the plain one. */
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (/** @type {string} */ text) => Buffer.from([...text].reverse().join(""), "utf8"),
  decryptString: (/** @type {Buffer} */ data) => [...data.toString("utf8")].reverse().join(""),
};

/** @type {(() => void)[]} */
const cleanups = [];
afterEach(() => {
  for (const each of cleanups.splice(0)) each();
});

/**
 * A local endpoint on 127.0.0.1 answering each request with `answer`; records what it received.
 * @param {(request: { method: string, url: string, headers: http.IncomingHttpHeaders, body: any }, response: http.ServerResponse) => void} answer
 */
async function server(answer) {
  /** @type {{ method: string, url: string, headers: http.IncomingHttpHeaders, body: any }[]} */
  const received = [];
  const listening = http.createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      const entry = { method: request.method ?? "", url: request.url ?? "", headers: request.headers, body: text ? JSON.parse(text) : null };
      received.push(entry);
      answer(entry, response);
    });
  });
  await new Promise((resolve) => listening.listen(0, "127.0.0.1", () => resolve(undefined)));
  const address = /** @type {import("node:net").AddressInfo} */ (listening.address());
  cleanups.push(() => {
    listening.closeAllConnections();
    listening.close();
  });
  return { url: `http://127.0.0.1:${address.port}`, received };
}

function endpoint() {
  const folder = mkdtempSync(path.join(os.tmpdir(), "monge3d-llm-"));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const store = path.join(folder, "llm.json");
  return { store, endpoint: llmEndpoint({ store, safeStorage }) };
}

const json = (/** @type {http.ServerResponse} */ response, /** @type {number} */ status, /** @type {unknown} */ body) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

describe("the endpoint profiles", () => {
  it("are none at first, and keep each key encrypted, out of the page's reach", async () => {
    const { store, endpoint: llm } = endpoint();
    expect(await llm.settings()).toEqual({ profiles: [], active: "", model: "", maxToolCalls: 20 });
    const one = await llm.setProfile(null, { format: "anthropic", address: "http://127.0.0.1:9/v1/", model: "m1", key: KEY });
    expect(one).toEqual({ profiles: [{ id: one.active, name: "127.0.0.1", format: "anthropic", address: "http://127.0.0.1:9", model: "m1", keySet: true }], active: one.active, model: "m1", maxToolCalls: 20 });
    const two = await llm.setProfile(null, { name: "Cloud", address: "https://api.example.com", model: "m2", key: `${KEY}-2` });
    const second = two.profiles[1].id;
    expect([two.active, two.profiles[1].name, two.profiles[1].keySet]).toEqual([one.active, "Cloud", true]);
    expect(readFileSync(store, "utf8")).not.toContain(KEY);
    expect(JSON.stringify(await llm.settings())).not.toContain(KEY);
    expect((await llm.setSettings({ maxToolCalls: 8 })).maxToolCalls).toBe(8);
    const again = llmEndpoint({ store, safeStorage });
    expect(await again.settings()).toEqual(await llm.settings());
    expect((await again.setProfile(second, { key: "" })).profiles.map((each) => each.keySet)).toEqual([true, false]);
    expect((await again.setProfile(second, { name: "Renamed" })).profiles[1].name).toBe("Renamed");
    const left = await again.deleteProfile(one.active);
    expect([left.profiles.map((each) => each.id), left.active, left.model]).toEqual([[second], second, "m2"]);
    await expect(again.deleteProfile("gone")).rejects.toThrow("no such endpoint");
    await expect(again.setSettings({ active: "gone" })).rejects.toThrow("no such endpoint");
  });

  it("take the model chosen until another profile is, then its default", async () => {
    const { endpoint: llm } = endpoint();
    const first = (await llm.setProfile(null, { address: "http://127.0.0.1:9", model: "small" })).active;
    const second = (await llm.setProfile(null, { address: "http://10.0.0.2:9", model: "other" })).profiles[1].id;
    expect((await llm.setSettings({ model: "big" })).model).toBe("big");
    expect((await llm.setSettings({ active: second })).model).toBe("other");
    expect((await llm.setSettings({ active: first, model: "big" })).model).toBe("big");
    expect((await llm.setProfile(first, { model: "medium" })).model).toBe("medium");
  });

  it("make the single endpoint saved before profiles the first one, named after its host, its key kept", async () => {
    const { store } = endpoint();
    const encrypted = safeStorage.encryptString(KEY).toString("base64");
    writeFileSync(store, JSON.stringify({ format: "anthropic", address: "https://api.anthropic.com", model: "claude-x", maxToolCalls: 7, key: encrypted }));
    const llm = llmEndpoint({ store, safeStorage, newId: () => "first" });
    expect(await llm.settings()).toEqual({ profiles: [{ id: "first", name: "api.anthropic.com", format: "anthropic", address: "https://api.anthropic.com", model: "claude-x", keySet: true }], active: "first", model: "claude-x", maxToolCalls: 7 });
    await llm.setSettings({ maxToolCalls: 9 });
    const written = JSON.parse(readFileSync(store, "utf8"));
    expect([written.key, written.profiles[0].key]).toEqual([undefined, encrypted]);
    writeFileSync(store, JSON.stringify({ format: "openai", address: "", model: "", maxToolCalls: 20 }));
    expect((await llmEndpoint({ store, safeStorage }).settings()).profiles).toEqual([]);
  });

  it("refuse an address that is not http, a format unknown, and a key the system cannot encrypt", async () => {
    const { endpoint: llm } = endpoint();
    await expect(llm.setProfile(null, { address: "ftp://host" })).rejects.toThrow("the address is an http or https URL");
    await expect(llm.setProfile(null, { address: "http://user:pw@host" })).rejects.toThrow("the address is an http or https URL");
    await expect(llm.setProfile(null, { format: "gemini" })).rejects.toThrow("the format is openai or anthropic");
    await expect(llm.setSettings({ maxToolCalls: 0 })).rejects.toThrow();
    const plain = llmEndpoint({ store: endpoint().store, safeStorage: { ...safeStorage, isEncryptionAvailable: () => false } });
    await expect(plain.setProfile(null, { key: KEY })).rejects.toThrow("the system offers no encryption for the key");
    expect(normalAddress("https://api.example.com/openai/v1")).toBe("https://api.example.com/openai");
    expect(normalAddress("")).toBe("");
  });
});

describe("the endpoint requests", () => {
  it("post an OpenAI-compatible completion with the key as a bearer and the model set", async () => {
    const fake = await server((_request, response) => json(response, 200, { choices: [{ message: { role: "assistant", content: "hi" }, finish_reason: "stop" }] }));
    const { endpoint: llm } = endpoint();
    await llm.setProfile(null, { address: fake.url, model: "qwen3", key: KEY });
    const answer = await llm.complete("r1", { messages: [{ role: "user", content: "hello" }], max_tokens: 10, model: "other" });
    expect(answer).toEqual({ ok: true, body: { choices: [{ message: { role: "assistant", content: "hi" }, finish_reason: "stop" }] } });
    const [sent] = fake.received;
    expect([sent.method, sent.url, sent.headers.authorization, sent.body.model]).toEqual(["POST", "/v1/chat/completions", `Bearer ${KEY}`, "qwen3"]);
  });

  it("post an Anthropic message with its own headers, and list the models", async () => {
    const fake = await server((request, response) =>
      request.method === "GET" ? json(response, 200, { data: [{ id: "claude-a", display_name: "A" }, { id: "claude-b" }], has_more: false }) : json(response, 200, { content: [], stop_reason: "end_turn" }),
    );
    const { endpoint: llm } = endpoint();
    await llm.setProfile(null, { format: "anthropic", address: fake.url, model: "claude-a", key: KEY });
    expect((await llm.complete("r1", { messages: [], max_tokens: 10 })).ok).toBe(true);
    expect(await llm.listModels()).toEqual({ ok: true, models: ["claude-a", "claude-b"] });
    const [post, list] = fake.received;
    expect([post.url, post.headers["x-api-key"], post.headers["anthropic-version"], post.headers.authorization]).toEqual(["/v1/messages", KEY, "2023-06-01", undefined]);
    expect([list.method, list.url]).toEqual(["GET", "/v1/models"]);
  });

  it("test with one tiny completion and its latency", async () => {
    const fake = await server((_request, response) => json(response, 200, { choices: [{ message: { content: "p" }, finish_reason: "length" }] }));
    const { endpoint: llm } = endpoint();
    await llm.setProfile(null, { address: fake.url, model: "m" });
    const answer = await llm.test();
    expect(answer.ok).toBe(true);
    expect(typeof (/** @type {{ latency: number }} */ (answer).latency)).toBe("number");
    expect(fake.received[0].body).toEqual({ max_tokens: 1, messages: [{ role: "user", content: "ping" }], model: "m" });
    expect(fake.received[0].headers.authorization).toBeUndefined();
  });

  it("give the endpoint's error, never with the key in it", async () => {
    const fake = await server((request, response) => json(response, 401, { error: { message: `Incorrect API key provided: ${request.headers.authorization}`, type: "invalid_request_error" } }));
    const { endpoint: llm } = endpoint();
    await llm.setProfile(null, { address: fake.url, model: "m", key: KEY });
    const answer = await llm.complete("r1", { messages: [] });
    expect(answer).toEqual({ ok: false, error: "HTTP 401: Incorrect API key provided: Bearer [key]" });
    expect(errorOf(500, "plain failure")).toBe("HTTP 500: plain failure");
  });

  it("follow no redirect away from the address", async () => {
    const fake = await server((_request, response) => {
      response.writeHead(307, { location: "http://127.0.0.1:9/elsewhere" });
      response.end();
    });
    const { endpoint: llm } = endpoint();
    await llm.setProfile(null, { address: fake.url, model: "m", key: KEY });
    expect((await llm.complete("r1", { messages: [] })).ok).toBe(false);
    expect(fake.received).toHaveLength(1);
  });

  it("stop when cancelled, and refuse an id already running", async () => {
    const fake = await server(() => {});
    const { endpoint: llm } = endpoint();
    await llm.setProfile(null, { address: fake.url, model: "m" });
    const pending = llm.complete("r1", { messages: [] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await llm.complete("r1", { messages: [] })).toEqual({ ok: false, error: "a request is named by a new id" });
    llm.cancel("r1");
    expect(await pending).toEqual({ ok: false, error: "stopped" });
  });

  it("answer without an endpoint or an address set", async () => {
    const { endpoint: llm } = endpoint();
    expect(await llm.complete("r1", { messages: [] })).toEqual({ ok: false, error: "no endpoint" });
    await llm.setProfile(null, {});
    expect(await llm.complete("r2", { messages: [] })).toEqual({ ok: false, error: "no address" });
  });

  it("go to the active profile's address only, with its own key; Test and the models name a profile", async () => {
    const near = await server((request, response) => (request.method === "GET" ? json(response, 200, { data: [{ id: "near-model" }] }) : json(response, 200, { choices: [{ message: { content: "n" }, finish_reason: "stop" }] })));
    const far = await server((_request, response) => json(response, 200, { content: [{ type: "text", text: "f" }], stop_reason: "end_turn" }));
    const { endpoint: llm } = endpoint();
    const first = (await llm.setProfile(null, { address: near.url, model: "a", key: "near-key-1" })).active;
    const second = (await llm.setProfile(null, { format: "anthropic", address: far.url, model: "b", key: "far-key-2" })).profiles[1].id;
    await llm.complete("r1", { messages: [] });
    await llm.setSettings({ active: second });
    await llm.complete("r2", { messages: [], model: "page" });
    expect(near.received.map((each) => [each.url, each.body.model, each.headers.authorization])).toEqual([["/v1/chat/completions", "a", "Bearer near-key-1"]]);
    expect(far.received.map((each) => [each.url, each.body.model, each.headers["x-api-key"]])).toEqual([["/v1/messages", "b", "far-key-2"]]);
    expect(await llm.listModels(first)).toEqual({ ok: true, models: ["near-model"] });
    expect((await llm.test(first)).ok).toBe(true);
    expect(near.received.at(-1)?.body).toEqual({ max_tokens: 1, messages: [{ role: "user", content: "ping" }], model: "a" });
    expect(far.received).toHaveLength(1);
  });
});
