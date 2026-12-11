// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { SYSTEM_PROMPT } from "./prompt";
import { serveToolSet, type ToolBridge } from "./serve";
import type { LlmToolResult, LlmToolSet } from "./types";

function bridge() {
  const results: [number, LlmToolResult][] = [];
  let call: (id: number, name: string, args: unknown) => void = () => undefined;
  let definitions: LlmToolSet["definitions"] | null = null;
  let instructions = "";
  const shell: ToolBridge = {
    ready: (given, text) => {
      definitions = given;
      instructions = text;
    },
    onCall: (callback) => void (call = callback),
    result: (id, result) => void results.push([id, result]),
  };
  return { shell, results, call: (id: number, name: string) => call(id, name, {}), definitions: () => definitions, instructions: () => instructions };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a page's tools served to the shell", () => {
  it("says it is ready with its definitions and answers each call by its id, a throw as an error", async () => {
    const { shell, results, call, definitions, instructions } = bridge();
    const tools: LlmToolSet = {
      definitions: [{ name: "a", description: "", inputSchema: { type: "object", properties: {} } }],
      call: async (name) => {
        if (name === "boom") throw new Error("broken");
        return { content: [{ type: "text", text: name }] };
      },
    };
    serveToolSet(shell, tools);
    expect(definitions()).toBe(tools.definitions);
    expect(instructions()).toBe(SYSTEM_PROMPT);
    call(7, "a");
    call(8, "boom");
    await settle();
    expect(results).toEqual([
      [7, { content: [{ type: "text", text: "a" }] }],
      [8, { content: [{ type: "text", text: "broken" }], isError: true }],
    ]);
  });
});
