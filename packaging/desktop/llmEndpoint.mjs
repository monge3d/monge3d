// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The language model endpoints of the conversation panel (decisions 542, 545): their settings in the user
// data folder, each key encrypted by the system, and the HTTP requests, made here and never by the
// page. The page builds the body of a request; the address, the path, the model and the key are
// the shell's. No Electron here, so that it is tested in Node.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";

export const FORMATS = ["openai", "anthropic"];
export const DEFAULT_MAX_TOOL_CALLS = 20;
export const ANTHROPIC_VERSION = "2023-06-01";
const COMPLETION_TIMEOUT = 300_000;
const SHORT_TIMEOUT = 30_000;
const MAX_RESPONSE = 16 * 1024 * 1024;
const MAX_BODY = 32 * 1024 * 1024;
const ERROR_TEXT = 300;

/**
 * @typedef {"openai" | "anthropic"} Format
 * @typedef {{ id: string, name: string, format: Format, address: string, model: string, key?: string }} Profile
 * @typedef {{ profiles: Profile[], active: string, model: string, maxToolCalls: number }} Stored
 * @typedef {{ profiles: (Omit<Profile, "key"> & { keySet: boolean })[], active: string, model: string, maxToolCalls: number }} PageSettings
 * @typedef {{ isEncryptionAvailable(): boolean, encryptString(text: string): Buffer, decryptString(data: Buffer): string }} SafeStorage
 * @typedef {{ ok: true, body: unknown } | { ok: false, error: string }} Answer
 */

/** `http(s)://host[:port][/path]` without a trailing slash nor a trailing `/v1`, or null. */
export function normalAddress(/** @type {unknown} */ given) {
  if (typeof given !== "string") return null;
  const trimmed = given.trim();
  if (trimmed === "") return "";
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "")}`;
}

const PATHS = { openai: { complete: "/v1/chat/completions", models: "/v1/models" }, anthropic: { complete: "/v1/messages", models: "/v1/models" } };

/** The headers of a request in a format; the key goes only into these. */
export function headersOf(/** @type {Format} */ format, /** @type {string} */ key) {
  /** @type {Record<string, string>} */
  const headers = { "content-type": "application/json" };
  if (format === "anthropic") {
    headers["anthropic-version"] = ANTHROPIC_VERSION;
    if (key) headers["x-api-key"] = key;
  } else if (key) headers.authorization = `Bearer ${key}`;
  return headers;
}

const messageOf = (/** @type {unknown} */ error) => (error instanceof Error ? error.message : String(error));

/** The reason an endpoint gives in an error body, in either format, short. */
export function errorOf(/** @type {number} */ status, /** @type {string} */ text) {
  let reason = text;
  try {
    const parsed = JSON.parse(text);
    const error = parsed?.error;
    reason = typeof error === "string" ? error : typeof error?.message === "string" ? error.message : typeof parsed?.message === "string" ? parsed.message : text;
  } catch {
    // Not JSON: the text itself.
  }
  reason = reason.replace(/\s+/g, " ").trim().slice(0, ERROR_TEXT);
  return reason ? `HTTP ${status}: ${reason}` : `HTTP ${status}`;
}

/** The host of an address, the name a profile takes until it is given one. */
export const hostOf = (/** @type {string} */ address) => {
  try {
    return address ? new URL(address).hostname : "";
  } catch {
    return "";
  }
};

/**
 * Several endpoints, each a profile with its own key; requests go to the active one only.
 * @param {{ store: string, safeStorage: SafeStorage, fetch?: typeof globalThis.fetch, now?: () => number, newId?: () => string }} options
 */
export function llmEndpoint({ store, safeStorage, fetch = globalThis.fetch, now = () => globalThis.performance.now(), newId = randomUUID }) {
  /** @type {Stored} */
  let saved = { profiles: [], active: "", model: "", maxToolCalls: DEFAULT_MAX_TOOL_CALLS };
  let loaded = false;
  /** @type {Map<string, AbortController>} */
  const running = new Map();

  /** @returns {Profile | null} */
  const profileOf = (/** @type {any} */ given) => {
    if (typeof given !== "object" || given === null || typeof given.id !== "string" || given.id === "") return null;
    const address = normalAddress(given.address) ?? "";
    return {
      id: given.id,
      name: typeof given.name === "string" ? given.name : hostOf(address),
      format: FORMATS.includes(given.format) ? given.format : "openai",
      address,
      model: typeof given.model === "string" ? given.model : "",
      ...(typeof given.key === "string" && given.key ? { key: given.key } : {}),
    };
  };

  const load = async () => {
    if (loaded) return saved;
    loaded = true;
    try {
      const parsed = JSON.parse(await fs.readFile(store, "utf8"));
      const maxToolCalls = Number.isInteger(parsed.maxToolCalls) && parsed.maxToolCalls > 0 ? parsed.maxToolCalls : DEFAULT_MAX_TOOL_CALLS;
      if (Array.isArray(parsed.profiles)) {
        /** @type {Profile[]} */
        const profiles = parsed.profiles.map(profileOf).filter((/** @type {Profile | null} */ each) => each !== null);
        const active = profiles.some((each) => each.id === parsed.active) ? parsed.active : (profiles[0]?.id ?? "");
        saved = { profiles, active, model: active === parsed.active && typeof parsed.model === "string" ? parsed.model : "", maxToolCalls };
      } else {
        // The single endpoint of before profiles becomes the first one, named after its host; written back at the next change.
        const single = profileOf({ ...parsed, id: newId(), name: undefined });
        const used = single !== null && (single.address !== "" || single.model !== "" || single.key !== undefined);
        saved = { profiles: used && single ? [single] : [], active: used && single ? single.id : "", model: "", maxToolCalls };
      }
    } catch {
      // No settings yet, or unreadable: the empty ones.
    }
    return saved;
  };

  /** @returns {PageSettings} */
  const forPage = () => ({
    profiles: saved.profiles.map(({ id, name, format, address, model, key }) => ({ id, name, format, address, model, keySet: Boolean(key) })),
    active: saved.active,
    model: saved.model || (saved.profiles.find((each) => each.id === saved.active)?.model ?? ""),
    maxToolCalls: saved.maxToolCalls,
  });

  const keyOf = (/** @type {Profile} */ profile) => {
    if (!profile.key) return "";
    try {
      return safeStorage.decryptString(Buffer.from(profile.key, "base64"));
    } catch {
      return "";
    }
  };

  const write = async (/** @type {Stored} */ next) => {
    await fs.writeFile(store, JSON.stringify(next), { mode: 0o600 });
    saved = next;
    return forPage();
  };

  // A server may echo what it was sent: nothing of the key leaves in an error.
  const redact = (/** @type {string} */ text, /** @type {string} */ secret) => (secret.length >= 4 ? text.split(secret).join("[key]") : text);

  /**
   * One request to the address of `profile` only, without following a redirect.
   * @returns {Promise<Answer>}
   */
  const request = async (/** @type {Profile | undefined} */ profile, /** @type {"complete" | "models"} */ what, /** @type {object | null} */ body, /** @type {number} */ timeout, /** @type {string | null} */ id) => {
    if (!profile) return { ok: false, error: "no endpoint" };
    if (!profile.address) return { ok: false, error: "no address" };
    const secret = keyOf(profile);
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(new Error("timed out")), timeout);
    if (id !== null) running.set(id, controller);
    try {
      const response = await fetch(`${profile.address}${PATHS[profile.format][what]}`, {
        method: body === null ? "GET" : "POST",
        headers: headersOf(profile.format, secret),
        ...(body === null ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        signal: controller.signal,
      });
      const text = await response.text();
      if (text.length > MAX_RESPONSE) return { ok: false, error: "the answer is too large" };
      if (!response.ok) return { ok: false, error: redact(errorOf(response.status, text), secret) };
      try {
        return { ok: true, body: JSON.parse(text) };
      } catch {
        return { ok: false, error: "the answer is not JSON" };
      }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, error: controller.signal.reason instanceof Error && controller.signal.reason.message === "timed out" ? "timed out" : "stopped" };
      const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";
      return { ok: false, error: redact(`${messageOf(error)}${cause}`, secret) };
    } finally {
      globalThis.clearTimeout(timer);
      if (id !== null) running.delete(id);
    }
  };

  /** The profile named, or the active one when none is. */
  const find = (/** @type {unknown} */ id) => saved.profiles.find((each) => each.id === (typeof id === "string" && id !== "" ? id : saved.active));

  return {
    async settings() {
      await load();
      return forPage();
    },
    /** The global settings: the active profile and model, the tool calls per turn. */
    async setSettings(/** @type {Record<string, unknown>} */ patch) {
      await load();
      if (typeof patch !== "object" || patch === null) throw new Error("the settings are an object");
      const next = { ...saved };
      if (patch.active !== undefined) {
        if (!saved.profiles.some((each) => each.id === patch.active)) throw new Error("no such endpoint");
        if (patch.active !== saved.active) next.model = "";
        next.active = /** @type {string} */ (patch.active);
      }
      if (patch.model !== undefined) {
        if (typeof patch.model !== "string") throw new Error("the model is a name");
        next.model = patch.model.trim();
      }
      if (patch.maxToolCalls !== undefined) {
        if (!Number.isInteger(patch.maxToolCalls) || /** @type {number} */ (patch.maxToolCalls) < 1 || /** @type {number} */ (patch.maxToolCalls) > 1000) throw new Error("the tool calls per turn are 1 to 1000");
        next.maxToolCalls = /** @type {number} */ (patch.maxToolCalls);
      }
      return write(next);
    },
    /** Creates a profile, appended last, when `id` is null. `key`: a string replaces it, "" removes it, absent keeps it. */
    async setProfile(/** @type {unknown} */ id, /** @type {Record<string, unknown>} */ patch) {
      await load();
      if (typeof patch !== "object" || patch === null) throw new Error("the settings are an object");
      const old = id === null ? undefined : saved.profiles.find((each) => each.id === id);
      if (id !== null && !old) throw new Error("no such endpoint");
      /** @type {Profile} */
      const next = old ? { ...old } : { id: newId(), name: "", format: "openai", address: "", model: "" };
      if (patch.name !== undefined) {
        if (typeof patch.name !== "string") throw new Error("the name is text");
        next.name = patch.name.trim();
      }
      if (patch.format !== undefined) {
        if (!FORMATS.includes(/** @type {string} */ (patch.format))) throw new Error("the format is openai or anthropic");
        next.format = /** @type {Format} */ (patch.format);
      }
      if (patch.address !== undefined) {
        const address = normalAddress(patch.address);
        if (address === null) throw new Error("the address is an http or https URL");
        if (patch.name === undefined && (next.name === "" || next.name === hostOf(next.address))) next.name = hostOf(address);
        next.address = address;
      }
      if (patch.model !== undefined) {
        if (typeof patch.model !== "string") throw new Error("the model is a name");
        next.model = patch.model.trim();
      }
      if (patch.key !== undefined) {
        if (typeof patch.key !== "string") throw new Error("the key is text");
        if (patch.key === "") delete next.key;
        else {
          if (!safeStorage.isEncryptionAvailable()) throw new Error("the system offers no encryption for the key");
          next.key = safeStorage.encryptString(patch.key.trim()).toString("base64");
        }
      }
      const profiles = old ? saved.profiles.map((each) => (each === old ? next : each)) : [...saved.profiles, next];
      const active = saved.active || next.id;
      // A default model set for the active profile is the one the next request uses.
      const model = active === next.id && patch.model !== undefined ? "" : saved.model;
      return write({ ...saved, profiles, active, model });
    },
    async deleteProfile(/** @type {unknown} */ id) {
      await load();
      const profiles = saved.profiles.filter((each) => each.id !== id);
      if (profiles.length === saved.profiles.length) throw new Error("no such endpoint");
      const active = profiles.some((each) => each.id === saved.active) ? saved.active : (profiles[0]?.id ?? "");
      return write({ ...saved, profiles, active, model: active === saved.active ? saved.model : "" });
    },
    /** One tiny completion with the profile's default model: ok and the time it took, or the error. */
    async test(/** @type {unknown} */ id) {
      await load();
      const profile = find(id);
      const body = { max_tokens: 1, messages: [{ role: "user", content: "ping" }], model: profile?.model ?? "" };
      const start = now();
      const answer = await request(profile, "complete", body, SHORT_TIMEOUT, null);
      return answer.ok ? { ok: true, latency: Math.round(now() - start) } : answer;
    },
    async listModels(/** @type {unknown} */ id) {
      await load();
      const answer = await request(find(id), "models", null, SHORT_TIMEOUT, null);
      if (!answer.ok) return answer;
      const data = /** @type {{ data?: unknown }} */ (answer.body)?.data;
      if (!Array.isArray(data)) return { ok: false, error: "the answer lists no models" };
      return { ok: true, models: data.map((each) => each?.id).filter((each) => typeof each === "string") };
    },
    /** The body the page built, posted to the active profile with the active model; everything else is the page's. */
    async complete(/** @type {unknown} */ id, /** @type {unknown} */ body) {
      if (typeof id !== "string" || id === "" || running.has(id)) return { ok: false, error: "a request is named by a new id" };
      if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, error: "the body is an object" };
      if (JSON.stringify(body).length > MAX_BODY) return { ok: false, error: "the request is too large" };
      await load();
      return request(find(""), "complete", { ...body, model: forPage().model }, COMPLETION_TIMEOUT, id);
    },
    cancel(/** @type {unknown} */ id) {
      if (typeof id === "string") running.get(id)?.abort(new Error("stopped"));
    },
  };
}

/** The page's channels to the endpoint, for the window only. */
export function registerLlm(/** @type {(event: unknown) => void} */ owner, /** @type {import("electron").IpcMain} */ ipc, /** @type {ReturnType<typeof llmEndpoint>} */ endpoint) {
  ipc.handle("monge3d:llm-settings", (event) => (owner(event), endpoint.settings()));
  ipc.handle("monge3d:llm-set-settings", (event, patch) => (owner(event), endpoint.setSettings(patch)));
  ipc.handle("monge3d:llm-set-profile", (event, id, patch) => (owner(event), endpoint.setProfile(id, patch)));
  ipc.handle("monge3d:llm-delete-profile", (event, id) => (owner(event), endpoint.deleteProfile(id)));
  ipc.handle("monge3d:llm-test", (event, id) => (owner(event), endpoint.test(id)));
  ipc.handle("monge3d:llm-models", (event, id) => (owner(event), endpoint.listModels(id)));
  ipc.handle("monge3d:llm-complete", (event, id, body) => (owner(event), endpoint.complete(id, body)));
  ipc.handle("monge3d:llm-cancel", (event, id) => (owner(event), endpoint.cancel(id)));
}
