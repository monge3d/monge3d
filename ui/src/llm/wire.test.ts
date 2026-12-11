// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The answers below are written by hand in the shapes the two formats document, not recorded.
import { describe, expect, it } from "vitest";

import { type Completer, type LlmShell, shellCompleter } from "./completer";
import { anthropicCompletion, anthropicRequest, type CompletionRequest, openAiCompletion, openAiRequest } from "./wire";

const PNG = "iVBORw0KGgo=";

const REQUEST: CompletionRequest = {
  system: "Act on the part.",
  maxTokens: 512,
  tools: [{ name: "render_view", description: "A PNG.", inputSchema: { type: "object", properties: { view: { type: "string" } }, required: ["view"] } }],
  messages: [
    { role: "user", text: "show it" },
    { role: "assistant", text: "Looking.", calls: [{ id: "c1", name: "render_view", arguments: { view: "iso" } }] },
    {
      role: "tool",
      results: [
        {
          id: "c1",
          name: "render_view",
          result: {
            content: [
              { type: "text", text: "iso" },
              { type: "image", mimeType: "image/png", data: PNG },
            ],
          },
        },
      ],
    },
    { role: "user", text: "thanks" },
  ],
};

describe("the OpenAI-compatible format", () => {
  it("writes a transcript, the images of a tool after its results", () => {
    expect(openAiRequest(REQUEST)).toEqual({
      max_tokens: 512,
      tools: [{ type: "function", function: { name: "render_view", description: "A PNG.", parameters: REQUEST.tools[0]?.inputSchema } }],
      messages: [
        { role: "system", content: "Act on the part." },
        { role: "user", content: "show it" },
        { role: "assistant", content: "Looking.", tool_calls: [{ id: "c1", type: "function", function: { name: "render_view", arguments: '{"view":"iso"}' } }] },
        { role: "tool", tool_call_id: "c1", content: "iso" },
        {
          role: "user",
          content: [
            { type: "text", text: "render_view c1" },
            { type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } },
          ],
        },
        { role: "user", content: "thanks" },
      ],
    });
  });

  it("writes an error result as such, and an assistant message without text as null content", () => {
    const body = openAiRequest({
      ...REQUEST,
      messages: [
        { role: "assistant", text: "", calls: [{ id: "a", name: "undo", arguments: {} }] },
        { role: "tool", results: [{ id: "a", name: "undo", result: { content: [{ type: "text", text: "nothing to undo" }], isError: true } }] },
      ],
    });
    expect(body.messages).toEqual([
      { role: "system", content: "Act on the part." },
      { role: "assistant", content: null, tool_calls: [{ id: "a", type: "function", function: { name: "undo", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "a", content: "error: nothing to undo" },
    ]);
  });

  it("reads tool calls, arguments that are not JSON kept as text", () => {
    const answer = {
      id: "chatcmpl-1",
      object: "chat.completion",
      model: "qwen3",
      choices: [
        {
          index: 0,
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: "call_a", type: "function", function: { name: "run_journal", arguments: '{"code":"part.features()"}' } },
              { id: "call_b", type: "function", function: { name: "describe_part", arguments: "" } },
              { id: "call_c", type: "function", function: { name: "undo", arguments: "{broken" } },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    expect(openAiCompletion(answer)).toEqual({
      text: "",
      stop: "tools",
      calls: [
        { id: "call_a", name: "run_journal", arguments: { code: "part.features()" } },
        { id: "call_b", name: "describe_part", arguments: {} },
        { id: "call_c", name: "undo", arguments: "{broken" },
      ],
    });
  });

  it("reads a text answer and its stop", () => {
    const answer = { choices: [{ index: 0, finish_reason: "length", message: { role: "assistant", content: "The block is" } }] };
    expect(openAiCompletion(answer)).toEqual({ text: "The block is", calls: [], stop: "length" });
    expect(() => openAiCompletion({ choices: [] })).toThrow("the answer holds no message");
  });
});

describe("the Anthropic Messages format", () => {
  it("writes a transcript, tool results and the next user text in one user message", () => {
    expect(anthropicRequest(REQUEST)).toEqual({
      max_tokens: 512,
      system: "Act on the part.",
      tools: [{ name: "render_view", description: "A PNG.", input_schema: REQUEST.tools[0]?.inputSchema }],
      messages: [
        { role: "user", content: [{ type: "text", text: "show it" }] },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Looking." },
            { type: "tool_use", id: "c1", name: "render_view", input: { view: "iso" } },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "c1",
              content: [
                { type: "text", text: "iso" },
                { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } },
              ],
            },
            { type: "text", text: "thanks" },
          ],
        },
      ],
    });
  });

  it("marks an error result", () => {
    const body = anthropicRequest({ ...REQUEST, messages: [{ role: "tool", results: [{ id: "t", name: "undo", result: { content: [{ type: "text", text: "nothing to undo" }], isError: true } }] }] });
    expect(body.messages).toEqual([{ role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: "nothing to undo" }], is_error: true }] }]);
  });

  it("reads tool uses and text", () => {
    const answer = {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude",
      content: [
        { type: "text", text: "I will add a hole." },
        { type: "tool_use", id: "toolu_1", name: "run_journal", input: { code: "part.addFeature('hole', {})" } },
      ],
      stop_reason: "tool_use",
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5 },
    };
    expect(anthropicCompletion(answer)).toEqual({ text: "I will add a hole.", stop: "tools", calls: [{ id: "toolu_1", name: "run_journal", arguments: { code: "part.addFeature('hole', {})" } }] });
    expect(anthropicCompletion({ content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" })).toEqual({ text: "Done.", calls: [], stop: "end" });
    expect(() => anthropicCompletion({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })).toThrow("the answer holds no content");
  });
});

function fakeShell(format: "openai" | "anthropic", answer: (id: string) => Promise<Awaited<ReturnType<LlmShell["complete"]>>>) {
  const log: string[] = [];
  const shell: LlmShell = {
    settings: async () => ({ profiles: [{ id: "p", name: "", format, address: "http://127.0.0.1:1", model: "m", keySet: true }], active: "p", model: "m", maxToolCalls: 20 }),
    setSettings: async () => shell.settings(),
    setProfile: async () => shell.settings(),
    deleteProfile: async () => shell.settings(),
    test: async () => ({ ok: true, latency: 1 }),
    listModels: async () => ({ ok: true, models: [] }),
    complete: async (id, body) => {
      log.push(`complete ${Object.keys(body).sort().join(",")}`);
      return answer(id);
    },
    cancel: async (id) => void log.push(`cancel ${id}`),
  };
  return { shell, log };
}

describe("a completer through the shell", () => {
  it("sends the body of the format set and reads its answer", async () => {
    const { shell, log } = fakeShell("anthropic", async () => ({ ok: true, body: { content: [{ type: "text", text: "Hi" }], stop_reason: "end_turn" } }));
    expect(await shellCompleter(shell).complete(REQUEST, new AbortController().signal)).toEqual({ text: "Hi", calls: [], stop: "end", by: { profile: "127.0.0.1", model: "m" } });
    expect(log).toEqual(["complete max_tokens,messages,system,tools"]);
  });

  it("throws the endpoint's error", async () => {
    const { shell } = fakeShell("openai", async () => ({ ok: false, error: "HTTP 500: boom" }));
    await expect(shellCompleter(shell).complete(REQUEST, new AbortController().signal)).rejects.toThrow("HTTP 500: boom");
  });

  it("cancels the request when stopped", async () => {
    let finish: (value: Awaited<ReturnType<LlmShell["complete"]>>) => void = () => {};
    const { shell, log } = fakeShell("openai", () => new Promise((resolve) => (finish = resolve)));
    const controller = new AbortController();
    const completer: Completer = shellCompleter(shell);
    const pending = completer.complete(REQUEST, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    finish({ ok: false, error: "stopped" });
    await expect(pending).rejects.toThrow("stopped");
    expect(log[1]).toMatch(/^cancel /);
  });
});
