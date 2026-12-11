// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// What the Assistant panel shows of a conversation, apart from React.
import type { ChatToolCall, ChatTurn } from "./chat";
import { activeProfile, type AnsweredBy, hostName, type LlmProfile, type LlmSettings } from "./completer";
import { endpointPlace, type EndpointPlace } from "./endpoint";
import type { LlmContent } from "./types";

export interface AssistantLayout {
  open: boolean;
  width: number;
  sendSelection: boolean;
  sendViews: boolean;
}

export const ASSISTANT_MIN_WIDTH = 300;
export const ASSISTANT_MAX_WIDTH = 720;
export const ASSISTANT_LAYOUT: AssistantLayout = { open: false, width: 372, sendSelection: true, sendViews: true };

export const clampAssistantWidth = (width: number, room = Infinity): number =>
  Math.round(Math.min(Math.max(ASSISTANT_MIN_WIDTH, Math.min(ASSISTANT_MAX_WIDTH, room)), Math.max(ASSISTANT_MIN_WIDTH, width)));

/** What was saved, each value checked; anything unreadable falls back to its default. */
export function readAssistantLayout(saved: unknown): AssistantLayout {
  const given = (saved && typeof saved === "object" ? saved : {}) as Partial<Record<keyof AssistantLayout, unknown>>;
  const d = ASSISTANT_LAYOUT;
  const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  return {
    open: flag(given.open, d.open),
    width: typeof given.width === "number" && Number.isFinite(given.width) ? clampAssistantWidth(given.width) : d.width,
    sendSelection: flag(given.sendSelection, d.sendSelection),
    sendViews: flag(given.sendViews, d.sendViews),
  };
}

export type CallMark = "running" | "done" | "error";

export const callMark = (call: ChatToolCall): CallMark => (call.result === null ? "running" : call.error !== null ? "error" : "done");

const texts = (content: readonly LlmContent[] | undefined) => (content ?? []).flatMap((each) => (each.type === "text" ? [each.text] : []));

/** The change a `run_journal` or an `undo` answered, as `describe_part` lines gone and new; null before it answers. */
export function callChange(call: ChatToolCall): string | null {
  const found = texts(call.result?.content).find((text) => text.startsWith("change:\n"));
  return found === undefined ? null : found.slice("change:\n".length);
}

const firstLine = (text: string) => text.split("\n", 1)[0] ?? "";

/** The few words beside a call's name: what it was asked about, or what it changed. */
export function callSummary(call: ChatToolCall): string {
  if (call.result === null) return "";
  if (call.error !== null) return firstLine(call.error);
  const args = (call.arguments && typeof call.arguments === "object" ? call.arguments : {}) as Record<string, unknown>;
  if (call.name === "describe_entities" && Array.isArray(args.names)) return args.names.filter((name) => typeof name === "string").join(", ");
  if (call.name === "render_view" && typeof args.view === "string") return args.view;
  if (call.name === "set_requirements" || call.name === "check_requirements") return firstLine(texts(call.result.content)[0] ?? "");
  const change = callChange(call);
  if (change === null) return "";
  const added = change.split("\n").find((line) => line.startsWith("+"));
  return added ? added.replace(/^\+\s*/, "") : firstLine(change);
}

/** Whether a call unfolds: one that answered a change. */
export const unfolds = (call: ChatToolCall): boolean => callChange(call) !== null;

export interface EndpointBadge {
  place: EndpointPlace;
  name: string;
  model: string;
}

/** A profile's name, or its host until it is given one. */
export const profileName = (profile: Pick<LlmProfile, "name" | "address">): string => profile.name || hostName(profile.address);

/** A model id as shown: a path by its last segment without `.gguf`; the id itself is what the endpoint is sent. */
export function modelLabel(id: string): string {
  const segment = id.split(/[\\/]/).filter(Boolean).pop() ?? id;
  const bare = segment.replace(/\.gguf$/i, "");
  return bare === "" ? id : bare;
}

/** The active profile's place, name and the model of the next request. */
export function endpointBadge(settings: LlmSettings | null): EndpointBadge | null {
  const profile = activeProfile(settings);
  const place = profile ? endpointPlace(profile.address) : null;
  return place && profile && settings ? { place, name: profileName(profile), model: settings.model } : null;
}

export interface ModelMenuEntry {
  id: string;
  name: string;
  place: EndpointPlace | null;
  models: string[];
}

/** Each profile with an address and its models: those it listed, else its default model; the model in use is always there. */
export function modelMenu(settings: LlmSettings | null, listed: ReadonlyMap<string, readonly string[] | null>): ModelMenuEntry[] {
  return (settings?.profiles ?? []).filter((profile) => profile.address !== "").map((profile) => {
    const given = listed.get(profile.id);
    const models = given && given.length > 0 ? [...given] : profile.model ? [profile.model] : [];
    const using = profile.id === settings?.active ? settings.model : "";
    if (using && !models.includes(using)) models.unshift(using);
    return { id: profile.id, name: profileName(profile), place: endpointPlace(profile.address), models };
  });
}

/** The small text under a turn: who answered it. */
export const answeredByText = (by: AnsweredBy | null): string => (by ? [by.profile, by.model ? modelLabel(by.model) : ""].filter(Boolean).join(" · ") : "");

/** Enter sends, Shift+Enter breaks the line; a key that composes a character never sends. */
export const sendsOnKey = (event: { key: string; shiftKey: boolean; isComposing?: boolean }): boolean => event.key === "Enter" && !event.shiftKey && !event.isComposing;

/** The status line when a turn ends; null when it says nothing. */
export function endStatus(turn: Pick<ChatTurn, "status" | "error"> & Partial<Pick<ChatTurn, "failing">>): string | null {
  if (turn.status === "failed") return `Assistant: ${firstLine(turn.error ?? "")}`;
  if (turn.status === "capped") return "Assistant: tool calls per turn spent";
  if (turn.status === "cut") return "Assistant: the answer ran past the token limit, ask for a smaller step";
  if (turn.status === "stopped") return "Assistant stopped";
  if (turn.failing) return "Assistant: its requirements still fail on the part";
  return null;
}
