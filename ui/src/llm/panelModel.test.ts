// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { ChatToolCall } from "./chat";
import type { LlmProfile, LlmSettings } from "./completer";
import { answeredByText, ASSISTANT_LAYOUT, ASSISTANT_MAX_WIDTH, ASSISTANT_MIN_WIDTH, callChange, callMark, callSummary, clampAssistantWidth, endpointBadge, endStatus, modelLabel, modelMenu, readAssistantLayout, sendsOnKey, unfolds } from "./panelModel";

const call = (name: string, args: unknown, texts: string[] | null, isError = false): ChatToolCall => ({
  id: "c",
  name,
  arguments: args,
  result: texts === null ? null : { content: texts.map((text) => ({ type: "text", text })), ...(isError ? { isError } : {}) },
  error: isError && texts ? texts.join("\n") : null,
});

const LOCAL: LlmProfile = { id: "local", name: "", format: "openai", address: "http://127.0.0.1:11434", model: "qwen3-coder", keySet: false };
const CLOUD: LlmProfile = { id: "cloud", name: "Cloud", format: "anthropic", address: "https://api.example.com", model: "claude-x", keySet: true };
const settingsOf = (active: string, model: string): LlmSettings => ({ profiles: [LOCAL, CLOUD], active, model, maxToolCalls: 20 });

describe("the layout of the Assistant panel", () => {
  it("is closed at the default width when nothing was saved, and keeps what was", () => {
    expect(readAssistantLayout(null)).toEqual(ASSISTANT_LAYOUT);
    expect(ASSISTANT_LAYOUT.open).toBe(false);
    expect(readAssistantLayout({ open: true, width: 450, sendSelection: false, sendViews: false })).toEqual({ open: true, width: 450, sendSelection: false, sendViews: false });
  });

  it("falls back value by value on what it cannot read, and clamps the width", () => {
    expect(readAssistantLayout({ open: "yes", width: Number.NaN, sendSelection: 0 })).toEqual(ASSISTANT_LAYOUT);
    expect(readAssistantLayout({ width: 10 }).width).toBe(ASSISTANT_MIN_WIDTH);
    expect(readAssistantLayout({ width: 5000 }).width).toBe(ASSISTANT_MAX_WIDTH);
    expect(clampAssistantWidth(600, 500)).toBe(500);
    expect(clampAssistantWidth(600, 100)).toBe(ASSISTANT_MIN_WIDTH);
  });
});

describe("a tool call as the transcript shows it", () => {
  it("is running until it answers, then done or an error", () => {
    expect(callMark(call("describe_part", {}, null))).toBe("running");
    expect(callMark(call("describe_part", {}, ["part"]))).toBe("done");
    expect(callMark(call("run_journal", {}, ["error at line 2", "change:\nno change"], true))).toBe("error");
  });

  it("unfolds on the change a journal run answered", () => {
    const run = call("run_journal", { code: "x" }, ["done", "printed:\nhi", "change:\n- features: 1\n+ features: 2\n+ Block (2): block"]);
    expect(unfolds(run)).toBe(true);
    expect(callChange(run)).toBe("- features: 1\n+ features: 2\n+ Block (2): block");
    expect(callSummary(run)).toBe("features: 2");
    expect(unfolds(call("describe_part", {}, ["part"]))).toBe(false);
    expect(callChange(call("run_journal", {}, null))).toBeNull();
  });

  it("is summed up by what it was asked about, or the first line of its error", () => {
    expect(callSummary(call("describe_entities", { names: ["F12", 3, "E31"] }, ["face F12"]))).toBe("F12, E31");
    expect(callSummary(call("render_view", { view: "iso" }, ["image"]))).toBe("iso");
    expect(callSummary(call("run_journal", {}, ["line 2: dx is above 0", "change:\nno change"], true))).toBe("line 2: dx is above 0");
    expect(callSummary(call("describe_part", {}, ["part"]))).toBe("");
    expect(callSummary(call("undo", {}, ["change:\nno change"]))).toBe("no change");
  });
});

describe("the header and the composer", () => {
  it("badge the endpoint local or external with its model, nothing without an address", () => {
    expect(endpointBadge(settingsOf("local", "qwen3-coder"))).toEqual({ place: "local", name: "127.0.0.1", model: "qwen3-coder" });
    expect(endpointBadge(settingsOf("cloud", "m"))).toEqual({ place: "external", name: "Cloud", model: "m" });
    expect(endpointBadge({ ...settingsOf("local", "m"), profiles: [{ ...LOCAL, address: "" }] })).toBeNull();
    expect(endpointBadge({ ...settingsOf("local", "m"), active: "" })).toBeNull();
    expect(endpointBadge(null)).toBeNull();
  });

  it("list each profile with its models, the listed ones or else its default, the model in use always among them", () => {
    const menu = modelMenu(settingsOf("cloud", "big"), new Map([["local", ["qwen3-coder", "llama3.3"]], ["cloud", []]]));
    expect(menu).toEqual([
      { id: "local", name: "127.0.0.1", place: "local", models: ["qwen3-coder", "llama3.3"] },
      { id: "cloud", name: "Cloud", place: "external", models: ["big", "claude-x"] },
    ]);
    expect(modelMenu(settingsOf("local", "qwen3-coder"), new Map())[1]?.models).toEqual(["claude-x"]);
    expect(modelMenu(null, new Map())).toEqual([]);
  });

  it("say discreetly who answered a turn", () => {
    expect(answeredByText({ profile: "Cloud", model: "claude-x" })).toBe("Cloud · claude-x");
    expect(answeredByText(null)).toBe("");
  });

  it("show a model id that is a path by its last segment, without .gguf", () => {
    const path = "/usr/share/llama.cpp/models/ornith-ai_Ornith-1.5-35B-A3B-GGUF/Ornith-1.5-35B-Q4_K_M.gguf";
    expect(modelLabel(path)).toBe("Ornith-1.5-35B-Q4_K_M");
    expect(modelLabel("C:\\models\\small.GGUF")).toBe("small");
    expect(modelLabel("qwen3-coder")).toBe("qwen3-coder");
    expect(modelLabel("llama3.3:70b")).toBe("llama3.3:70b");
    expect(modelLabel("/models/")).toBe("models");
    expect(modelLabel("/")).toBe("/");
    expect(modelLabel("")).toBe("");
    expect(answeredByText({ profile: "Local", model: path })).toBe("Local · Ornith-1.5-35B-Q4_K_M");
  });

  it("send on Enter, never on Shift+Enter or while composing", () => {
    expect(sendsOnKey({ key: "Enter", shiftKey: false })).toBe(true);
    expect(sendsOnKey({ key: "Enter", shiftKey: true })).toBe(false);
    expect(sendsOnKey({ key: "Enter", shiftKey: false, isComposing: true })).toBe(false);
    expect(sendsOnKey({ key: "a", shiftKey: false })).toBe(false);
  });

  it("say on the status line how a turn ended, only when it did not answer", () => {
    expect(endStatus({ status: "answered", error: null })).toBeNull();
    expect(endStatus({ status: "failed", error: "401 Unauthorized\nbody" })).toBe("Assistant: 401 Unauthorized");
    expect(endStatus({ status: "capped", error: null })).toBe("Assistant: tool calls per turn spent");
    expect(endStatus({ status: "answered", error: null, failing: "requirements: 0/1 pass" })).toBe("Assistant: its requirements still fail on the part");
    expect(endStatus({ status: "cut", error: null })).toBe("Assistant: the answer ran past the token limit, ask for a smaller step");
    expect(endStatus({ status: "stopped", error: null })).toBe("Assistant stopped");
  });
});
