// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import { desktop } from "../desktop";
import { asOneStep, dispatch, JOURNAL_METHODS, type JournalHost, journalSession } from "../macro/api";
import { defaultValues, journalText, readDialog } from "../macro/dialog";
import { PythonSession, runPython } from "../macro/python";
import { EXTENSIONS, type JournalLanguage, languageOf, recorder } from "../macro/recorder";
import { canHold, type RunOptions, runScript, statusOf, type RunOutcome, type ScriptRun } from "../macro/sandbox";
import { setWorkPartFromJournal } from "./assembly";
import { download, engine, refresh, savePart, showDocument } from "./controller";
import { windowFiles } from "./journalFiles";
import { closePart } from "./partWindows";
import { store } from "./store";

interface JournalState {
  open: boolean;
  recording: boolean;
  running: boolean;
  source: string;
  name: string;
  language: JournalLanguage;
  output: string[];
  /** The `.js` and `.py` files of the work folder, while Open lists them. */
  files: string[] | null;
  /** A run stepped statement by statement. */
  debugging: boolean;
  paused: { line: number; locals: [string, string][]; depth: number } | null;
  breakpoints: number[];
  /** The statements typed in the console, oldest first. */
  history: string[];
}

let state: JournalState = { open: false, recording: false, running: false, source: "", name: "journal", language: "javascript", output: [], files: null, debugging: false, paused: null, breakpoints: [], history: [] };
const listeners = new Set<() => void>();
const set = (change: Partial<JournalState>) => {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
export const useJournal = (): JournalState => useSyncExternalStore(subscribe, () => state);
recorder.subscribe(() => set({ recording: recorder.recording }));

const OUTPUT_LINES = 500;
const HISTORY = 100;
let current: ScriptRun | null = null;

export const openEditor = () => set({ open: true });
export const closeEditor = () => {
  python.close();
  set({ open: false, files: null });
};
export const editSource = (source: string) => set({ source });
export const editName = (name: string) => set({ name });

/** Another language: the console starts again. */
export function setLanguage(language: JournalLanguage): void {
  if (language === state.language || state.running) return;
  python.close();
  consoleLocals = {};
  set({ language });
}

export function toggleRecord(): void {
  if (!recorder.recording) {
    recorder.start();
    store.set({ status: "Recording journal" });
    return;
  }
  const source = recorder.stop(state.language);
  set({ open: true, source, name: "journal", output: [] });
  store.set({ status: "Journal recorded" });
}

export { statusOf };

const print = (text: string) => set({ output: [...state.output, text].slice(-OUTPUT_LINES) });

/** The window: parts a journal makes open in tabs, files it exports are downloaded as File > Export does. */
export function windowHost(): JournalHost {
  return {
    get name() {
      return store.get().fileName;
    },
    save: async (doc) => {
      if (store.get().doc !== doc) throw new Error("the part is no longer displayed");
      await savePart();
    },
    // The engine's name of the part is what an assembly calls its components by.
    createPart: async (name, units) => {
      const { doc } = await engine.createPart(name, units);
      await showDocument(doc, name);
      return doc;
    },
    show: async (doc, name) => {
      if (store.get().doc !== doc) return showDocument(doc, name);
      if (store.get().fileName !== name) store.set({ fileName: name });
    },
    documents: async () => store.get().openParts.map(({ doc, name }) => ({ doc, name })),
    download: (name, content, type) => download(name, content, type),
    setWorkPart: setWorkPartFromJournal,
    files: windowFiles(),
    discard: (doc) => closePart(doc),
  };
}

/**
 * A journal's text run on the part `doc` through the API, unrecorded, everything it changes one step
 * of Undo: the editor's runs, its console and the macro buttons go through here.
 */
export async function runOnPart(doc: number, text: string, print: (text: string) => void, options: RunOptions = {}, language: JournalLanguage = "javascript", session?: PythonSession): Promise<RunOutcome> {
  const { api, marks, discardMade } = journalSession(engine, doc, windowHost());
  const call = (method: unknown, args: unknown) => dispatch(api, method, args);
  const outcome = await asOneStep(
    engine,
    doc,
    () =>
    recorder.silently(async () => {
      current = language === "python" ? runPython(text, JOURNAL_METHODS, call, print, { limits: options.limits, ...(options.step ? { step: options.step, hold: options.hold === true } : {}), ...(session ? { session } : {}) }) : runScript(text, JOURNAL_METHODS, call, print, options);
      return current.done;
    }),
    marks,
  );
  if (outcome.kind !== "done") await discardMade();
  await refresh();
  return outcome;
}

async function execute(source: string, options: RunOptions, session?: PythonSession): Promise<RunOutcome> {
  const { doc } = store.get();
  let outcome: RunOutcome = { kind: "failed", message: "the engine is not available", line: null };
  if (doc === null) return outcome;
  set({ running: true });
  store.set({ status: "Running journal" });
  try {
    outcome = await runOnPart(doc, source, print, options, state.language, session);
  } catch (error) {
    outcome = { kind: "failed", message: error instanceof Error ? error.message : String(error), line: null };
  } finally {
    current = null;
    gate = null;
    const status = statusOf(outcome);
    if (outcome.kind !== "done") print(status);
    set({ running: false, debugging: false, paused: null });
    store.set({ status });
  }
  return outcome;
}

/** Over and Out stop at a step no deeper, or shallower, in the calls of the journal than the one paused at. */
type StepMode = { kind: "step" } | { kind: "over"; depth: number } | { kind: "out"; depth: number } | { kind: "continue" } | { kind: "line"; line: number };
let mode: StepMode = { kind: "continue" };
let gate: (() => void) | null = null;

const stopsAt = (line: number, depth: number): boolean => {
  if (state.breakpoints.includes(line)) return true;
  if (mode.kind === "step") return true;
  if (mode.kind === "over") return depth <= mode.depth;
  if (mode.kind === "out") return depth < mode.depth;
  return mode.kind === "line" && mode.line === line;
};

const atStep = (line: number, locals: [string, string][], depth: number) => {
  if (!stopsAt(line, depth)) return Promise.resolve();
  set({ paused: { line, locals, depth } });
  store.set({ status: `Journal paused at line ${line}` });
  return new Promise<void>((resolve) => {
    gate = () => {
      gate = null;
      set({ paused: null });
      store.set({ status: "Running journal" });
      resolve();
    };
  });
};

/** Run: the journal acts on the part displayed. With breakpoints it is stepped, and stops at them. */
export async function runJournal(): Promise<void> {
  if (state.breakpoints.length > 0) return debugJournal({ kind: "continue" });
  if (state.running || store.get().doc === null) return;
  set({ output: [] });
  await execute(withDefaults(state.source, state.language), {});
}

async function debugJournal(given: StepMode): Promise<void> {
  mode = given;
  if (gate) return gate();
  if (state.running || store.get().doc === null) return;
  set({ output: [], debugging: true });
  await execute(withDefaults(state.source, state.language), { step: atStep, hold: canHold() });
}

/** Step Into: from the start, or on from the statement paused at, to the next statement, inside a function called too. */
export const stepJournal = () => void debugJournal({ kind: "step" });
export const stepOverJournal = () => void debugJournal(state.paused ? { kind: "over", depth: state.paused.depth } : { kind: "step" });
export const stepOutJournal = () => void debugJournal(state.paused ? { kind: "out", depth: state.paused.depth } : { kind: "continue" });
export const continueJournal = () => void debugJournal({ kind: "continue" });
export const runToLine = (line: number) => void debugJournal({ kind: "line", line });

export function toggleBreakpoint(line: number): void {
  set({ breakpoints: state.breakpoints.includes(line) ? state.breakpoints.filter((each) => each !== line) : [...state.breakpoints, line].sort((a, b) => a - b) });
}

/** A journal that declares a dialog runs from the editor with its defaults. */
function withDefaults(source: string, language: JournalLanguage): string {
  const read = readDialog(source, language);
  const prepared = "dialog" in read && read.dialog ? journalText(source, defaultValues(read.dialog), language) : null;
  return prepared && "text" in prepared ? prepared.text : source;
}

export function stopJournal(): void {
  current?.stop();
}

/** The values the console's statements declared, kept from one statement to the next. */
let consoleLocals: Record<string, unknown> = {};
/** The Python console keeps its worker, and so its names, from one statement to the next. */
const python = new PythonSession();

/** A statement of the console runs as a journal of its own, one step of Undo, and prints its value. */
export async function runConsole(statement: string): Promise<void> {
  if (state.running || store.get().doc === null || statement.trim() === "") return;
  set({ history: [...state.history.filter((each) => each !== statement), statement].slice(-HISTORY) });
  print(`> ${statement}`);
  const outcome = state.language === "python" ? await execute(statement, {}, python) : await execute(statement, { locals: consoleLocals });
  if (outcome.kind !== "done") return;
  if (outcome.kept) consoleLocals = outcome.kept;
  if (outcome.value !== undefined) print(outcome.value);
}

const bare = (file: string) => file.replace(/\.(js|py)$/i, "");
const fileName = (name: string, language: JournalLanguage) => `${bare(name.trim()) || "journal"}${EXTENSIONS[language]}`;

export async function saveJournal(): Promise<void> {
  const file = fileName(state.name, state.language);
  if (!desktop?.writeJournal) {
    download(file, state.source, state.language === "python" ? "text/x-python" : "text/javascript");
    return;
  }
  const write = desktop.writeJournal;
  const source = state.source;
  const save = async () => {
    try {
      await write(file, source);
      store.set({ status: `${file} saved` });
    } catch (error) {
      store.set({ status: `Not saved: ${error instanceof Error ? error.message : String(error)}` });
    }
  };
  const existing = await desktop.listJournals?.().catch(() => []);
  if (!existing?.some((name) => name.toLowerCase() === file.toLowerCase())) return save();
  store.set({ confirm: { title: "Save Journal", message: `${file} already exists.`, lines: [], accept: "Replace", action: () => void save() } });
}

/** On the desktop, the journals of the work folder to choose from; in a browser, a file chosen in the page. */
export async function listJournals(): Promise<boolean> {
  if (!desktop?.listJournals) return false;
  try {
    set({ files: await desktop.listJournals() });
  } catch (error) {
    store.set({ status: error instanceof Error ? error.message : String(error) });
  }
  return true;
}

export async function openJournal(file: string): Promise<void> {
  set({ files: null });
  const source = await desktop?.readJournal?.(file).catch(() => null);
  if (typeof source !== "string") return void store.set({ status: `${file} cannot be read` });
  openText(source, file);
}

function openText(source: string, file: string): void {
  setLanguage(languageOf(file));
  set({ source, name: bare(file), output: [] });
}

export async function openJournalFile(file: File): Promise<void> {
  openText(await file.text(), file.name);
}
