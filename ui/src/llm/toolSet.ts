// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The one place a page obtains its tool set: the MCP page and the window both go through here.
import { createLlmTools, type LlmToolContext } from "./tools";
import type { LlmToolSet } from "./types";

export const toolSet = (context: LlmToolContext): LlmToolSet => createLlmTools(context);
