// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { DocumentState } from "../engine/types";
import { announces, type ChatContext, createChat, MAX_REPAIRS, NUDGE, NUDGE_CUT, NUDGE_CUT_SILENT, NUDGE_REQUIREMENTS, repairText } from "./chat";
import { type Completer, type LlmSettings, type LlmShell, shellCompleter, Stopped } from "./completer";
import type { LlmToolResult, LlmToolSet } from "./types";
import type { Completion, CompletionRequest } from "./wire";

/** A part whose history is a stack of feature counts; `doc.join` folds the steps above a mark into one. */
function fakeEngine() {
  let history: number[] = [1];
  const state = () => {
    const count = history.at(-1) as number;
    return { features: Array.from({ length: count }, (_, index) => ({ id: index + 1, type: index === 0 ? "sketch" : "extrude", name: "" })), canUndo: history.length > 1 } as unknown as DocumentState;
  };
  return {
    add: () => void (history = [...history, (history.at(-1) as number) + 1]),
    engine: {
      documentState: async () => state(),
      steps: async () => history.length - 1,
      joinSteps: async (_doc: number, since: number) => void (history = [...history.slice(0, since + 1), history.at(-1) as number]),
      undo: async () => void (history = history.slice(0, -1)),
    } as unknown as ChatContext["engine"],
  };
}

const ok = (text: string): LlmToolResult => ({ content: [{ type: "text", text }] });

function fakeTools(part: ReturnType<typeof fakeEngine>, wait?: () => Promise<void>) {
  const called: string[] = [];
  const tools: LlmToolSet = {
    definitions: [{ name: "add_feature", description: "d", inputSchema: { type: "object", properties: {} } }],
    async call(name, args) {
      called.push(`${name} ${JSON.stringify(args)}`);
      await wait?.();
      if (name === "describe_entities") return ok("face F1: plane, area 100");
      if (name === "describe_part") return ok("volume 1000 mm3");
      if (name === "api_reference") return ok("extrude: { sketch, distance }");
      if (name === "add_feature") {
        part.add();
        return ok("change:\nnew feature");
      }
      return { content: [{ type: "text", text: `no tool ${name}` }], isError: true };
    },
  };
  return { tools, called };
}

/** Answers the completions given in order, then the text "done"; records each request. */
function scripted(answers: Completion[]): Completer & { requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  return {
    requests,
    async complete(request) {
      requests.push(structuredClone({ ...request, messages: [...request.messages] }));
      return answers.shift() ?? { text: "done", calls: [], stop: "end" };
    },
  };
}

const calls = (...names: string[]): Completion => ({ text: "", calls: names.map((name, index) => ({ id: `c${index}`, name, arguments: {} })), stop: "tools" });

describe("a turn of the conversation", () => {
  it("runs the tool calls, sends their results back, and is one Undo step", async () => {
    const part = fakeEngine();
    const { tools, called } = fakeTools(part);
    const completer = scripted([calls("add_feature", "add_feature"), calls("add_feature")]);
    const chat = createChat({ completer, tools, engine: part.engine, doc: () => 1 });
    const turn = await chat.send("make three extrusions");
    expect(turn.status).toBe("answered");
    expect(turn.reply).toBe("done");
    expect(turn.calls.map((each) => [each.name, each.error])).toEqual([
      ["add_feature", null],
      ["add_feature", null],
      ["add_feature", null],
    ]);
    expect(called).toHaveLength(3);
    expect(turn.steps).toEqual([{ doc: 1, before: 0, after: 1 }]);
    expect(turn.created.map((each) => each.id)).toEqual([2, 3, 4]);
    expect(completer.requests).toHaveLength(3);
    expect(completer.requests[1]?.messages.at(-1)).toEqual({ role: "tool", results: [expect.objectContaining({ id: "c0" }), expect.objectContaining({ id: "c1" })] });

    expect(await chat.canUndoTurn(turn)).toBe(true);
    expect(await chat.undoTurn(turn)).toBe(true);
    expect((await part.engine.documentState(1)).features).toHaveLength(1);
    expect(await chat.canUndoTurn(turn)).toBe(false);
    await chat.send("again");
    expect(completer.requests.at(-1)?.messages.at(-1)).toEqual({ role: "user", text: "The user undid your previous turn.\n\nagain" });
  });

  it("is not undone when a step came after it", async () => {
    const part = fakeEngine();
    const chat = createChat({ completer: scripted([calls("add_feature")]), tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 });
    const turn = await chat.send("one");
    part.add();
    expect(await chat.undoTurn(turn)).toBe(false);
  });

  it("stops at the cap of tool calls, answering every call", async () => {
    const part = fakeEngine();
    const { tools, called } = fakeTools(part);
    const completer = scripted([calls("add_feature", "add_feature"), calls("add_feature", "add_feature"), calls("add_feature")]);
    const chat = createChat({ completer, tools, engine: part.engine, doc: () => 1, maxToolCalls: () => 3 });
    const turn = await chat.send("many");
    expect(turn.status).toBe("capped");
    expect(called).toHaveLength(3);
    expect(turn.calls).toHaveLength(4);
    expect(turn.calls[3]?.error).toBe("the 3 tool calls of the turn are spent");
    expect(completer.requests).toHaveLength(2);
    expect(turn.steps).toEqual([{ doc: 1, before: 0, after: 1 }]);
  });

  it("stops while waiting for the endpoint", async () => {
    const part = fakeEngine();
    const completer: Completer = {
      complete: (_request, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Stopped()))),
    };
    const chat = createChat({ completer, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 });
    const turn = chat.send("wait");
    expect(chat.running).toBe(true);
    await expect(chat.send("another")).rejects.toThrow("a turn is running");
    chat.stop();
    expect((await turn).status).toBe("stopped");
    expect(chat.running).toBe(false);
  });

  it("stops after the tool call running, the calls left answered as stopped", async () => {
    const part = fakeEngine();
    let release = () => {};
    const { tools, called } = fakeTools(part, () => new Promise<void>((resolve) => (release = resolve)));
    const completer = scripted([calls("add_feature", "add_feature")]);
    const chat = createChat({ completer, tools, engine: part.engine, doc: () => 1 });
    const turn = chat.send("two");
    await new Promise((resolve) => setTimeout(resolve, 0));
    chat.stop();
    release();
    const done = await turn;
    expect(done.status).toBe("stopped");
    expect(called).toHaveLength(1);
    expect(done.calls.map((each) => each.error)).toEqual([null, "stopped"]);
    expect(done.created).toHaveLength(1);
  });

  it("fails with the endpoint's error", async () => {
    const part = fakeEngine();
    const completer: Completer = {
      complete: async () => {
        throw new Error("HTTP 401: invalid key");
      },
    };
    const turn = await createChat({ completer, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("hello");
    expect([turn.status, turn.error]).toEqual(["failed", "HTTP 401: invalid key"]);
    expect(turn.steps).toEqual([{ doc: 1, before: 0, after: 0 }]);
  });

  it("attaches the selection described, and refuses arguments that are not an object", async () => {
    const part = fakeEngine();
    const { tools, called } = fakeTools(part);
    const completer = scripted([{ text: "", calls: [{ id: "x", name: "add_feature", arguments: "{oops" }], stop: "tools" }]);
    const turn = await createChat({ completer, tools, engine: part.engine, doc: () => 1 }).send("move this", { selection: ["F1"] });
    expect(completer.requests[0]?.messages[0]).toEqual({ role: "user", text: "move this\n\nSelected:\nface F1: plane, area 100" });
    expect(called).toEqual(['describe_entities {"names":["F1"]}']);
    expect(turn.calls[0]?.error).toBe("the arguments are not a JSON object");
    expect(turn.text).toBe("move this");
  });

  it("follows a request in workshop terms with their meaning, before the selection", async () => {
    const part = fakeEngine();
    const completer = scripted([{ text: "done", calls: [], stop: "end" }]);
    await createChat({ completer, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("chanfreine les coins", { selection: ["F1"] });
    const sent = completer.requests[0]?.messages[0];
    const text = sent && "text" in sent ? sent.text : "";
    expect(text.startsWith("chanfreine les coins\n\nWorkshop terms in this request:\n- The corners")).toBe(true);
    expect(text).toContain('direction: "thickness"');
    expect(text).toContain("Start your answer with one line");
    expect(text.endsWith("Selected:\nface F1: plane, area 100")).toBe(true);
  });

  it("runs without a part, the tools answering for themselves", async () => {
    const part = fakeEngine();
    const turn = await createChat({ completer: scripted([]), tools: fakeTools(part).tools, engine: part.engine, doc: () => null }).send("hi");
    expect([turn.status, turn.steps, turn.created]).toEqual(["answered", null, []]);
  });
});

const says = (text: string, stop: Completion["stop"] = "end"): Completion => ({ text, calls: [], stop });
const userTexts = (request: CompletionRequest | undefined) => (request?.messages ?? []).flatMap((each) => (each.role === "user" ? [each.text] : []));

describe("a turn that stops too early", () => {
  it("is nudged once when it announces work after reading only, then builds", async () => {
    const part = fakeEngine();
    const { tools, called } = fakeTools(part);
    const completer = scripted([calls("describe_part"), calls("api_reference"), says("Je vais d'abord consulter l'API puis construire..."), calls("add_feature"), says("Extrusion ajoutée.")]);
    const chat = createChat({ completer, tools, engine: part.engine, doc: () => 1 });
    const turn = await chat.send("fais un bloc");
    expect([turn.status, turn.nudges]).toEqual(["answered", 1]);
    expect(called).toHaveLength(3);
    expect(turn.created).toHaveLength(1);
    expect(userTexts(completer.requests[3])).toEqual(["fais un bloc", NUDGE]);
    expect(turn.text).toBe("fais un bloc");
    expect(turn.reply).toBe("Je vais d'abord consulter l'API puis construire...\n\nExtrusion ajoutée.");
    expect(chat.turns).toHaveLength(1);
  });

  it("ends on a question answered, with or without reading the part", async () => {
    const part = fakeEngine();
    const direct = scripted([says("The volume is 1000 mm3.")]);
    const first = await createChat({ completer: direct, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("what is the volume?");
    expect([first.status, first.nudges, direct.requests.length]).toEqual(["answered", 0, 1]);

    const read = scripted([calls("describe_part"), says("Le volume est de 1000 mm3.")]);
    const second = await createChat({ completer: read, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("quel est le volume ?");
    expect([second.status, second.nudges, read.requests.length]).toEqual(["answered", 0, 2]);

    const asks = scripted([calls("api_reference"), says("Quelle épaisseur voulez-vous ?")]);
    const third = await createChat({ completer: asks, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("ajoute une coque");
    expect([third.status, third.nudges]).toEqual(["answered", 0]);
  });

  it("is nudged at most twice, and never once the turn changed the part", async () => {
    const part = fakeEngine();
    const stubborn = scripted([calls("api_reference"), says("Let me build it."), says("I will now build it."), says("I'll build it next.")]);
    const turn = await createChat({ completer: stubborn, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("build");
    expect([turn.status, turn.nudges, stubborn.requests.length]).toEqual(["answered", 2, 4]);

    const built = scripted([calls("add_feature"), says("Je vais maintenant ajouter un congé.")]);
    const after = await createChat({ completer: built, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("build");
    expect([after.status, after.nudges, built.requests.length]).toEqual(["answered", 0, 2]);
  });

  it("goes on after a cut at the token limit, keeping the text cut", async () => {
    const part = fakeEngine();
    const completer = scripted([calls("add_feature"), says("The part now has", "length"), says("two features.")]);
    const turn = await createChat({ completer, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("add one");
    expect([turn.status, turn.nudges, turn.reply]).toEqual(["answered", 1, "The part now has\n\ntwo features."]);
    expect(completer.requests[2]?.messages.slice(-2)).toEqual([
      { role: "assistant", text: "The part now has", calls: [] },
      { role: "user", text: NUDGE_CUT },
    ]);
  });

  it("asks for a small first step after a cut that wrote nothing, and names the cut when the nudges are spent", async () => {
    const part = fakeEngine();
    const completer = scripted([calls("api_reference"), says("", "length"), says("", "length"), says("", "length")]);
    const turn = await createChat({ completer, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 }).send("build a crank");
    expect([turn.status, turn.nudges, turn.reply]).toEqual(["cut", 2, ""]);
    expect(completer.requests[2]?.messages.at(-1)).toEqual({ role: "user", text: NUDGE_CUT_SILENT });
  });

  it("sends a turn that changed its part back to set requirements, then to fix the one that fails, and ends once they pass", async () => {
    const part = fakeEngine();
    const verdicts = [{ set: false, failing: null }, { set: true, failing: "requirements: 1/2 pass; dof: 2" }, { set: true, failing: null }];
    const { tools } = fakeTools(part);
    const judged = { ...tools, verdict: async () => verdicts.shift() ?? { set: true, failing: null } };
    const completer = scripted([calls("add_feature"), says("Done."), calls("add_feature"), says("Done."), calls("add_feature"), says("Done.")]);
    const turn = await createChat({ completer, tools: judged, engine: part.engine, doc: () => 1 }).send("build");
    expect([turn.status, turn.repairs, turn.failing]).toEqual(["answered", 2, null]);
    expect(completer.requests[2]?.messages.at(-1)).toEqual({ role: "user", text: NUDGE_REQUIREMENTS });
    expect(completer.requests[4]?.messages.at(-1)).toEqual({ role: "user", text: repairText("requirements: 1/2 pass; dof: 2") });
  });

  it("ends a turn whose requirements still fail after its repairs, saying so", async () => {
    const part = fakeEngine();
    const { tools } = fakeTools(part);
    const judged = { ...tools, verdict: async () => ({ set: true, failing: "requirements: 0/1 pass; solids: 0" }) };
    const completer = scripted(Array.from({ length: MAX_REPAIRS + 1 }, () => says("Done.")));
    const turn = await createChat({ completer, tools: judged, engine: part.engine, doc: () => 1 }).send("build");
    expect([turn.status, turn.repairs, turn.failing]).toEqual(["answered", MAX_REPAIRS, "requirements: 0/1 pass; solids: 0"]);
  });

  it("does not ask a turn that changed nothing for requirements", async () => {
    const part = fakeEngine();
    const { tools } = fakeTools(part);
    const judged = { ...tools, verdict: async () => ({ set: false, failing: null }) };
    const turn = await createChat({ completer: scripted([says("The part is a block.")]), tools: judged, engine: part.engine, doc: () => 1 }).send("what is it?");
    expect([turn.status, turn.repairs]).toEqual(["answered", 0]);
  });

  it("is not nudged after Stop", async () => {
    const part = fakeEngine();
    let answer: (completion: Completion) => void = () => {};
    const completer: Completer = { complete: () => new Promise<Completion>((resolve) => (answer = resolve)) };
    const chat = createChat({ completer, tools: fakeTools(part).tools, engine: part.engine, doc: () => 1 });
    const turn = chat.send("build");
    await new Promise((resolve) => setTimeout(resolve, 0));
    chat.stop();
    answer(says("Je vais construire la pièce..."));
    expect([(await turn).status, (await turn).nudges]).toEqual(["stopped", 0]);
  });

  it("tells an announcement from an answer", () => {
    expect(announces("Je vais d'abord consulter l'API puis construire...")).toBe(true);
    expect(announces("J'ai lu la référence. Je vais créer l'esquisse.")).toBe(true);
    expect(announces("Next, the sketch:")).toBe(true);
    expect(announces("Le volume est de 1000 mm3.")).toBe(false);
    expect(announces("Voulez-vous que je vais plus loin ?")).toBe(false);
    expect(announces("")).toBe(false);
  });
});

describe("a conversation across endpoints", () => {
  it("sends the whole transcript to the profile switched to, in its own format, and records who answered each turn", async () => {
    const settings: LlmSettings = {
      profiles: [
        { id: "local", name: "", format: "openai", address: "http://127.0.0.1:11434", model: "qwen3", keySet: false },
        { id: "cloud", name: "Cloud", format: "anthropic", address: "https://api.example.com", model: "claude-x", keySet: true },
      ],
      active: "local",
      model: "qwen3",
      maxToolCalls: 20,
    };
    const bodies: Record<string, unknown>[] = [];
    const openai = [
      { choices: [{ finish_reason: "tool_calls", message: { content: "", tool_calls: [{ id: "call:1", type: "function", function: { name: "add_feature", arguments: "{}" } }] } }] },
      { choices: [{ finish_reason: "stop", message: { content: "Added." } }] },
    ];
    const shell: LlmShell = {
      settings: async () => structuredClone(settings),
      setSettings: async () => structuredClone(settings),
      setProfile: async () => structuredClone(settings),
      deleteProfile: async () => structuredClone(settings),
      test: async () => ({ ok: true, latency: 1 }),
      listModels: async () => ({ ok: true, models: [] }),
      complete: async (_id, body) => {
        bodies.push(body);
        return { ok: true, body: settings.active === "local" ? openai.shift() : { content: [{ type: "text", text: "Seen." }], stop_reason: "end_turn" } };
      },
      cancel: async () => {},
    };
    const part = fakeEngine();
    const chat = createChat({ completer: shellCompleter(shell), tools: fakeTools(part).tools, engine: part.engine, doc: () => 1, system: "S" });
    const first = await chat.send("add one");
    expect(first.by).toEqual({ profile: "127.0.0.1", model: "qwen3" });
    Object.assign(settings, { active: "cloud", model: "claude-x" });
    const second = await chat.send("what did you do?");
    expect(second.by).toEqual({ profile: "Cloud", model: "claude-x" });
    expect(first.by).toEqual({ profile: "127.0.0.1", model: "qwen3" });

    expect((bodies[0]?.messages as { role: string }[])[0]).toEqual({ role: "system", content: "S" });
    const last = bodies[2] as { system: unknown; messages: { role: string; content: unknown }[] };
    expect(last.system).toBe("S");
    expect(last.messages.map((each) => each.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(last.messages[1]?.content).toEqual([{ type: "tool_use", id: "call_1", name: "add_feature", input: {} }]);
    expect(last.messages[2]?.content).toEqual([expect.objectContaining({ type: "tool_result", tool_use_id: "call_1" })]);
    expect(last.messages[3]?.content).toEqual([{ type: "text", text: "Added." }]);
  });
});

describe("a turn over several documents", () => {
  /** Documents 1 and 2, each a stack of feature counts; the tool `touch` adds a step to the document it names and tells the ledger. */
  function twoDocuments() {
    const history = new Map<number, number[]>([
      [1, [1]],
      [2, [1]],
    ]);
    const of = (doc: number) => history.get(doc) as number[];
    const add = (doc: number) => void history.set(doc, [...of(doc), (of(doc).at(-1) as number) + 1]);
    const engine = {
      documentState: async (doc: number) => ({ features: Array.from({ length: of(doc).at(-1) as number }, (_, index) => ({ id: index + 1, type: "block", name: "" })), canUndo: of(doc).length > 1 }) as unknown as DocumentState,
      steps: async (doc: number) => of(doc).length - 1,
      joinSteps: async (doc: number, since: number) => void history.set(doc, [...of(doc).slice(0, since + 1), of(doc).at(-1) as number]),
      undo: async (doc: number) => void history.set(doc, of(doc).slice(0, -1)),
    } as unknown as ChatContext["engine"];
    let ledger: Map<number, number> | null = null;
    const tools: LlmToolSet = {
      definitions: [{ name: "touch", description: "d", inputSchema: { type: "object", properties: {} } }],
      async call(_name, args) {
        const doc = (args as { doc?: number }).doc ?? 1;
        if (ledger && !ledger.has(doc)) ledger.set(doc, of(doc).length - 1);
        add(doc);
        return ok("change");
      },
      track: (given) => void (ledger = given),
    };
    return { engine, tools, add, of };
  }
  const touch = (...docs: number[]): Completion => ({ text: "", calls: docs.map((doc, index) => ({ id: `t${index}`, name: "touch", arguments: { doc } })), stop: "tools" });

  it("joins what it made in each document it reached into one step, and Undo Turn takes back every one", async () => {
    const { engine, tools, of } = twoDocuments();
    const chat = createChat({ completer: scripted([touch(1, 2, 2), touch(1)]), tools, engine, doc: () => 1 });
    const turn = await chat.send("edit the part and the assembly");
    expect(turn.steps).toEqual([
      { doc: 1, before: 0, after: 1 },
      { doc: 2, before: 0, after: 1 },
    ]);
    expect([of(1), of(2)]).toEqual([
      [1, 3],
      [1, 3],
    ]);
    expect(await chat.canUndoTurn(turn)).toBe(true);
    expect(await chat.undoTurn(turn)).toBe(true);
    expect([of(1), of(2)]).toEqual([[1], [1]]);
  });

  it("is not undone when a step came after it in any of them", async () => {
    const { engine, tools, add } = twoDocuments();
    const chat = createChat({ completer: scripted([touch(2)]), tools, engine, doc: () => 1 });
    const turn = await chat.send("edit the assembly only");
    expect(turn.steps).toEqual([
      { doc: 1, before: 0, after: 0 },
      { doc: 2, before: 0, after: 1 },
    ]);
    add(2);
    expect(await chat.canUndoTurn(turn)).toBe(false);
  });
});
