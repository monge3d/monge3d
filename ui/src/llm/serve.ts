// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { SYSTEM_PROMPT } from "./prompt";
import type { LlmToolResult, LlmToolSet } from "./types";

/** How the shell reaches a page's tools (`packaging/desktop/mcp.mjs`, `pageTools`). */
export interface ToolBridge {
  /** `instructions` is what the MCP server answers `initialize` with. */
  ready(definitions: LlmToolSet["definitions"], instructions: string): void;
  onCall(callback: (id: number, name: string, args: unknown) => void): void;
  result(id: number, result: LlmToolResult): void;
}

const failure = (error: unknown): LlmToolResult => ({ content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true });

/** Answers every call the shell sends with a result, a failure included. */
export function serveToolSet(bridge: ToolBridge, tools: LlmToolSet): void {
  bridge.onCall((id, name, args) => {
    void tools
      .call(String(name), args)
      .catch(failure)
      .then((result) => bridge.result(id, result));
  });
  bridge.ready(tools.definitions, SYSTEM_PROMPT);
}
