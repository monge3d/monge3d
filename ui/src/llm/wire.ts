// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The conversation in neutral terms, and its translation to and from the two wire formats: an
// OpenAI-compatible `/v1/chat/completions` and Anthropic's Messages API, both with tools.
import type { LlmContent, LlmToolDefinition, LlmToolResult } from "./types";

export type LlmFormat = "openai" | "anthropic";

/** `arguments` stays the text the model sent when it is not a JSON object. */
export interface ToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export type ChatMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; calls: ToolCall[] }
  | { role: "tool"; results: { id: string; name: string; result: LlmToolResult }[] };

export interface CompletionRequest {
  system: string;
  messages: readonly ChatMessage[];
  tools: readonly LlmToolDefinition[];
  maxTokens: number;
}

export interface Completion {
  text: string;
  calls: ToolCall[];
  /** `length`: cut at the token limit. */
  stop: "end" | "tools" | "length" | "other";
}

const textOf = (content: readonly LlmContent[]) =>
  content
    .filter((each): each is Extract<LlmContent, { type: "text" }> => each.type === "text")
    .map((each) => each.text)
    .join("\n");
const images = (content: readonly LlmContent[]) => content.filter((each): each is Extract<LlmContent, { type: "image" }> => each.type === "image");
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const resultText = (result: LlmToolResult) => {
  const written = textOf(result.content);
  return result.isError ? `error: ${written}` : written;
};

/** The body of a chat completion; the shell adds the model. Images of tool results follow as a user message, the tool role carrying text only. */
export function openAiRequest(request: CompletionRequest): Record<string, unknown> {
  const messages: unknown[] = request.system ? [{ role: "system", content: request.system }] : [];
  for (const message of request.messages) {
    if (message.role === "user") messages.push({ role: "user", content: message.text });
    else if (message.role === "assistant")
      messages.push({
        role: "assistant",
        content: message.text || null,
        ...(message.calls.length > 0
          ? { tool_calls: message.calls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {}) } })) }
          : {}),
      });
    else {
      const pictures: unknown[] = [];
      for (const { id, name, result } of message.results) {
        messages.push({ role: "tool", tool_call_id: id, content: resultText(result) });
        for (const image of images(result.content)) pictures.push({ type: "text", text: `${name} ${id}` }, { type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.data}` } });
      }
      if (pictures.length > 0) messages.push({ role: "user", content: pictures });
    }
  }
  return {
    messages,
    max_tokens: request.maxTokens,
    ...(request.tools.length > 0 ? { tools: request.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } })) } : {}),
  };
}

const parsedArguments = (text: unknown): unknown => {
  if (typeof text !== "string") return isObject(text) ? text : {};
  if (text.trim() === "") return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : text;
  } catch {
    return text;
  }
};

export function openAiCompletion(body: unknown): Completion {
  const choice = isObject(body) && Array.isArray(body.choices) ? (body.choices[0] as unknown) : undefined;
  if (!isObject(choice) || !isObject(choice.message)) throw new Error("the answer holds no message");
  const message = choice.message;
  const calls = (Array.isArray(message.tool_calls) ? message.tool_calls : []).filter(isObject).map((call, index) => {
    const fn = isObject(call.function) ? call.function : {};
    return { id: typeof call.id === "string" && call.id ? call.id : `call_${index}`, name: String(fn.name ?? ""), arguments: parsedArguments(fn.arguments) };
  });
  const reason = choice.finish_reason;
  return {
    text: typeof message.content === "string" ? message.content : "",
    calls,
    stop: calls.length > 0 || reason === "tool_calls" ? "tools" : reason === "length" ? "length" : reason === "stop" ? "end" : "other",
  };
}

/** A call id of another format kept within the characters Messages accepts, so that a conversation moves between endpoints. */
const toolUseId = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "_") || "toolu";

/** The body of a Messages request; the shell adds the model. Successive user turns are merged, as the format requires them to alternate. */
export function anthropicRequest(request: CompletionRequest): Record<string, unknown> {
  const messages: { role: "user" | "assistant"; content: unknown[] }[] = [];
  const push = (role: "user" | "assistant", content: unknown[]) => {
    const last = messages.at(-1);
    if (last && last.role === role) last.content.push(...content);
    else messages.push({ role, content });
  };
  for (const message of request.messages) {
    if (message.role === "user") push("user", [{ type: "text", text: message.text }]);
    else if (message.role === "assistant")
      push("assistant", [
        ...(message.text ? [{ type: "text", text: message.text }] : []),
        ...message.calls.map((call) => ({ type: "tool_use", id: toolUseId(call.id), name: call.name, input: isObject(call.arguments) ? call.arguments : {} })),
      ]);
    else
      push(
        "user",
        message.results.map(({ id, result }) => ({
          type: "tool_result",
          tool_use_id: toolUseId(id),
          content: result.content.map((each) => (each.type === "text" ? { type: "text", text: each.text } : { type: "image", source: { type: "base64", media_type: each.mimeType, data: each.data } })),
          ...(result.isError ? { is_error: true } : {}),
        })),
      );
  }
  return {
    max_tokens: request.maxTokens,
    ...(request.system ? { system: request.system } : {}),
    messages,
    ...(request.tools.length > 0 ? { tools: request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema })) } : {}),
  };
}

export function anthropicCompletion(body: unknown): Completion {
  if (!isObject(body) || !Array.isArray(body.content)) throw new Error("the answer holds no content");
  const blocks = body.content.filter(isObject);
  const calls = blocks
    .filter((block) => block.type === "tool_use")
    .map((block, index) => ({ id: typeof block.id === "string" && block.id ? block.id : `toolu_${index}`, name: String(block.name ?? ""), arguments: isObject(block.input) ? block.input : {} }));
  const reason = body.stop_reason;
  return {
    text: blocks
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text as string)
      .join(""),
    calls,
    stop: calls.length > 0 || reason === "tool_use" ? "tools" : reason === "max_tokens" ? "length" : reason === "end_turn" || reason === "stop_sequence" ? "end" : "other",
  };
}

export const requestOf = (format: LlmFormat, request: CompletionRequest) => (format === "anthropic" ? anthropicRequest(request) : openAiRequest(request));
export const completionOf = (format: LlmFormat, body: unknown) => (format === "anthropic" ? anthropicCompletion(body) : openAiCompletion(body));
