// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useSyncExternalStore } from "react";

import { desktop } from "../desktop";
import { drawComponents, workPart } from "./assembly";
import { componentAt } from "./assemblyModel";
import { engine, refresh, refreshSavedFlags, run, showDocument, sketchInProgress, writePartFile } from "./controller";
import { uniquePartName } from "./openFile";
import { changedWorkFiles, saveWorkFilesOf, unwrittenDocs } from "./partFiles";
import { componentsShowing, memberNameProblem } from "./partFamiliesModel";
import { openElsewhere, type ModifiedFile, type OpenPartUse } from "./partFilesModel";
import { store, type AppState } from "./store";

/** The Save Parts dialog, and the same list asked at Close with Save and Close in place of Save. */
interface SavePartsState {
  open: boolean;
  /**
   * Set when a Close asked: what closes once the files checked are written, or without them. `discard`
   * is false when a part listed stays open elsewhere, whose changes a Close Without Saving would not drop.
   */
  closing: Closing | null;
  rows: ModifiedFile[];
  checked: ReadonlySet<number>;
  /** The documents the list was asked for, whose files the checked rows are written from. */
  roots: number[];
  /** Save As asked for a member of a family changed in the session, which is never saved in place. */
  member: MemberSaveAs | null;
}

interface Closing {
  title: string;
  close: () => Promise<void>;
  discard: boolean;
  /** The buttons of Exit, which name what closes. */
  exit?: boolean;
}

interface MemberSaveAs {
  doc: number;
  name: string;
  typed: string;
  error: string;
  /** The save that asked, carried on once the member is saved as another part (`true`) or left (`false`). */
  then: (savedAs: boolean) => void;
}

let state: SavePartsState = { open: false, closing: null, rows: [], checked: new Set(), roots: [], member: null };
const listeners = new Set<() => void>();
const set = (change: Partial<SavePartsState>) => {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
export const useSaveParts = (): SavePartsState => useSyncExternalStore(subscribe, () => state);
export const savePartsNow = (): SavePartsState => state;

/** Every part open in a tab, the displayed one first: the roots Save All and the list start from. */
export function openRoots(): number[] {
  const { doc, openParts } = store.get();
  return [...(doc !== null ? [doc] : []), ...openParts.map((each) => each.doc).filter((each) => each !== doc)];
}

/**
 * The files with changes under `roots`. On the desktop each part has its own file; a browser
 * downloads one file per tab that holds the part with its components, so its rows are the tabs.
 */
async function modifiedUnder(roots: readonly number[]): Promise<ModifiedFile[]> {
  if (desktop) return changedWorkFiles(roots);
  const rows: ModifiedFile[] = [];
  for (const doc of roots) {
    const part = store.get().openParts.find((each) => each.doc === doc);
    if (!part) continue;
    const document = await engine.partDocumentState(doc).catch(() => null);
    if (document?.saved === false || part.dirty) rows.push({ doc, part: document?.part.id ?? String(doc), name: part.name, file: `${part.name}.mprt`, state: "modified" });
  }
  return rows;
}

async function write(roots: readonly number[], rows: readonly ModifiedFile[]): Promise<boolean> {
  if (rows.length === 0) return true;
  let done = true;
  if (desktop) done = await saveWorkFilesOf(roots, rows.map((each) => each.doc));
  else {
    for (const row of rows) await writePartFile(row.doc, row.name);
    store.set({ status: `${rows.map((each) => each.file).join(", ")} saved to the downloads` });
  }
  await refreshSavedFlags(unwrittenDocs());
  return done;
}

/** File > Save Parts: every file with changes of the parts open, each with a check box. */
export function openSaveParts(): void {
  void run(async () => {
    const roots = openRoots();
    const rows = await modifiedUnder(roots);
    if (rows.length === 0) return void store.set({ status: "Every part open is saved: no file has changes" });
    set({ open: true, closing: null, rows, roots, checked: new Set(rows.map((each) => each.doc)) });
  });
}

/**
 * A Close of the parts `roots`: asked first when a file under them has changes, with those files
 * checked; Save and Close writes the checked ones, Close Without Saving none.
 */
export function askBeforeClosing(title: string, roots: readonly number[], close: () => Promise<void>): void {
  void run(async () => {
    const rows = await modifiedUnder(roots);
    if (rows.length === 0) return close();
    const discard = !openElsewhere(rows.map((each) => each.doc), new Set(roots), await openPartUses());
    set({ open: true, closing: { title, close, discard }, rows, roots: [...roots], checked: new Set(rows.map((each) => each.doc)) });
  });
}

/**
 * Exit, asked by the desktop shell at a close of its window: the question of Close All Parts, with
 * every part open, whose answer quits. A list that cannot be read still offers Exit Without Saving.
 */
export function askBeforeExit(quit: () => Promise<void>): void {
  if (state.member || state.closing?.exit || exitSaving) return;
  void run(async () => {
    const roots = openRoots();
    const rows = await modifiedUnder(roots).catch(() => null);
    if (rows?.length === 0) return quit();
    if (sketchInProgress()) return void store.set({ status: "Finish or exit the sketch before exiting" });
    set({ open: true, closing: { title: "Exit", close: quit, discard: true, exit: true }, rows: rows ?? [], roots, checked: new Set((rows ?? []).map((each) => each.doc)) });
  });
}

/** Every part open in a tab with the parts it shows. */
export async function openPartUses(): Promise<OpenPartUse[]> {
  const uses: OpenPartUse[] = [];
  for (const part of store.get().openParts) {
    const assembly = part.assembly === false ? null : await engine.partDocumentState(part.doc).catch(() => null);
    uses.push({ doc: part.doc, parts: assembly?.assembly?.parts.map((each) => each.doc) ?? [] });
  }
  return uses;
}

export function toggleRow(doc: number): void {
  const checked = new Set(state.checked);
  if (!checked.delete(doc)) checked.add(doc);
  set({ checked });
}
export const checkAll = (on: boolean) => set({ checked: new Set(on ? state.rows.map((each) => each.doc) : []) });
export const cancelSaveParts = () => set({ open: false, closing: null });

/**
 * Save and Close, Save All and Close of the File tab: every file with changes under `roots` written
 * without asking, then `close`; a member of a family changed asks for its new name first, as Save does.
 */
export function saveBeforeClosing(title: string, roots: readonly number[], close: () => Promise<void>): void {
  void run(async () => {
    const rows = await modifiedUnder(roots);
    if (rows.length === 0) return close();
    await writeThenClose(rows, new Set(rows.map((each) => each.doc)), roots, { title, close, discard: false });
  }, "Saving", false);
}

/** Save, or Save and Close: the checked files only. */
export function saveChecked(): void {
  const { rows, checked, roots, closing } = state;
  set({ open: false, closing: null });
  exitSaving = closing?.exit === true;
  void run(() => writeThenClose(rows, checked, roots, closing).finally(() => (exitSaving = false)), "Saving", false);
}

// A second close of the window while Save and Exit writes is not asked again.
let exitSaving = false;

async function writeThenClose(rows: readonly ModifiedFile[], checked: ReadonlySet<number>, roots: readonly number[], closing: SavePartsState["closing"]): Promise<void> {
  const edited = (await editedMembers(roots)).filter((each) => checked.has(each.doc));
  if (edited.length > 0) {
    const listed = new Set(rows.map((each) => each.doc));
    // Once saved as, the new part and the assemblies that show it are written with the files checked.
    return askMemberSaveAs(edited[0]!, (savedAs) => {
      if (!savedAs && (closing || !desktop)) return;
      void run(async () => {
        const now = savedAs ? await modifiedUnder(roots) : rows;
        const saved = await write(roots, now.filter((each) => checked.has(each.doc) || !listed.has(each.doc)));
        if (closing && saved) await closing.close();
      });
    });
  }
  const saved = await write(roots, rows.filter((each) => checked.has(each.doc)));
  if (closing && saved) await closing.close();
}

/** Close Without Saving: the changes of members of families are dropped too, which their rows make again. */
export function closeWithoutSaving(): void {
  const { closing, roots } = state;
  set({ open: false, closing: null });
  if (closing?.discard)
    void run(async () => {
      for (const each of await editedMembers(roots)) await engine.discardMemberChanges(each.doc).catch(() => undefined);
      await closing.close();
    });
}

/** The members of families changed in the session under `roots`: Save never writes them in place. */
export async function editedMembers(roots: readonly number[]): Promise<{ doc: number; name: string }[]> {
  const found = new Map<number, string>();
  for (const root of roots) {
    const document = await engine.partDocumentState(root).catch(() => null);
    if (document?.memberEdited) found.set(root, document.part.name);
    if (store.get().openParts.find((each) => each.doc === root)?.assembly === false) continue;
    const assembly = await engine.assemblyState(root).catch(() => null);
    for (const part of assembly?.parts ?? []) if (part.memberEdited) found.set(part.doc, part.name);
  }
  return [...found].map(([doc, name]) => ({ doc, name }));
}

export function askMemberSaveAs(member: { doc: number; name: string }, then: (savedAs: boolean) => void): void {
  const taken = store.get().openParts.map((each) => each.name);
  set({ member: { ...member, typed: uniquePartName(`${member.name} 2`, taken), error: "", then } });
}

export const setMemberName = (typed: string) => state.member && set({ member: { ...state.member, typed, error: "" } });

export function cancelMemberSaveAs(): void {
  const asked = state.member;
  set({ member: null });
  asked?.then(false);
}

/** Save As of the member: a new part under that name, in place of the member wherever it is shown. */
export function memberSaveAs(): void {
  const asked = state.member;
  if (!asked) return;
  const name = asked.typed.trim().replace(/\.mprt$/i, "");
  const problem = memberNameProblem(asked.typed, asked.name, Boolean(desktop));
  if (problem) return void set({ member: { ...asked, error: problem } });
  void run(async () => {
    try {
      await saveEditedMemberAs(asked.doc, name);
    } catch (error) {
      return void set({ member: { ...asked, error: error instanceof Error ? error.message : String(error) } });
    }
    set({ member: null });
    asked.then(true);
  });
}

/**
 * The member's changes go to a new part under `name`, which every component that showed the member shows
 * instead, as Make Unique gives; the member is given back as it was, its file untouched.
 */
async function saveEditedMemberAs(doc: number, name: string): Promise<void> {
  const { doc: displayed, openParts, displayStack } = store.get();
  const holders = new Map<number, Set<number>>();
  const roots = new Set([...(displayed !== null ? [displayed] : []), ...displayStack, ...openParts.map((each) => each.doc)]);
  for (const root of roots) {
    if (root === doc) continue;
    const assembly = await engine.assemblyState(root).catch(() => null);
    if (assembly) componentsShowing(doc, assembly.components, root, holders);
  }
  const [first, ...others] = [...holders];
  let copy: number;
  if (first) {
    const part = (await engine.partDocumentState(doc)).part.id;
    copy = (await engine.makeComponentsUnique(first[0], [...first[1]], { [part]: name })).doc;
    for (const [parent, components] of others) await engine.replaceComponents(parent, [...components], copy, { maintainRelationships: true });
  } else copy = (await engine.independentPart(doc, name)).doc;
  await engine.discardMemberChanges(doc);
  if (displayed === doc) await showDocument(copy, name);
  else {
    await refresh();
    drawComponents();
  }
  store.set({ status: `${name} saved as a part of its own, out of the family table` });
}

/** The part the displayed assembly models in: a component's part, else the displayed part. */
function workDoc(): { doc: number; name: string } | null {
  const { doc, assembly, fileName } = store.get();
  if (doc === null) return null;
  const work = workPart();
  // The `doc` of a deformed component is its part's too: the copy made for it is never saved.
  const found = work ? componentAt(assembly?.components ?? [], work.occurrence) : undefined;
  return found && found.doc > 0 ? { doc: found.doc, name: found.partName } : { doc, name: fileName };
}

/**
 * File > Save Work Part Only: the file of the work part alone, the assemblies above it and its components
 * left as they are, but for a component never saved, whose file goes with the one that links to it.
 */
export function saveWorkPartOnly(): void {
  void run(async () => {
    const work = workDoc();
    const displayed = store.get().doc;
    if (!work || displayed === null) return;
    const edited = (await editedMembers([displayed])).find((each) => each.doc === work.doc);
    if (edited) return askMemberSaveAs(edited, (savedAs) => savedAs && saveWorkPartOnly());
    if (desktop) {
      // From the displayed part: a component never saved gets its name in the folder of the assembly.
      const rows = (await modifiedUnder([displayed])).filter((each) => each.doc === work.doc);
      if (rows.length === 0) return void store.set({ status: `${work.name} is saved already: its file has no changes` });
      await write([displayed], rows);
      return;
    }
    await write([], [{ doc: work.doc, part: String(work.doc), name: work.name, file: `${work.name}.mprt`, state: "modified" }]);
  }, "Saving", false);
}

/** File > Save All: every file with changes of the parts open; on the desktop a member left changed is skipped. */
export function saveAll(askMembers = true): void {
  void run(async () => {
    const roots = openRoots();
    const edited = askMembers ? await editedMembers(roots) : [];
    if (edited.length > 0) return askMemberSaveAs(edited[0]!, (savedAs) => (savedAs || desktop) && saveAll(savedAs));
    const rows = await modifiedUnder(roots);
    if (rows.length === 0) return void store.set({ status: "Every part open is saved: no file has changes" });
    await write(roots, rows);
  }, "Saving", false);
}

/** Whether a part open has changes no file holds, by the flags of the tabs' stars: the browser's question cannot wait for the engine. */
export const unsavedChanges = ({ dirty, doc, openParts }: Pick<AppState, "dirty" | "doc" | "openParts">): boolean =>
  (doc !== null && dirty) || openParts.some((each) => each.dirty);

let quitGuarded = false;

/** The desktop shell asks Exit at a close of its window; a browser asks its own question when a page with changes is left. */
export function guardQuitting(): void {
  if (quitGuarded) return;
  quitGuarded = true;
  const shell = desktop;
  if (shell?.onCloseRequested && shell.quit) {
    const quit = shell.quit;
    return shell.onCloseRequested(() => askBeforeExit(quit));
  }
  if (shell) return;
  window.addEventListener("beforeunload", (event) => {
    if (!unsavedChanges(store.get())) return;
    event.preventDefault();
    event.returnValue = "";
  });
}
