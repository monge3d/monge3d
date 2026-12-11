// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// What of the transcript is resent at each request: old tool results become one-line stubs, every
// call keeping a result, so that a long turn does not resend megabytes nor fill a small context.
import type { LlmToolResult } from "./types";
import type { ChatMessage } from "./wire";

/** The latest results always sent in full: with a batch not yet stubbed, at most 7 of them, under 64 KB of api_reference answers (5 to 9 KB each). */
export const KEEP_RESULTS = 4;
/** Results are stubbed this many at a time, so that the prefix an endpoint cached changes only once per batch. */
export const STUB_BATCH = 4;
/** A shorter text costs less than the cache it would break. */
const STUB_ABOVE = 400;

const stub = (name: string, what: string) => `[earlier ${name} ${what} omitted; call it again if needed]`;

const textLength = (result: LlmToolResult) => result.content.reduce((sum, each) => sum + (each.type === "text" ? each.text.length : 0), 0);
const hasImage = (result: LlmToolResult) => result.content.some((each) => each.type === "image");

/**
 * The messages as sent: results before a watermark that moves by `STUB_BATCH` lose their text,
 * every describe_part but the latest too, and every image but the latest. The watermark depends on
 * the count of results only, so a stub once written stays.
 */
export function trimmed(messages: readonly ChatMessage[]): ChatMessage[] {
  const all = messages.flatMap((message) => (message.role === "tool" ? message.results : []));
  const cut = Math.max(0, Math.floor((all.length - KEEP_RESULTS) / STUB_BATCH)) * STUB_BATCH;
  const lastDescribe = all.findLastIndex((each) => each.name === "describe_part");
  const lastImage = all.findLastIndex((each) => hasImage(each.result));
  let index = 0;
  return messages.map((message) => {
    if (message.role !== "tool") return message;
    let touched = false;
    const results = message.results.map((each) => {
      const at = index++;
      const { name, result } = each;
      const dropText = at !== lastDescribe && textLength(result) > STUB_ABOVE && (at < cut || name === "describe_part");
      const dropImage = at !== lastImage && hasImage(result);
      if (!dropText && !dropImage) return each;
      touched = true;
      const content = dropText
        ? [{ type: "text" as const, text: stub(name, "result") }]
        : [...result.content.filter((part) => part.type === "text"), { type: "text" as const, text: stub(name, "image") }];
      return { ...each, result: { ...result, content } };
    });
    return touched ? { role: "tool", results } : message;
  });
}
