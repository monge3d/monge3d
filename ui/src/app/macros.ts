// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

import { desktop } from "../desktop";
import { MAX_SOURCE, moved, newButton, readButtons, writeButtons, type MacroButton } from "../macro/buttons";
import { defaultValue, journalText, readDialog, selectionRefs, valueOfText, type MacroDialog, type MacroValues } from "../macro/dialog";
import { languageOf } from "../macro/recorder";
import type { RunOutcome } from "../macro/sandbox";
import { engine } from "./controller";
import { runOnPart, statusOf } from "./journal";
import { store, type MenuItem } from "./store";

/** A macro's dialog open: the journal's text as it was read at the click, and each field's text. */
export interface OpenMacroDialog {
  button: MacroButton;
  dialog: MacroDialog;
  source: string;
  entries: Record<string, string>;
}

interface MacroState {
  buttons: MacroButton[];
  customize: boolean;
  selected: string | null;
  /** The journals of the work folder, while Add lists them. */
  journals: string[] | null;
  dialog: OpenMacroDialog | null;
  running: boolean;
}

let state: MacroState = { buttons: [], customize: false, selected: null, journals: null, dialog: null, running: false };
const listeners = new Set<() => void>();
const set = (change: Partial<MacroState>) => {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
export const useMacros = (): MacroState => useSyncExternalStore(subscribe, () => state);
export const macroState = (): MacroState => state;

const STORAGE_KEY = "monge3d.macroButtons";
const OUTPUT_LINES = 500;

/** Reads the saved buttons, nothing else: no journal is read or run until a button is clicked. */
export async function loadMacros(): Promise<void> {
  let saved: string | null;
  try {
    saved = desktop?.readMacroButtons ? await desktop.readMacroButtons() : localStorage.getItem(STORAGE_KEY);
  } catch {
    saved = null;
  }
  set({ buttons: readButtons(saved) });
}

async function keep(buttons: MacroButton[]): Promise<void> {
  set({ buttons });
  const text = writeButtons(buttons);
  try {
    if (desktop?.writeMacroButtons) await desktop.writeMacroButtons(text);
    else localStorage.setItem(STORAGE_KEY, text);
  } catch (error) {
    store.set({ status: `Macros not saved: ${error instanceof Error ? error.message : String(error)}` });
  }
}

export const openCustomize = () => set({ customize: true, selected: state.selected ?? state.buttons[0]?.id ?? null });
export const closeCustomize = () => set({ customize: false, journals: null });
export const selectButton = (id: string) => set({ selected: id });

export function changeButton(id: string, change: Partial<Omit<MacroButton, "id" | "journal" | "source">>): void {
  void keep(state.buttons.map((each) => (each.id === id ? { ...each, ...change } : each)));
}

export function removeButton(id: string): void {
  const at = state.buttons.findIndex((each) => each.id === id);
  const buttons = state.buttons.filter((each) => each.id !== id);
  set({ selected: buttons[Math.min(at, buttons.length - 1)]?.id ?? null });
  void keep(buttons);
}

export const moveButton = (id: string, by: -1 | 1) => void keep(moved(state.buttons, id, by));

function add(journal: string, source?: string): void {
  const button = newButton(journal, state.buttons.map((each) => each.id), source);
  set({ selected: button.id, journals: null });
  void keep([...state.buttons, button]);
}

/** On the desktop, the journals of the work folder to choose from; false in a browser, which chooses a file in the page. */
export async function listJournalsToAdd(): Promise<boolean> {
  if (!desktop?.listJournals) return false;
  try {
    set({ journals: await desktop.listJournals() });
  } catch (error) {
    store.set({ status: error instanceof Error ? error.message : String(error) });
  }
  return true;
}

export const addJournal = (file: string) => add(file);

export async function addJournalFile(file: File): Promise<void> {
  const source = await file.text();
  if (source.length > MAX_SOURCE) return void store.set({ status: `${file.name} is too large for a macro` });
  add(file.name, source);
}

async function sourceOf(button: MacroButton): Promise<string | null> {
  if (button.source !== undefined) return button.source;
  return (await desktop?.readJournal?.(button.journal).catch(() => null)) ?? null;
}

const failed = (message: string, line: number | null) => store.set({ status: statusOf({ kind: "failed", message, line }) });

/** A click on a macro: its journal is read now, and its dialog opens when it declares one; otherwise it runs. */
export async function clickMacro(button: MacroButton): Promise<void> {
  if (state.running || store.get().doc === null) return;
  const source = await sourceOf(button);
  if (source === null) return void store.set({ status: `${button.journal} cannot be read` });
  const read = readDialog(source, languageOf(button.journal));
  if ("error" in read) return failed(read.error, read.line);
  if (!read.dialog) return void runMacro(button, source, {});
  const entries = Object.fromEntries(read.dialog.fields.map((field) => {
    const value = defaultValue(field);
    return [field.name, Array.isArray(value) ? value.join(",") : String(value)];
  }));
  set({ dialog: { button, dialog: read.dialog, source, entries } });
}

export const closeMacroDialog = () => set({ dialog: null });

export function setEntry(name: string, text: string): void {
  if (state.dialog) set({ dialog: { ...state.dialog, entries: { ...state.dialog.entries, [name]: text } } });
}

/** The values of the dialog's fields, the selection taken as it is now; the first field refused is named. */
async function dialogValues(open: OpenMacroDialog): Promise<MacroValues | string> {
  const values: MacroValues = {};
  const units = store.get().document?.units ?? "mm";
  for (const field of open.dialog.fields) {
    if (field.type === "selection") {
      const { doc, selection } = store.get();
      values[field.name] = doc === null ? [] : selectionRefs(selection.flatMap((each) => ("id" in each ? [{ kind: each.kind, id: each.id }] : [])), await engine.entityNames(doc));
      continue;
    }
    const value = valueOfText(field, open.entries[field.name] ?? "", units);
    if (typeof value === "object" && !Array.isArray(value)) return `${field.label}: ${value.error.replace(`${field.name} is `, "")}`;
    values[field.name] = value;
  }
  return values;
}

/** OK and Apply: the dialog's values as `params`; OK closes it. */
export async function runMacroDialog(close: boolean): Promise<boolean> {
  const open = state.dialog;
  if (!open || state.running) return false;
  const values = await dialogValues(open);
  if (typeof values === "string") {
    store.set({ status: values });
    return false;
  }
  if (close) set({ dialog: null });
  return runMacro(open.button, open.source, values);
}

/** Runs as the Journal Editor's Run does: on the part displayed, one step of Undo, in the same sandbox and limits. */
async function runMacro(button: MacroButton, source: string, values: MacroValues): Promise<boolean> {
  const { doc } = store.get();
  if (state.running || doc === null) return false;
  const language = languageOf(button.journal);
  const prepared = journalText(source, values, language);
  if ("error" in prepared) {
    failed(prepared.error, prepared.line);
    return false;
  }
  const lines: string[] = [];
  set({ running: true });
  store.set({ status: `Running ${button.name}` });
  let outcome: RunOutcome = { kind: "failed", message: "the engine is not available", line: null };
  try {
    const print = (text: string) => {
      lines.push(text);
      if (lines.length > OUTPUT_LINES) lines.shift();
    };
    outcome = await runOnPart(doc, prepared.text, print, {}, language);
  } catch (error) {
    outcome = { kind: "failed", message: error instanceof Error ? error.message : String(error), line: null };
  } finally {
    set({ running: false });
    store.set({ status: statusOf(outcome), ...(lines.length > 0 ? { information: { title: button.name, lines }, panel: "information" as const } : {}) });
  }
  return outcome.kind === "done";
}

const itemOf = (button: MacroButton): MenuItem => ({ label: button.name, icon: button.icon, disabled: state.running, action: () => void clickMacro(button) });

/** The macros of the shortcut bar of the empty space, as a row of its own. */
export function shortcutBarRow(): MenuItem[] {
  return state.buttons.filter((each) => each.shortcutBar).map(itemOf);
}

/** The macros of the menu of the empty space, under one cascade. */
export function macroMenu(): MenuItem[] {
  const items = state.buttons.filter((each) => each.menu).map(itemOf);
  return items.length === 0 ? [] : [{ label: "Macros", icon: "record", children: items }];
}
