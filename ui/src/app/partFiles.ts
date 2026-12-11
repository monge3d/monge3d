// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useSyncExternalStore } from "react";

import { desktop, type Folders, type PartFile } from "../desktop";
import { EngineError } from "../engine/client";
import { drawComponents } from "./assembly";
import { displayedThumbnail, engine, markSaved, openPartNow, refresh, run } from "./controller";
import { aboveWorkFolder, differsFromFile, exportPaths, filesToWrite, libraryDuplicates, libraryPath, knownAfter, knownOpened, missingSummary, modifiedFiles, partNameProblem, renamedPath, rootIdentity, savedStatus, stillMissing, type ModifiedFile, type ResolvedFiles, type SavedPartFile, type SavedPartFiles, type UnresolvedPart, templateWanted } from "./partFilesModel";
import { heldFileOf, holdForDemand, loadOptions } from "./loadOptions";
import { holdsComponents, type PartVersions } from "./loadOptionsModel";
import { familyReport } from "./partFamilies";
import { closePart, usedElsewhere } from "./partWindows";
import { nameOfPath, type RecentEntry } from "./recentModel";
import { recordOpened, removeRecent } from "./recentParts";
import { reopenPaths } from "./restartModel";
import { store } from "./store";
import { withThumbnail } from "./thumbnail";

interface PartFilesState {
  /** The parts the last open or lookup could not find, for the Part Not Found dialog. */
  missing: UnresolvedPart[];
  missingOpen: boolean;
  foldersOpen: boolean;
  folders: Folders;
  /** Library members of the assembly last opened whose file is a copy outside the standard parts folder. */
  duplicates: SavedPartFile[];
  duplicatesRoot: number | null;
}

let state: PartFilesState = { missing: [], missingOpen: false, foldersOpen: false, folders: { work: null, search: [] }, duplicates: [], duplicatesRoot: null };
const listeners = new Set<() => void>();
const set = (change: Partial<PartFilesState>) => {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
export const usePartFiles = (): PartFilesState => useSyncExternalStore(subscribe, () => state);
export const missingParts = (): readonly UnresolvedPart[] => state.missing;

/** The keys of the files the work folder holds, by identity: what `doc.saveFiles` leaves unwritten. */
let known: Record<string, string> = {};
/**
 * Where each part's file is in the work folder, given back as `paths` at every save: the engine
 * forgets them when it restarts, and would then make up names.
 */
let paths: Record<string, string> = {};
/** Documents whose file could not be written: the engine counts them as saved, the page does not. */
const unwritten = new Set<number>();
export const unwrittenDocs = (): ReadonlySet<number> => unwritten;
/**
 * Documents left out of a save while their file differs: an assembly whose component was written alone shows it
 * changed, though the engine counts the assembly and the component as saved.
 */
const leftOut = new Set<number>();

/** Another work folder: no file of it is known to hold anything yet, so the next save writes all. */
function forgetFiles(): void {
  known = {};
  paths = {};
}

export const folderCommandsAvailable = desktop !== undefined;

export function openFolders(): void {
  set({ foldersOpen: true });
  if (desktop) void desktop.folders().then((folders) => set({ folders }));
}
export const closeFolders = () => set({ foldersOpen: false });
export const closeMissing = () => set({ missingOpen: false });
export const openMissing = () => set({ missingOpen: true });

export function chooseWorkFolder(): void {
  if (!desktop) return;
  const before = state.folders.work;
  void desktop.chooseWorkFolder().then((folders) => {
    if (folders.work !== before) forgetFiles();
    set({ folders });
  });
}
export async function addSearchFolder(): Promise<void> {
  if (!desktop) return;
  const { refused, ...folders } = await desktop.addSearchFolder();
  set({ folders });
  if (refused) store.set({ alert: refused });
}
export function removeSearchFolder(folder: string): void {
  if (desktop) void desktop.removeSearchFolder(folder).then((folders) => set({ folders }));
}
export const subfoldersAvailable = desktop?.setSearchSubfolders !== undefined;
export function setSearchSubfolders(folder: string, below: boolean): void {
  void desktop?.setSearchSubfolders?.(folder, below).then((folders) => set({ folders }));
}
export const libraryFolderAvailable = desktop?.chooseLibraryFolder !== undefined;
export function chooseLibraryFolder(): void {
  void desktop?.chooseLibraryFolder?.().then((folders) => set({ folders }));
}

/** The standard parts folder as a path of the work folder; null in the browser, or when no relative path reaches it. */
async function libraryLink(): Promise<string | null> {
  return desktop ? ((await desktop.folders()).libraryLink ?? null) : null;
}

let templates: Promise<ReadonlySet<string>> | null = null;
/** The templates of the reuse library, whose members belong in the standard parts folder. */
function libraryTemplates(): Promise<ReadonlySet<string>> {
  templates ??= engine.libraryCatalog().then(
    (standards) => new Set(standards.map((each) => each.template)),
    () => {
      templates = null;
      return new Set<string>();
    },
  );
  return templates;
}

/**
 * By the Part Versions of the load options: As Saved where the file was last known only; From Folder the work
 * folder by identity; From Search Folders where it was last known, then the work folder and the search folders.
 */
async function lookFor(parts: readonly UnresolvedPart[], versions: PartVersions): Promise<Record<string, PartFile>> {
  const found: Record<string, PartFile> = {};
  if (!desktop) return found;
  if (versions !== "fromFolder") for (const each of parts) {
    const atFile = each.file ? await desktop.readPart(each.file).catch(() => null) : null;
    if (each.file && atFile !== null && rootIdentity(atFile) === each.part) found[each.part] = { path: each.file, content: atFile };
  }
  const left = versions === "asSaved" ? [] : parts.filter((each) => !found[each.part]);
  if (left.length > 0) Object.assign(found, await desktop.findParts(left.map(({ part, name }) => ({ part, name })), { searchFolders: versions === "fromSearchFolders" }).catch(() => ({})));
  return found;
}

function noteResolved(result: ResolvedFiles): void {
  for (const each of result.resolved) paths[each.part] = each.file;
  for (const each of result.relinked) paths[each.part] = each.to;
}

/**
 * Looks for what is missing until nothing more is found: a subassembly found brings parts of its
 * own. Each identity is looked for once, so that a file refused is not read again and again.
 */
async function settle(unresolved: readonly UnresolvedPart[], changedBefore = false, opening?: { doc: number; brought: number[] }): Promise<void> {
  const options = loadOptions();
  // Structure Only: the file of a part without components is kept for Open > Component, not read; a part of a file
  // opened that way is not missing either.
  const heldBack = new Set(unresolved.filter((each) => heldFileOf(each.part) !== null).map((each) => each.part));
  let missing = stillMissing(unresolved).filter((each) => !heldBack.has(each.part));
  const tried = new Set<string>();
  let changed = changedBefore;
  // A missing member of a family is made again from its template, looked for as a missing part is.
  let templates = desktop && missing.length > 0 ? ((await engine.resolvePartFiles<ResolvedFiles>({}, options.load)).templates ?? []).map(templateWanted) : [];
  let regenerated = 0;
  // A member is made again only once its own file was looked for and not found.
  const notFound = new Set<string>();
  const asked = new Set<string>();
  for (;;) {
    const fresh = [...missing, ...templates].filter((each) => !tried.has(each.part));
    if (fresh.length === 0) break;
    fresh.forEach((each) => tried.add(each.part));
    const files = await lookFor(fresh, options.partVersions);
    if (opening && options.scope === "structure") {
      for (const [part, file] of Object.entries(files)) {
        if (holdsComponents(file.content)) continue;
        holdForDemand(file);
        paths[part] = file.path;
        heldBack.add(part);
        delete files[part];
      }
    }
    missing = missing.filter((each) => !heldBack.has(each.part));
    for (const each of fresh) if (!files[each.part] && !heldBack.has(each.part)) notFound.add(each.part);
    const regenerate = missing.filter((each) => notFound.has(each.part)).map((each) => each.part);
    // A member asked for again only with a file found, which may be its template.
    if (Object.keys(files).length === 0 && regenerate.every((part) => asked.has(part))) break;
    regenerate.forEach((part) => asked.add(part));
    const result = await engine.resolvePartFiles<ResolvedFiles>(files, options.load, regenerate);
    noteResolved(result);
    opening?.brought.push(...result.resolved.map((each) => each.doc));
    changed ||= result.resolved.length > 0;
    const made = (result.regenerated ?? []).flatMap((each) => (each.doc !== null ? [each.doc] : []));
    opening?.brought.push(...made);
    regenerated += made.length;
    templates = (result.templates ?? []).map(templateWanted);
    missing = stillMissing(result.unresolved).filter((each) => !heldBack.has(each.part));
  }
  changed ||= regenerated > 0;
  if (opening && options.cancelOnFailure && missing.length > 0) return cancelOpening(missing, opening);
  set({ missing, missingOpen: missing.length > 0 });
  if (changed) await refresh();
  else drawComponents();
  if (missing.length > 0) store.set({ status: missingSummary(missing) });
  else if (regenerated > 0) store.set({ status: regenerated === 1 ? `${regenerated} missing family member was made again from its template: save to write its file` : `${regenerated} missing family members were made again from their templates: save to write their files` });
}

/**
 * The member files Create Parts and Update Parts give, written to the work folder on the desktop. In the
 * browser the members stay open and travel with the assemblies that show them. The message to show, empty when written.
 */
export async function writeMemberFiles(files: readonly { part: string; doc: number; file: string }[], library = false): Promise<string> {
  if (!desktop || files.length === 0) return "";
  const link = library ? await libraryLink() : null;
  // Written as Save writes a part, so that a member counts as saved once its file is written, not before.
  let failed = 0;
  for (const each of files) {
    paths[each.part] = library ? libraryPath(each.file, link) : each.file;
    if (!(await writeWorkFiles(each.doc, [each.doc]))) failed++;
  }
  return failed === 0 ? "" : `${failed} member file${failed === 1 ? " was" : "s were"} not written`;
}

/**
 * After every open: what the file shows and no open document is gets looked for, then the keys of the
 * files read are known, so that an untouched part is not taken for a new file.
 */
export async function afterOpen(unresolved: readonly UnresolvedPart[] | undefined, root: { doc: number; identity: string; path: string } | undefined, opened: { doc: number; brought: readonly number[] }): Promise<void> {
  if (root) paths[root.identity] = root.path;
  await settle(unresolved ?? [], false, { doc: opened.doc, brought: [...opened.brought] });
  // An assembly whose members are out of date with their templates, or no longer meet their criteria, is offered Part Family Update.
  void familyReport(true);
  if (!desktop || !root) return;
  // Without the keys the next Save writes the files again, which is no harm: a refusal here is not said.
  const answer = await engine.savePartFiles<SavedPartFiles>(root.doc, known, paths, []).catch(() => null);
  if (!answer) return;
  known = knownOpened(known, answer, paths);
  const duplicates = libraryDuplicates(answer.files, await libraryLink(), await libraryTemplates());
  set({ duplicates, duplicatesRoot: duplicates.length > 0 ? root.doc : null });
  if (duplicates.length > 0 && state.missing.length === 0) store.set({ status: `${duplicates.length} standard part${duplicates.length === 1 ? "" : "s"} outside the standard parts folder` });
}

/**
 * Relink Standard Parts: the copies of library members the assembly last opened shows are written to the
 * standard parts folder, the assembly saved to name them there, then the copies removed.
 */
export function relinkStandardParts(): Promise<void> {
  return run(async () => {
    const { duplicates, duplicatesRoot: root } = state;
    if (!desktop || root === null || duplicates.length === 0) return;
    const link = await libraryLink();
    if (link === null) return void store.set({ alert: "The standard parts folder is on another drive than the work folder" });
    for (const each of duplicates) paths[each.part] = libraryPath(each.file, link);
    // A member left unloaded has no document for `only` to name: the whole assembly is saved then.
    const done = await writeWorkFiles(root, duplicates.some((each) => each.doc === 0) ? undefined : [root, ...duplicates.map((each) => each.doc)]);
    if (!done) {
      for (const each of duplicates) paths[each.part] = each.file;
      return;
    }
    const { removed } = desktop.removeParts ? await desktop.removeParts(duplicates.map(({ file, part }) => ({ path: file, part, kept: libraryPath(file, link) }))).catch(() => ({ removed: [] as string[] })) : { removed: [] };
    set({ duplicates: [], duplicatesRoot: null });
    const count = duplicates.length;
    store.set({ status: `${count} standard part${count === 1 ? "" : "s"} relinked${removed.length > 0 ? `, ${removed.length} cop${removed.length === 1 ? "y" : "ies"} removed` : ""}` });
  });
}

export const exportAvailable = desktop?.exportParts !== undefined;

/**
 * Export Assembly: the assembly and every part under it, library members included, written as they are open
 * into one folder with paths relative to it, so that it opens anywhere; the session is left as it is.
 */
export function exportAssembly(doc: number): Promise<void> {
  return run(async () => {
    if (!desktop?.exportParts) return;
    const first = await engine.copyPartFiles<SavedPartFiles>(doc, paths);
    const copy = await engine.copyPartFiles<SavedPartFiles>(doc, exportPaths(first.files, await libraryLink(), await libraryTemplates()));
    const files = copy.files.flatMap((each) => (each.content === undefined ? [] : [{ path: each.file, content: each.content, part: each.part }]));
    store.set({ pageProgress: { stage: "writing", done: 0, total: 0 } });
    const result = await desktop.exportParts(files).catch((error: unknown) => ({ folder: "", written: [] as string[], error: shellMessage(error) }));
    store.set({ pageProgress: null });
    if (!result) return;
    if (result.error !== undefined) return void store.set({ alert: `Not exported. ${result.error}` });
    const left = copy.missing.length;
    const lines = [result.folder, ...[...result.written].sort(), ...(left > 0 ? [`${left} part${left === 1 ? "" : "s"} not found`] : [])];
    store.set({ information: { title: "Export Assembly", lines }, panel: "information", status: `Exported to ${result.folder}: ${result.written.length} file${result.written.length === 1 ? "" : "s"}` });
  }, "Exporting the assembly", false);
}

/**
 * Cancel Load on Failure: a part not found closes what the open brought, rather than leaving it half loaded. Only
 * what this open returned is closed, the root first: a part another open assembly shows, or one with a window of
 * its own, stays, since it may hold changes of its own.
 */
async function cancelOpening(missing: readonly UnresolvedPart[], opened: { doc: number; brought: readonly number[] }): Promise<void> {
  const { doc } = opened;
  set({ missing: [], missingOpen: false });
  const name = store.get().openParts.find((each) => each.doc === doc)?.name ?? "The file";
  const first = missing[0]!.name || missing[0]!.part;
  const why = missing.length === 1 ? `${first} was not found` : `${missing.length} parts were not found, ${first} among them`;
  await closePart(doc);
  if (store.get().openParts.some((each) => each.doc === doc)) {
    set({ missing: [...missing], missingOpen: true });
    return void store.set({ alert: `${name} could not be closed after ${why}: it stays open, the parts not found drawn as their boxes.` });
  }
  for (const each of opened.brought) {
    if (each === doc || store.get().openParts.some((open) => open.doc === each) || (await usedElsewhere(each))) continue;
    await engine.closeDocument(each).catch(() => {});
  }
  store.set({ alert: `${name} was not opened: ${why}. Cancel Load on Failure is set in File > Assembly Load Options.` });
}

/** A file given for a missing part, chosen by the user: its identity decides, not its name. */
async function resolveWith(file: PartFile): Promise<string | null> {
  let result: ResolvedFiles;
  try {
    const identity = rootIdentity(file.content);
    if (identity === null) return `${file.path} is not a part file`;
    result = await engine.resolvePartFiles<ResolvedFiles>({ [identity]: file });
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return `${file.path} could not be read. ${error.message}`;
  }
  const refused = result.rejected[0];
  if (result.resolved.length === 0) return refused ? `${refused.file} was not used: ${refused.message}` : `${file.path} is none of the parts missing`;
  noteResolved(result);
  await settle(result.unresolved, true);
  return null;
}

/** Find File: the system's Open dialog on the desktop, the browser's file chooser otherwise (`file`). */
export function findMissingFile(file?: File): Promise<void> {
  return run(async () => {
    let chosen: (PartFile & { added?: string }) | null;
    try {
      chosen = file ? { path: file.name, content: await file.text() } : desktop ? await desktop.pickPart("Find Part File") : null;
    } catch (error) {
      return void store.set({ alert: shellMessage(error) });
    }
    if (!chosen) return;
    if (chosen.added) set({ folders: { ...state.folders, search: [...state.folders.search, chosen.added] } });
    const failure = await resolveWith(chosen);
    if (failure) store.set({ alert: failure });
    else if (chosen.added) store.set({ status: `${chosen.added} is now a search folder, so that the part is found there next time` });
  });
}

/** Add Search Folder: the folder becomes a search folder, then every missing part is looked for again. */
export function findMissingInFolder(): Promise<void> {
  return run(async () => {
    if (!desktop) return;
    const before = state.folders.search.length;
    await addSearchFolder();
    if (state.folders.search.length === before) return;
    await settle(state.missing);
  });
}

/**
 * Open: a file of an assembly open already replaces it, after the user says so; its documents keep
 * their ids and their tabs. `adopt` makes the file's folder the work folder once the user agreed.
 */
export async function openPartFile(content: string, name: string, path?: string, adopt?: () => Promise<void>): Promise<void> {
  const identity = rootIdentity(content);
  const open = identity === null ? undefined : await openWithIdentity(identity);
  const go = async (replace: boolean) => {
    await adopt?.();
    await openPartNow(content, name, replace ? { path, replace } : { path });
  };
  if (!open) return go(false);
  store.set({
    confirm: {
      title: "Open",
      message: open.assembly ? `${open.name} is open already. Replace it with the file?` : `${open.name} is open already. Replace it with the file, or open the file as a copy?`,
      lines: open.saved ? [] : ["Unsaved changes are lost."],
      accept: "Replace",
      action: () => void go(true),
      // A plain part opened again may still come in as a copy of its own identity (decision 154), never without a question.
      ...(open.assembly ? {} : { other: { label: "Open as Copy", action: () => void go(false) } }),
    },
  });
}

async function openWithIdentity(identity: string): Promise<{ doc: number; name: string; saved: boolean; assembly: boolean } | undefined> {
  for (const each of store.get().openParts) {
    const opened = await engine.partDocumentState(each.doc, false).catch(() => null);
    if (opened?.part.id === identity) return { doc: each.doc, name: each.name, saved: (opened.saved ?? !each.dirty) && !unwritten.has(each.doc), assembly: opened.assembly !== undefined };
  }
  return undefined;
}

/** The files of the parts open in the tabs, absolute, for a restart to open them again. */
export async function openPartPaths(docs: readonly number[]): Promise<string[]> {
  const relatives: (string | undefined)[] = [];
  for (const doc of docs) relatives.push(paths[(await engine.partDocumentState(doc, false).catch(() => null))?.part.id ?? ""]);
  return reopenPaths((await desktop?.folders())?.work ?? null, relatives);
}

/** Only the empty part the application starts with is open: nothing was read from or saved to a folder. */
function nothingOpen(): boolean {
  const { openParts, dirty, assembly, fileName } = store.get();
  return openParts.length === 0 || (openParts.length === 1 && !dirty && assembly === null && /^model\d+$/.test(fileName));
}

type Opened = NonNullable<Awaited<ReturnType<NonNullable<typeof desktop>["openPart"]>>>;

/** What File > Open does with the file the shell read, chosen in its dialog or dropped on the window. */
function openRead(shell: NonNullable<typeof desktop>, opened: Opened): Promise<void> {
  void recordOpened({ name: nameOfPath(opened.file), path: opened.file });
  if (opened.inWork) return openPartFile(opened.content, opened.path.split("/").pop() ?? opened.path, opened.path);
  // The paths of the parts open are relative to the work folder: it changes only when none is open.
  if (!nothingOpen()) {
    store.set({ alert: `${opened.path} is in ${opened.folder}, outside the work folder ${state.folders.work ?? ""}. Close the parts open before opening a file of another folder, or make it the work folder with Work Folders.` });
    return Promise.resolve();
  }
  return openPartFile(opened.content, opened.path, opened.path, async () => {
    forgetFiles();
    set({ folders: await shell.adoptOpenedFolder() });
  });
}

/** File > Open on the desktop: the system's dialog, then the file and the parts it shows. */
export function openFromDisk(): void {
  if (!desktop) return;
  const shell = desktop;
  void shell.openPart("Open").then(
    (opened) => void (opened && openRead(shell, opened)),
    (error: unknown) => store.set({ alert: shellMessage(error) }),
  );
}

/** A part file dropped on the window, by its real path. */
export async function openDroppedPart(path: string): Promise<void> {
  if (!desktop) return;
  const shell = desktop;
  try {
    const opened = await shell.openPath(path);
    if (opened) await openRead(shell, opened);
  } catch (error) {
    store.set({ alert: shellMessage(error) });
  }
}

/** A line of the recent list: the normal Open path, by the file's real path. */
export async function openRecentPart(entry: RecentEntry): Promise<void> {
  if (!desktop || !entry.path) return;
  const shell = desktop;
  try {
    const opened = await shell.openPath(entry.path);
    if (opened) await openRead(shell, opened);
    else void removeRecent(entry);
  } catch (error) {
    store.set({ alert: shellMessage(error) });
  }
}

function shellMessage(error: unknown): string {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, "") : String(error);
}

/** The work folder Save writes to, asked for when none is chosen; null when the user chose none. */
export async function workFolder(): Promise<string | null> {
  if (!desktop) return null;
  let folders = await desktop.folders();
  if (!folders.work) {
    folders = await desktop.chooseWorkFolder();
    forgetFiles();
  }
  set({ folders });
  if (!folders.work) store.set({ status: "Not saved: no work folder" });
  return folders.work;
}

/**
 * The files of `root` and the parts under it that `doc.saveFiles` says changed, written to the work
 * folder; with `only`, those of these documents alone. Null once the user is told why nothing was written.
 */
async function writeWorkFiles(root: number, only?: readonly number[]): Promise<{ saved: SavedPartFiles; above: SavedPartFile[] } | null> {
  if (!desktop) return null;
  let saved = await engine.savePartFiles<SavedPartFiles>(root, known, paths, only);
  // Only the work folder and the standard parts folder are written: a part read from above it is written into it, a copy of its own.
  const above = aboveWorkFolder(saved, await libraryLink()).filter((each) => !each.skipped);
  if (above.length > 0) {
    for (const each of above) paths[each.part] = each.file.split("/").pop() ?? each.file;
    saved = await engine.savePartFiles<SavedPartFiles>(root, known, paths, only);
  }
  // Only the part shown has a picture to take: the other files of the save keep none.
  const shown = saved.files.find((each) => each.changed && !each.skipped && each.doc === store.get().doc && each.doc !== 0);
  if (shown) store.set({ pageProgress: { stage: "thumbnail", done: 0, total: 0 } });
  const picture = shown ? await displayedThumbnail() : null;
  const files = filesToWrite(saved).map((each) => (shown && each.part === shown.part ? { ...each, content: withThumbnail(each.content, picture) } : each));
  store.set({ pageProgress: { stage: "writing", done: 0, total: 0 } });
  const result = await desktop.writeParts(files).catch((error: unknown) => ({ written: [] as string[], error: shellMessage(error) }));
  store.set({ pageProgress: null });
  const written = new Set(result.written);
  known = knownAfter(known, saved, written);
  for (const each of saved.files) {
    if (each.skipped) {
      if (differsFromFile(each)) leftOut.add(each.doc);
      continue;
    }
    leftOut.delete(each.doc);
    if (!each.changed || written.has(each.file)) {
      paths[each.part] = each.file;
      unwritten.delete(each.doc);
    } else unwritten.add(each.doc);
  }
  if (result.error !== undefined) {
    store.set({ alert: `Not saved. ${result.error}` });
    return null;
  }
  return { saved, above };
}

/**
 * Save on the desktop: the files `doc.saveFiles` says changed, written to the work folder. Save As
 * with another name gives the displayed part a new file of that name, in the folder of its file.
 */
export async function saveToWorkFolder(doc: number, name: string, renamed: boolean): Promise<void> {
  if (!desktop) return;
  const problem = partNameProblem(name);
  if (problem) return void store.set({ alert: problem });
  const folder = await workFolder();
  if (!folder) return;
  await engine.renamePart(doc, name);
  const identity = (await engine.partDocumentState(doc)).part.id;
  if (renamed) paths[identity] = renamedPath(paths[identity], name);
  const done = await writeWorkFiles(doc);
  if (!done) return markSaved(false, name);
  markSaved(true, name);
  const copied = done.above.length > 0 ? `; ${done.above.map((each) => each.name).join(", ")} written into the work folder` : "";
  store.set({ panel: null, status: savedStatus(done.saved, folder) + copied });
}

/** The files with changes under each of `roots`, as Save would write them, nothing written. */
export async function changedWorkFiles(roots: readonly number[]): Promise<ModifiedFile[]> {
  if (await everySaved(roots)) return [];
  const answers: SavedPartFiles[] = [];
  for (const root of roots) answers.push(await engine.savePartFiles<SavedPartFiles>(root, known, paths, []));
  return modifiedFiles(answers, unwritten);
}

/**
 * Whether the engine counts every document under `roots` as saved and the disk took each file given:
 * then no file differs from what the folder holds, and the question of each file is not asked.
 */
async function everySaved(roots: readonly number[]): Promise<boolean> {
  if (unwritten.size > 0 || leftOut.size > 0) return false;
  for (const root of roots) {
    const document = await engine.partDocumentState(root).catch(() => null);
    if (document?.saved !== true) return false;
    if (store.get().openParts.find((each) => each.doc === root)?.assembly === false) continue;
    const assembly = await engine.assemblyState(root).catch(() => null);
    if (!assembly || assembly.parts.some((each) => each.saved !== true)) return false;
  }
  return true;
}

/** The files of these documents alone, each written once from the first of `roots` that holds it. */
export async function saveWorkFilesOf(roots: readonly number[], docs: readonly number[]): Promise<boolean> {
  const folder = await workFolder();
  if (!folder) return false;
  const left = new Set(docs);
  let written = 0;
  const included: string[] = [];
  for (const root of roots) {
    if (left.size === 0) break;
    const done = await writeWorkFiles(root, [...left]);
    if (!done) return false;
    for (const each of done.saved.files) {
      if (each.included && each.changed && !included.includes(each.name)) included.push(each.name);
      else if (!each.skipped && left.delete(each.doc) && each.changed) written += 1;
    }
  }
  const also = included.length > 0 ? (included.length === 1 ? `, ${included.join(", ")} included: never saved, and a file written links to it` : `, ${included.join(", ")} included: never saved, and a file written links to them`) : "";
  const total = written + included.length;
  store.set({ status: `Saved to ${folder}: ${total} file${total === 1 ? "" : "s"} written${also}` });
  return true;
}
