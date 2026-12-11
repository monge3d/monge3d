// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The conversation of the panel, whatever the endpoint: each user turn asks for a completion,
// runs the tool calls it answers one at a time, sends their results back, and so on until the
// model answers with text, the turn has spent its tool calls, or it is stopped. A text cut at the
// token limit, or one that announces work on a part the turn has not changed, gets a nudge instead.
import { joinSince, stepsOf } from "../macro/api";
import { type AnsweredBy, type Completer, Stopped } from "./completer";
import { tradeNote } from "./lexicon";
import { SYSTEM_PROMPT } from "./prompt";
import type { LedgerEngine, LlmEngine } from "./tools";
import { trimmed } from "./trim";
import type { LlmContent, LlmToolResult, LlmToolSet } from "./types";
import type { ChatMessage } from "./wire";

export const DEFAULT_SYSTEM = SYSTEM_PROMPT;
export const DEFAULT_MAX_TOOL_CALLS = 20;
// A reasoning model thinks out of the same budget: at 4096 its answer could be cut before its first tool call.
export const MAX_TOKENS = 16384;
export const MAX_NUDGES = 2;
/** Turns sent back to work on the part by its own requirements, apart from the nudges. */
export const MAX_REPAIRS = 3;
export const NUDGE_REQUIREMENTS = "You changed the part without requirements: set_requirements with the request's checks (sizes, holes, solved constraints, dof...), then fix whatever fails.";
export const repairText = (failing: string) => `Your requirements fail on the part now:\n${failing}\nFix the part and run again; if a requirement misread the request, set it right with set_requirements. Do not end the turn on a failing requirement.`;
export const NUDGE = "Continue: call the tools now, do not announce.";
export const NUDGE_CUT = "Your answer was cut at the token limit: continue where it stopped.";
// A reasoning model cut before writing anything lost its whole plan with its thinking: asking it to continue restarts the same plan.
export const NUDGE_CUT_SILENT = "Your thinking ran past the token limit before any call. Do not plan the whole design: make its first small piece now, one part per run_journal, then go on from what the part shows.";

export interface ChatContext {
  completer: Completer;
  tools: LlmToolSet;
  engine: LedgerEngine & Pick<LlmEngine, "documentState">;
  /** The part a turn acts on, taken when it starts. */
  doc(): number | null;
  /** Read at the start of each turn. */
  maxToolCalls?(): number;
  system?: string;
  maxTokens?: number;
  /** After an Undo Turn, or a turn whose steps were joined. */
  changed?(doc: number, undone?: boolean): Promise<void>;
  /** At each change of a turn: a call started or answered, a completion received, the end. */
  onChange?(turn: ChatTurn): void;
}

export interface ChatToolCall {
  id: string;
  name: string;
  arguments: unknown;
  /** Null while it runs. */
  result: LlmToolResult | null;
  /** The text of a result that is an error. */
  error: string | null;
}

export type ChatTurnStatus = "running" | "answered" | "capped" | "cut" | "stopped" | "failed";

export interface TurnSteps {
  doc: number;
  before: number;
  after: number;
}

export interface ChatTurn {
  readonly id: number;
  /** What the user wrote, without the selection attached to it. */
  readonly text: string;
  readonly selection: readonly string[];
  readonly calls: ChatToolCall[];
  /** The texts of the model's completions in this turn, the last one being its answer. */
  reply: string;
  status: ChatTurnStatus;
  error: string | null;
  /** The features that exist after the turn and did not before, for an Edit button. */
  created: { id: number; type: string; name: string }[];
  readonly doc: number | null;
  /** For each document the turn reached, `doc` first: its steps of Undo before and after; all the turn made in it is one of them. */
  steps: TurnSteps[] | null;
  undone: boolean;
  /** The profile and model of the turn's last completion; null before one, or for a completer that does not say. */
  by: AnsweredBy | null;
  /** Messages the loop sent in the user's role to keep the turn going; the transcript does not show them. */
  nudges: number;
  /** Times the requirements sent the turn back to work; the last verdict when they still fail at its end. */
  repairs: number;
  failing: string | null;
}

export interface Chat {
  readonly turns: readonly ChatTurn[];
  readonly running: boolean;
  /** Rejects only when a turn is already running; every other failure is the turn's status. */
  send(text: string, options?: { selection?: readonly string[] }): Promise<ChatTurn>;
  /** The running turn stops after its current tool call, or at once while it waits for the endpoint. */
  stop(): void;
  canUndoTurn(turn: ChatTurn): Promise<boolean>;
  /** Undoes the one step of the last turn when nothing came after it; false otherwise. */
  undoTurn(turn: ChatTurn): Promise<boolean>;
  /** Forgets the conversation; refused while a turn runs. */
  clear(): void;
}

const textOf = (result: LlmToolResult) =>
  result.content
    .filter((each): each is Extract<LlmContent, { type: "text" }> => each.type === "text")
    .map((each) => each.text)
    .join("\n");
const failure = (message: string): LlmToolResult => ({ content: [{ type: "text", text: message }], isError: true });
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const ANNOUNCING = /\b(je vais|nous allons|allons|commençons|commencer par|let me|let's|i will|i'll|i am going to|i'm going to)\b/i;

/** A text that says what comes next instead of doing it; one that ends asking the user something is an answer. */
export function announces(text: string): boolean {
  const written = text.trim();
  if (written === "" || written.endsWith("?")) return false;
  if (/(:|\.\.\.|…)$/.test(written)) return true;
  return ANNOUNCING.test(written.split(/(?<=[.!])\s+/).at(-1) ?? "");
}

export function createChat(context: ChatContext): Chat {
  let messages: ChatMessage[] = [];
  let turns: ChatTurn[] = [];
  let controller: AbortController | null = null;
  let undoneNote = false;
  let count = 0;

  const notify = (turn: ChatTurn) => context.onChange?.(turn);

  const withSelection = async (text: string, selection: readonly string[]) => {
    const note = undoneNote ? "The user undid your previous turn.\n\n" : "";
    undoneNote = false;
    const terms = tradeNote(text);
    const asked = terms ? `${note}${text}\n\n${terms}` : `${note}${text}`;
    if (selection.length === 0) return asked;
    const described = await context.tools.call("describe_entities", { names: [...selection] });
    return `${asked}\n\nSelected:\n${described.isError ? selection.join("\n") : textOf(described)}`;
  };

  const featuresOf = async (doc: number | null) => (doc === null ? [] : (await context.engine.documentState(doc)).features);

  /**
   * Why a completion without tool calls does not end the turn, or null. Only a turn that changed
   * nothing in its part is nudged, and only when it shows it meant to: an announcement, an empty
   * text, or a feature's reference read. A question answered after reading the part ends, as
   * does a text that asks the user something.
   */
  const changedAny = async (ledger: ReadonlyMap<number, number>) => {
    for (const [doc, mark] of ledger) if ((await stepsOf(context.engine, doc)) !== mark) return true;
    return false;
  };

  const nudgeFor = async (turn: ChatTurn, completion: { text: string; stop: string }, ledger: ReadonlyMap<number, number> | null) => {
    if (turn.nudges >= MAX_NUDGES) return null;
    if (completion.stop === "length") return completion.text.trim() === "" ? NUDGE_CUT_SILENT : NUDGE_CUT;
    if (ledger === null || (await changedAny(ledger))) return null;
    const written = completion.text.trim();
    if (written.endsWith("?")) return null;
    const meant = written === "" || announces(written) || turn.calls.some((each) => each.name === "api_reference");
    return meant ? NUDGE : null;
  };

  /**
   * Why the requirements send a turn ending without calls back to work, or null. A turn that changed
   * its part must have set them; once set, it does not end while one fails, within `MAX_REPAIRS`.
   */
  const repairFor = async (turn: ChatTurn, ledger: ReadonlyMap<number, number> | null) => {
    if (!context.tools.verdict) return null;
    const { set, failing } = await context.tools.verdict();
    turn.failing = failing;
    if (turn.repairs >= MAX_REPAIRS) return null;
    if (failing !== null) return repairText(failing);
    if (!set && ledger !== null && (await changedAny(ledger))) return NUDGE_REQUIREMENTS;
    return null;
  };

  const converse = async (turn: ChatTurn, signal: AbortSignal, part: ReadonlyMap<number, number> | null) => {
    const cap = Math.max(1, context.maxToolCalls?.() ?? DEFAULT_MAX_TOOL_CALLS);
    let spent = 0;
    for (;;) {
      if (signal.aborted) return void (turn.status = "stopped");
      let completion;
      try {
        completion = await context.completer.complete({ system: context.system ?? DEFAULT_SYSTEM, messages: trimmed(messages), tools: context.tools.definitions, maxTokens: context.maxTokens ?? MAX_TOKENS }, signal);
      } catch (error) {
        if (signal.aborted || error instanceof Stopped) turn.status = "stopped";
        else [turn.status, turn.error] = ["failed", messageOf(error)];
        return;
      }
      if (completion.by) turn.by = completion.by;
      // The Messages format refuses an assistant message with neither text nor calls.
      if (completion.text || completion.calls.length > 0) messages.push({ role: "assistant", text: completion.text, calls: completion.calls });
      if (completion.text) turn.reply = turn.reply ? `${turn.reply}\n\n${completion.text}` : completion.text;
      notify(turn);
      if (completion.calls.length === 0) {
        const repair = completion.stop === "length" ? null : await repairFor(turn, part);
        if (signal.aborted) return void (turn.status = "stopped");
        if (repair !== null) {
          turn.repairs += 1;
          messages.push({ role: "user", text: repair });
          notify(turn);
          continue;
        }
        const nudge = await nudgeFor(turn, completion, part);
        if (signal.aborted) return void (turn.status = "stopped");
        if (nudge === null) return void (turn.status = completion.stop === "length" ? "cut" : "answered");
        turn.nudges += 1;
        messages.push({ role: "user", text: nudge });
        notify(turn);
        continue;
      }
      const results: { id: string; name: string; result: LlmToolResult }[] = [];
      let capped = false;
      for (const call of completion.calls) {
        const record: ChatToolCall = { id: call.id, name: call.name, arguments: call.arguments, result: null, error: null };
        turn.calls.push(record);
        notify(turn);
        // Every call answered gets a result, those not run included: both formats refuse a call left without one.
        let result: LlmToolResult;
        if (signal.aborted) result = failure("stopped");
        else if (spent >= cap) [result, capped] = [failure(`the ${cap} tool calls of the turn are spent`), true];
        else {
          spent += 1;
          result = typeof call.arguments === "string" ? failure("the arguments are not a JSON object") : await context.tools.call(call.name, call.arguments);
        }
        record.result = result;
        record.error = result.isError ? textOf(result) : null;
        results.push({ id: call.id, name: call.name, result });
        notify(turn);
      }
      messages.push({ role: "tool", results });
      if (signal.aborted) return void (turn.status = "stopped");
      if (capped) return void (turn.status = "capped");
    }
  };

  const chat: Chat = {
    get turns() {
      return turns;
    },
    get running() {
      return controller !== null;
    },
    async send(text, options = {}) {
      if (controller) throw new Error("a turn is running");
      const running = new AbortController();
      controller = running;
      const doc = context.doc();
      const selection = [...(options.selection ?? [])];
      const turn: ChatTurn = { id: ++count, text, selection, calls: [], reply: "", status: "running", error: null, created: [], doc, steps: null, undone: false, by: null, nudges: 0, repairs: 0, failing: null };
      turns = [...turns, turn];
      notify(turn);
      try {
        const before = await featuresOf(doc);
        const user: ChatMessage = { role: "user", text: await withSelection(text, selection) };
        messages.push(user);
        if (doc === null) await converse(turn, running.signal, null);
        else {
          // Every document a tool reaches joins the ledger with its mark; what the turn made in each is joined into one step.
          const ledger = new Map([[doc, await stepsOf(context.engine, doc)]]);
          context.tools.track?.(ledger);
          try {
            await converse(turn, running.signal, ledger);
          } finally {
            context.tools.track?.(null);
            await joinSince(context.engine, ledger);
          }
          const steps: TurnSteps[] = [];
          for (const [each, before] of ledger) steps.push({ doc: each, before, after: await stepsOf(context.engine, each) });
          turn.steps = steps;
          if (steps.some((each) => each.after !== each.before)) await context.changed?.(doc);
        }
        const known = new Set(before.map((each) => each.id));
        turn.created = (await featuresOf(doc)).filter((each) => !known.has(each.id)).map((each) => ({ id: each.id, type: each.type, name: each.name ?? "" }));
      } catch (error) {
        [turn.status, turn.error] = ["failed", messageOf(error)];
      } finally {
        controller = null;
      }
      notify(turn);
      return turn;
    },
    stop() {
      controller?.abort();
    },
    async canUndoTurn(turn) {
      const { doc, steps } = turn;
      if (controller || turn.undone || turns.at(-1) !== turn || doc === null || steps === null) return false;
      // A step taken back by the undo tool is not given back by Undo Turn: such a turn is not undone at all.
      if (!steps.some((each) => each.after > each.before) || steps.some((each) => each.after < each.before)) return false;
      const shown = context.doc();
      if (shown === null || !steps.some((each) => each.doc === shown)) return false;
      try {
        for (const each of steps) if ((await stepsOf(context.engine, each.doc)) !== each.after) return false;
      } catch {
        return false;
      }
      return true;
    },
    async undoTurn(turn) {
      if (!(await chat.canUndoTurn(turn))) return false;
      const doc = turn.doc as number;
      for (const each of turn.steps ?? []) if (each.after > each.before) await context.engine.undo(each.doc);
      turn.undone = true;
      undoneNote = true;
      await context.changed?.(doc, true);
      notify(turn);
      return true;
    },
    clear() {
      if (controller) return;
      messages = [];
      turns = [];
      undoneNote = false;
    },
  };
  return chat;
}

