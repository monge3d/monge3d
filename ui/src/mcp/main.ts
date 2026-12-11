// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The page of `Monge3D --mcp`: shown in no window, it opens the parts the shell read and answers
// the MCP client's tool calls on them.
import { EngineClient, httpTransport } from "../engine/client";
import type { JournalHost } from "../macro/api";
import { canRenderViews, viewRenderer } from "../llm/renderView";
import { serveToolSet, type ToolBridge } from "../llm/serve";
import { toolSet } from "../llm/toolSet";

/** What the shell gives this page (`packaging/desktop/mcpPreload.cjs`). */
interface McpBridge extends ToolBridge {
  /** The part files of the command line, in their order. */
  parts(): Promise<{ name: string; content: string }[]>;
  /** Writes a part back to the file of its rank among `parts`. */
  save(index: number, content: string): Promise<void>;
  fail(message: string): void;
}

const bridge = (globalThis as { monge3dMcp?: McpBridge }).monge3dMcp;

async function main(shell: McpBridge): Promise<void> {
  const engine = new EngineClient(httpTransport);
  const files: number[] = [];
  // The documents of this session as tabs would name them: the files of the command line, then the parts journals made.
  const documents: { doc: number; name: string }[] = [];
  for (const part of await shell.parts()) {
    const { doc } = await engine.openFile(part.content);
    files.push(doc);
    documents.push({ doc, name: part.name.replace(/^.*[\\/]/, "").replace(/\.mprt$/i, "") });
  }
  if (documents.length === 0) documents.push({ doc: (await engine.createPart("part", "mm")).doc, name: "part" });
  // The tools act on the work part of the document shown last, the first one until a journal shows another.
  let shown = documents[0]!.doc;
  const host: JournalHost = {
    get name() {
      return documents.find((each) => each.doc === shown)?.name ?? "part";
    },
    save: async (doc) => {
      const index = files.indexOf(doc);
      if (index < 0) throw new Error("this part has no file of its own");
      await shell.save(index, await engine.saveToFile(doc));
    },
    createPart: async (name, units) => {
      const { doc } = await engine.createPart(name, units);
      documents.push({ doc, name });
      return doc;
    },
    show: async (doc, name) => {
      const known = documents.find((each) => each.doc === doc);
      if (known) known.name = name;
      else documents.push({ doc, name });
      shown = doc;
    },
    documents: async () => documents.map((each) => ({ ...each })),
  };
  let work = shown;
  const follow = async () => {
    const chosen = (await engine.assemblyStateInContext(shown)).workPart;
    work = chosen && chosen.occurrence.length > 0 ? chosen.doc : shown;
  };
  serveToolSet(shell, toolSet({ engine, doc: () => work, displayed: () => shown, host, changed: follow, ...(canRenderViews() ? { render: viewRenderer(engine) } : {}) }));
}

if (bridge) void main(bridge).catch((error: unknown) => bridge.fail(error instanceof Error ? error.message : String(error)));
