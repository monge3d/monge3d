// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Completion, type CompletionRequest, completionOf, type LlmFormat, requestOf } from "./wire";

/** A saved endpoint; the key itself never reaches the page. */
export interface LlmProfile {
  id: string;
  /** Empty until named: the page then shows its host. */
  name: string;
  format: LlmFormat;
  /** Empty when none is set. */
  address: string;
  /** Its default model. */
  model: string;
  keySet: boolean;
}

export interface LlmSettings {
  profiles: LlmProfile[];
  /** The profile requests go to; empty without profiles. */
  active: string;
  /** The model of the next request: the one chosen, else the active profile's default. */
  model: string;
  maxToolCalls: number;
}

/** Choosing another `active` without a `model` takes that profile's default. */
export type LlmSettingsPatch = Partial<Pick<LlmSettings, "active" | "model" | "maxToolCalls">>;

/** `key`: a string replaces it, "" removes it, absent keeps it. */
export type LlmProfilePatch = Partial<Omit<LlmProfile, "id" | "keySet">> & { key?: string };

export type LlmAnswer<T> = ({ ok: true } & T) | { ok: false; error: string };

/** The endpoints as the desktop shell holds them (`packaging/desktop/llmEndpoint.mjs`): the page names a profile, the shell holds its address and key. */
export interface LlmShell {
  settings(): Promise<LlmSettings>;
  /** Rejects with the reason a value is refused. */
  setSettings(patch: LlmSettingsPatch): Promise<LlmSettings>;
  /** `id` null creates a profile, appended last. */
  setProfile(id: string | null, patch: LlmProfilePatch): Promise<LlmSettings>;
  deleteProfile(id: string): Promise<LlmSettings>;
  /** One tiny completion with the profile's default model; `latency` in milliseconds. */
  test(id: string): Promise<LlmAnswer<{ latency: number }>>;
  listModels(id: string): Promise<LlmAnswer<{ models: string[] }>>;
  /** Posts a body built by `requestOf` to the active profile under a new `id`; `cancel(id)` stops it, answered `stopped`. */
  complete(id: string, body: Record<string, unknown>): Promise<LlmAnswer<{ body: unknown }>>;
  cancel(id: string): Promise<void>;
}

export const activeProfile = (settings: LlmSettings | null): LlmProfile | null => settings?.profiles.find((each) => each.id === settings.active) ?? null;

/** Which profile and model answered a completion. */
export interface AnsweredBy {
  profile: string;
  model: string;
}

export type Answered = Completion & { by?: AnsweredBy };

/** Answers a request or throws the endpoint's error; an aborted signal throws `stopped`. */
export interface Completer {
  complete(request: CompletionRequest, signal: AbortSignal): Promise<Answered>;
}

export class Stopped extends Error {
  constructor() {
    super("stopped");
  }
}

/** What a profile without a name is called. */
export function hostName(address: string): string {
  try {
    return new URL(address).hostname;
  } catch {
    return "";
  }
}

let requests = 0;

/** A completer through the shell, in the format of its active profile at each request: the transcript is encoded anew for each. */
export function shellCompleter(shell: LlmShell): Completer {
  return {
    async complete(request, signal) {
      if (signal.aborted) throw new Stopped();
      const settings = await shell.settings();
      const profile = activeProfile(settings);
      if (!profile) throw new Error("no endpoint");
      const { format } = profile;
      const id = `${Date.now().toString(36)}-${++requests}`;
      const stop = () => void shell.cancel(id);
      signal.addEventListener("abort", stop);
      try {
        const answer = await shell.complete(id, requestOf(format, request));
        if (signal.aborted) throw new Stopped();
        if (!answer.ok) throw new Error(answer.error);
        return { ...completionOf(format, answer.body), by: { profile: profile.name || hostName(profile.address), model: settings.model } };
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
  };
}
