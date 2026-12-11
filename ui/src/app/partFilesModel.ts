// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AssemblyComponent, OpenedFile, Vec3 } from "../engine/types";
import { isMarker } from "../engine/markers";

/** A part a component shows and no open document is (`unresolved` of `doc.load` and `doc.resolve`). */
export interface UnresolvedPart {
  part: string;
  name: string;
  /** Where its file was last known, relative to the work folder. */
  file: string | null;
  box: [Vec3, Vec3] | null;
  assemblies: number[];
}

export type OpenedPartFile = OpenedFile & { unresolved?: UnresolvedPart[] };

export interface ResolvedFiles {
  resolved: { part: string; doc: number; file: string }[];
  relinked: { part: string; from: string; to: string }[];
  rejected: { part: string; file: string; message: string }[];
  unresolved: UnresolvedPart[];
  /** The templates, not open, that missing members of a family are made from. */
  templates?: { part: string; name: string; file: string | null; members: string[] }[];
  /** The missing members made again from their template. */
  regenerated?: { part: string; name: string; doc: number | null; message: string }[];
}

/** A template looked for as a missing part is. */
export function templateWanted(template: { part: string; name: string; file: string | null }): UnresolvedPart {
  return { part: template.part, name: template.name, file: template.file, box: null, assemblies: [] };
}

export interface SavedPartFile {
  part: string;
  doc: number;
  name: string;
  file: string;
  key: string;
  changed: boolean;
  why?: "new" | "content" | "components" | "path";
  content?: string;
  /** Whether the engine counted the document as saved before the call. */
  saved?: boolean;
  /** Left out by `only`: listed, not given, not counted as saved. */
  skipped?: boolean;
  /** Not asked for in `only`, given anyway: a file given links to it and it was never written. */
  included?: boolean;
  /** The identity of its template, for a member of a family. */
  template?: string;
  /** A member of a family changed in the session, never written. */
  memberEdited?: boolean;
}

export interface SavedPartFiles {
  files: SavedPartFile[];
  missing: string[];
}

/** What the engine says of a component whose part is not open; not yet in `AssemblyComponent`. */
export interface Placeholder {
  file: string | null;
  box: [Vec3, Vec3] | null;
}

export interface PlaceholderBox {
  path: number[];
  /** Placement of the part in the displayed assembly, sixteen numbers column by column. */
  matrix: number[];
  low: Vec3;
  high: Vec3;
}

/** The identity of the part a file opens: the root of a packed assembly, else the part itself. */
export function rootIdentity(content: string): string | null {
  try {
    const file = JSON.parse(content) as { format?: unknown; root?: unknown; id?: unknown };
    const id = isMarker(file.format, "assembly") ? file.root : file.id;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

/** The files to write: only those changed, each with its part, which the writer checks the file on disk holds. */
export function filesToWrite(saved: SavedPartFiles): { path: string; content: string; part: string }[] {
  return saved.files.flatMap((each) => (each.changed && each.content !== undefined ? [{ path: each.file, content: each.content, part: each.part }] : []));
}

/** The keys to give back at the next save: those of the files the disk now holds, `written` among the changed ones. */
export function knownAfter(known: Readonly<Record<string, string>>, saved: SavedPartFiles, written?: ReadonlySet<string>): Record<string, string> {
  const next = { ...known };
  for (const each of saved.files) {
    if (each.skipped) continue;
    if (!each.changed || !written || written.has(each.file)) next[each.part] = each.key;
    else delete next[each.part];
  }
  return next;
}

/** The parts a save would write above the work folder, where only the folders below it may be written. */
export function aboveWorkFolder(saved: SavedPartFiles, library: string | null = null): SavedPartFile[] {
  return saved.files.filter((each) => each.changed && (each.file === ".." || each.file.startsWith("../")) && !inLibraryFolder(each.file, library));
}

/** The folder Export Assembly and a work folder without a standard parts folder in reach put library members in. */
export const LOCAL_LIBRARY_FOLDER = "Standard Parts";

const baseName = (file: string) => file.split("/").pop() ?? file;
const folded = (file: string) => file.toLowerCase();

/** Whether a path of the work folder lies in the standard parts folder, `library` as the shell names it from there. */
export function inLibraryFolder(file: string, library: string | null): boolean {
  if (library === null) return false;
  return library === "" ? !file.includes("/") : folded(file).startsWith(`${folded(library)}/`);
}

/** Where a library member goes in the standard parts folder, else in the work folder's own. */
export function libraryPath(file: string, library: string | null): string {
  return `${library === null ? LOCAL_LIBRARY_FOLDER : library}/${baseName(file)}`.replace(/^\//, "");
}

/**
 * The paths of an exported folder: a file of the work folder keeps its path, a library member and a file
 * above the work folder go to `Standard Parts/`, a name taken there getting `-2`, `-3`.
 */
export function exportPaths(files: readonly SavedPartFile[], library: string | null, templates: ReadonlySet<string>): Record<string, string> {
  const paths: Record<string, string> = {};
  const taken = new Set<string>();
  const outside = (each: SavedPartFile) => each.file === ".." || each.file.startsWith("../") || inLibraryFolder(each.file, library) || (each.template !== undefined && templates.has(each.template));
  for (const each of files) {
    if (outside(each)) continue;
    paths[each.part] = each.file;
    taken.add(folded(each.file));
  }
  for (const each of files) {
    if (!outside(each)) continue;
    const stem = `${LOCAL_LIBRARY_FOLDER}/${baseName(each.file).replace(/\.mprt$/i, "")}`;
    let path = `${stem}.mprt`;
    for (let rank = 2; taken.has(folded(path)); rank++) path = `${stem}-${rank}.mprt`;
    taken.add(folded(path));
    paths[each.part] = path;
  }
  return paths;
}

/** The library members whose file is not in the standard parts folder: copies, which can be relinked to it. */
export function libraryDuplicates(files: readonly SavedPartFile[], library: string | null, templates: ReadonlySet<string>): SavedPartFile[] {
  if (library === null) return [];
  return files.filter((each) => each.template !== undefined && templates.has(each.template) && !inLibraryFolder(each.file, library));
}

/** A name Save As can give a file: no folder, no character a file system refuses, no name Windows reserves. */
export function partNameProblem(name: string): string | null {
  if (!name.trim()) return "The name is empty";
  if (/[\\/:*?"<>|]/.test(name) || [...name].some((each) => each.charCodeAt(0) < 32) || name.startsWith(".")) return `${name} cannot be the name of a file: it has a folder or a character that files cannot hold`;
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name.replace(/\..*$/, ""))) return `${name} is a name Windows reserves`;
  return null;
}

/** The file Save As gives a part: in the folder its file was in, under the new name. */
export function renamedPath(current: string | undefined, name: string): string {
  const folder = current?.includes("/") ? current.slice(0, current.lastIndexOf("/") + 1) : "";
  return `${folder}${name}.mprt`;
}

export function savedStatus(saved: SavedPartFiles, folder: string): string {
  const written = saved.files.filter((each) => each.changed && !each.skipped).length;
  const left = saved.files.filter((each) => each.changed && each.skipped).length;
  const kept = saved.files.length - written - left;
  const files = (count: number) => `${count} file${count === 1 ? "" : "s"}`;
  const missing = saved.missing.length > 0 ? `; ${saved.missing.length} part${saved.missing.length === 1 ? " was" : "s were"} not found and kept as linked` : "";
  return `Saved to ${folder}: ${files(written)} written${kept > 0 ? `, ${files(kept)} unchanged` : ""}${left > 0 ? `, ${files(left)} with changes left unsaved` : ""}${missing}`;
}

/** The parts still missing after a lookup: each once, in the order given. */
export function stillMissing(unresolved: readonly UnresolvedPart[]): UnresolvedPart[] {
  const seen = new Set<string>();
  return unresolved.filter((each) => !seen.has(each.part) && seen.add(each.part));
}

export function missingSummary(missing: readonly UnresolvedPart[]): string {
  if (missing.length === 0) return "";
  const first = missing[0]!.name || missing[0]!.part;
  return missing.length === 1 ? `${first} was not found: it is drawn as its box` : `${missing.length} parts were not found, ${first} among them: they are drawn as their boxes`;
}

function multiply(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) out[column * 4 + row]! += a[k * 4 + row]! * b[column * 4 + k]!;
  return out;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * The box of every component whose part is `missing` (closed parts are not drawn), shown and not
 * suppressed, placed in the displayed assembly.
 */
export function placeholderBoxes(components: readonly AssemblyComponent[], missing: ReadonlySet<string>, above: readonly number[] = IDENTITY): PlaceholderBox[] {
  return components.flatMap((component): PlaceholderBox[] => {
    if (component.suppressed || !component.visible) return [];
    const matrix = multiply(above, component.matrix.length === 16 ? component.matrix : IDENTITY);
    if (component.loaded) return placeholderBoxes(component.children, missing, matrix);
    if (!missing.has(component.part)) return [];
    const box = (component as AssemblyComponent & { placeholder?: Placeholder }).placeholder?.box;
    return box ? [{ path: [...component.path], matrix, low: box[0], high: box[1] }] : [];
  });
}

/** The two corners of a box made into its twelve edges, as pairs of points placed by `matrix`. */
export function boxEdges(box: PlaceholderBox): Vec3[] {
  const [l, h] = [box.low, box.high];
  const corner = (i: number): Vec3 => {
    const p = [i & 1 ? h[0] : l[0], i & 2 ? h[1] : l[1], i & 4 ? h[2] : l[2]];
    const m = box.matrix;
    return [0, 1, 2].map((r) => m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]!) as Vec3;
  };
  const pairs = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [1, 2, 4].filter((bit) => !(i & bit)).map((bit) => [i, i | bit] as const));
  return pairs.flatMap(([a, b]) => [corner(a), corner(b)]);
}

/** A file with changes no file holds, as the Save Parts dialog and the question at Close list it. */
export interface ModifiedFile {
  doc: number;
  part: string;
  name: string;
  /** Relative to the work folder on the desktop; the name of the download in a browser. */
  file: string;
  state: "new" | "modified";
}

/**
 * The files with changes of the answers of `doc.saveFiles` asked with `only` empty, each part once in
 * the order given. `unwritten`: documents the engine counts as saved whose file the disk refused.
 */
/** A file opened is counted as saved by the engine before its key is known here: `new` alone is no change. */
export const differsFromFile = (each: SavedPartFile): boolean => each.changed && (each.saved !== true || each.why === "components" || each.why === "path");

export function modifiedFiles(answers: readonly SavedPartFiles[], unwritten: ReadonlySet<number> = new Set()): ModifiedFile[] {
  const seen = new Set<string>();
  const rows: ModifiedFile[] = [];
  for (const answer of answers)
    for (const each of answer.files) {
      if (seen.has(each.part)) continue;
      seen.add(each.part);
      if (differsFromFile(each) || unwritten.has(each.doc)) rows.push({ doc: each.doc, part: each.part, name: each.name, file: each.file, state: each.why === "new" ? "new" : "modified" });
    }
  return rows;
}

/**
 * The keys of the files just opened, from an answer of `doc.saveFiles` asked with `only` empty: a part
 * the engine counts as saved, at the place its file was read from, holds what the file holds.
 */
export function knownOpened(known: Readonly<Record<string, string>>, answer: SavedPartFiles, paths: Readonly<Record<string, string>>): Record<string, string> {
  const next = { ...known };
  for (const each of answer.files) {
    if (each.saved === true && paths[each.part] === each.file && next[each.part] === undefined) next[each.part] = each.key;
  }
  return next;
}

/** An open part with the parts it shows, all levels down: none for a part that is not an assembly. */
export interface OpenPartUse {
  doc: number;
  parts: readonly number[];
}

/** Whether a part of `docs` stays in the session once `closing` closes: open in a tab kept, or shown by an assembly kept. */
export function openElsewhere(docs: Iterable<number>, closing: ReadonlySet<number>, open: readonly OpenPartUse[]): boolean {
  const kept = open.filter((each) => !closing.has(each.doc));
  for (const doc of docs) if (kept.some((each) => each.doc === doc || each.parts.includes(doc))) return true;
  return false;
}
