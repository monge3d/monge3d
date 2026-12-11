// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { type ChatContext, createChat } from "./chat";
import type { Completer } from "./completer";
import { KEEP_RESULTS, STUB_BATCH, trimmed } from "./trim";
import type { LlmToolResult, LlmToolSet } from "./types";
import { anthropicRequest, type ChatMessage, type Completion, type CompletionRequest, openAiRequest } from "./wire";

/** Twenty completions of one call each: references of 7 KB, a describe_part every fifth, a view every seventh. */
const NAMES = Array.from({ length: 20 }, (_, index) => (index % 5 === 4 ? "describe_part" : index % 7 === 6 ? "render_view" : "api_reference"));

function bench() {
  const originals = new Map<string, LlmToolResult>();
  let next = 0;
  const tools: LlmToolSet = {
    definitions: [],
    async call(name) {
      const id = `t${next}`;
      const result: LlmToolResult =
        name === "render_view"
          ? { content: [{ type: "image", mimeType: "image/png", data: "A".repeat(20_000) }, { type: "text", text: "F1 face:1" }] }
          : { content: [{ type: "text", text: `${name} ${next} `.padEnd(name === "describe_part" ? 3000 : 7000, "x") }] };
      originals.set(id, result);
      next += 1;
      return result;
    },
  };
  const requests: CompletionRequest[] = [];
  const answers: Completion[] = NAMES.map((name, index) => ({ text: "", calls: [{ id: `t${index}`, name, arguments: {} }], stop: "tools" }));
  const completer: Completer = {
    async complete(request) {
      requests.push(structuredClone({ ...request, messages: [...request.messages] }));
      return answers.shift() ?? { text: "Built.", calls: [], stop: "end" };
    },
  };
  const engine = {} as ChatContext["engine"];
  return { chat: createChat({ completer, tools, engine, doc: () => null, system: "S", maxToolCalls: () => 30 }), requests, originals };
}

const untrimmed = (messages: readonly ChatMessage[], originals: Map<string, LlmToolResult>): ChatMessage[] =>
  messages.map((message) => (message.role === "tool" ? { role: "tool", results: message.results.map((each) => ({ ...each, result: originals.get(each.id) as LlmToolResult })) } : message));

const bytes = (request: CompletionRequest) => JSON.stringify(openAiRequest(request)).length;

describe("the transcript resent", () => {
  it("sends far fewer bytes over a 20-call turn, every call keeping a result in both formats", async () => {
    const { chat, requests, originals } = bench();
    const turn = await chat.send("build it");
    expect(turn.calls).toHaveLength(20);
    expect(requests).toHaveLength(21);

    const sent = requests.reduce((sum, each) => sum + bytes(each), 0);
    const whole = requests.reduce((sum, each) => sum + bytes({ ...each, messages: untrimmed(each.messages, originals) }), 0);
    expect(sent / whole).toBeLessThan(0.6);
    const last = requests.at(-1) as CompletionRequest;
    expect(bytes(last)).toBeLessThan(80_000);

    for (const request of requests) {
      const openai = openAiRequest(request).messages as { role: string; tool_calls?: { id: string }[]; tool_call_id?: string }[];
      expect(openai.filter((each) => each.role === "tool").map((each) => each.tool_call_id)).toEqual(openai.flatMap((each) => each.tool_calls ?? []).map((each) => each.id));
      const anthropic = anthropicRequest(request).messages as { content: { type: string; id?: string; tool_use_id?: string }[] }[];
      const blocks = anthropic.flatMap((each) => each.content);
      expect(blocks.filter((each) => each.type === "tool_result").map((each) => each.tool_use_id)).toEqual(blocks.filter((each) => each.type === "tool_use").map((each) => each.id));
    }
  });

  it("keeps the latest results, the latest describe_part and the latest image whole, stubs the rest", async () => {
    const { chat, requests } = bench();
    await chat.send("build it");
    const results = (requests.at(-1) as CompletionRequest).messages.flatMap((each) => (each.role === "tool" ? each.results : []));
    const whole = results.map((each) => !each.result.content.some((part) => part.type === "text" && part.text.startsWith("[earlier")));
    const latest = results.length - KEEP_RESULTS;
    results.forEach(({ name }, index) => {
      const lastOfName = results.findLastIndex((each) => each.name === name) === index;
      if (name === "describe_part") expect(whole[index]).toBe(lastOfName);
      else if (name === "api_reference" && index >= latest) expect(whole[index]).toBe(true);
      else if (name === "api_reference" && index < results.length - KEEP_RESULTS - STUB_BATCH) expect(whole[index]).toBe(false);
    });
    const images = results.filter((each) => each.result.content.some((part) => part.type === "image"));
    expect(images.map((each) => each.id)).toEqual([results.findLast((each) => each.name === "render_view")?.id]);
    expect(results[0]?.result.content).toEqual([{ type: "text", text: "[earlier api_reference result omitted; call it again if needed]" }]);
  });

  it("rewrites what was sent before only once per batch, or for a newer describe_part or image", async () => {
    const { chat, requests } = bench();
    await chat.send("build it");
    let rewrites = 0;
    for (let index = 1; index < requests.length; index += 1) {
      const before = (requests[index - 1] as CompletionRequest).messages;
      const now = (requests[index] as CompletionRequest).messages;
      if (before.some((each, at) => JSON.stringify(each) !== JSON.stringify(now[at]))) rewrites += 1;
    }
    const batches = Math.floor((20 - KEEP_RESULTS) / STUB_BATCH);
    const newer = NAMES.filter((name) => name !== "api_reference").length - 2;
    expect(rewrites).toBeLessThanOrEqual(batches + newer);
    expect(rewrites).toBeLessThan(requests.length / 2);
  });

  it("leaves a short transcript and short results untouched", () => {
    const messages: ChatMessage[] = [
      { role: "user", text: "hi" },
      { role: "assistant", text: "", calls: [{ id: "a", name: "describe_part", arguments: {} }] },
      { role: "tool", results: [{ id: "a", name: "describe_part", result: { content: [{ type: "text", text: "short" }] } }] },
      { role: "assistant", text: "", calls: [{ id: "b", name: "describe_part", arguments: {} }] },
      { role: "tool", results: [{ id: "b", name: "describe_part", result: { content: [{ type: "text", text: "short again" }] } }] },
    ];
    const sent = trimmed(messages);
    expect(sent).toEqual(messages);
    expect(sent[2]).toBe(messages[2]);
  });
});
