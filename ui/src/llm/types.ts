// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The tools a language model drives a part with. One set serves both the MCP server of the desktop
// shell and the conversation panel; results take the shape of MCP's `CallToolResult` so that the
// server forwards them untouched.

export interface LlmToolDefinition {
  name: string;
  description: string;
  /** A JSON Schema object for the arguments. */
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}

export type LlmContent = { type: "text"; text: string } | { type: "image"; mimeType: "image/png"; data: string };

export interface LlmToolResult {
  content: LlmContent[];
  isError?: boolean;
}

export interface LlmToolSet {
  definitions: readonly LlmToolDefinition[];
  /** Never throws: a refusal or a failure is a result with `isError`. */
  call(name: string, args: unknown): Promise<LlmToolResult>;
  /** While a map is given, each call that changes a document adds it with its count of Undo steps before, unless it is there: what a turn of the conversation touched. */
  track?(ledger: Map<number, number> | null): void;
  /** Whether requirements are set, and the verdict text when one of them fails on the part now; absent where none are kept. */
  verdict?(): Promise<{ set: boolean; failing: string | null }>;
}
