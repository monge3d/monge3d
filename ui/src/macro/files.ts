// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** What the user is asked before a journal opens a file or saves a document under another name. */
export interface FileRequest {
  action: "open" | "saveAs";
  path: string;
  /** The format as the confirmation names it: "Monge3D part", "STEP", "IGES", "STL". */
  format: string;
  /** Save As onto a file that is there: the confirmation says it is replaced. */
  replaces: boolean;
}

/** How a journal reaches files: the window, which asks the user each time, or the host of a test or an evaluation. */
export interface JournalFiles {
  /** Whether a file is at `path`. */
  exists(path: string): Promise<boolean>;
  /** Asks the user; true when they accept. */
  confirm(request: FileRequest): Promise<boolean>;
  /** Opens the file at `path` as File > Open does, in a window of its own; answers its document and name. Absent where no file is read by its name. */
  open?(path: string): Promise<{ doc: number; name: string }>;
  /** Writes document `doc` to `path` as Save As does: the document takes the name of the file. Answers the path written. */
  saveAs(doc: number, path: string): Promise<string>;
}

export type JournalOpened = { doc: number; name: string; format: string } | { declined: string };
export type JournalSavedAs = { path: string; replaced: boolean } | { declined: string };

const OPENED: readonly [RegExp, string][] = [
  [/\.mprt$/i, "Monge3D part"],
  [/\.(step|stp)$/i, "STEP"],
  [/\.(igs|iges)$/i, "IGES"],
  [/\.stl$/i, "STL"],
];

const EXPORTS: readonly [RegExp, string][] = [
  [/\.(step|stp)$/i, "exportStep(fileName)"],
  [/\.(igs|iges)$/i, "exportIges(fileName)"],
  [/\.stl$/i, "exportStl(fileName)"],
  [/\.(pdf|svg)$/i, "exportDrawing(format, fileName)"],
  [/\.dxf$/i, "exportDrawing(\"dxf\", fileName), or exportFlatPattern(fileName) for a sheet metal blank"],
];

const pathOf = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${what} is a file name or a path relative to the work folder, as the user gave it; ${JSON.stringify(value) ?? "nothing"} is none`);
  return value.trim();
};

/** The format Open reads a file as, told by its extension; refused for any other. */
export function openFormat(value: unknown): { path: string; format: string } {
  const path = pathOf(value, "the file to open");
  const found = OPENED.find(([pattern]) => pattern.test(path));
  if (!found) throw new Error(`openFile reads Monge3D parts and assemblies (.mprt), STEP (.step, .stp), IGES (.igs, .iges) and STL (.stl) files; ${path} is none of them`);
  return { path, format: found[1] };
}

/** The part file Save As writes: `.mprt` added when the name has no extension; an exchange format is refused with its export. */
export function saveAsPath(value: unknown): string {
  const path = pathOf(value, "the name to save as");
  if (/[\\/]/.test(path)) throw new Error(`saveAs takes a file name, written in the work folder; ${path} names a folder`);
  if (/\.mprt$/i.test(path)) return path;
  const exported = EXPORTS.find(([pattern]) => pattern.test(path));
  if (exported) throw new Error(`saveAs writes a Monge3D part (.mprt); ${path} is an export: ${exported[1]}`);
  if (/\.[a-z0-9]{1,5}$/i.test(path)) throw new Error(`saveAs writes a Monge3D part (.mprt); ${path} is not one`);
  return `${path}.mprt`;
}

export const declined = (request: FileRequest): string =>
  `the user said no: ${request.path} was ${request.action === "open" ? "not opened" : "not saved"}. Do not ask again unless they ask for it`;

export const NO_FILES = "this run reaches no file: the user opens it with File > Open, or saves with File > Save As";

export const NO_OPEN = "this window opens no file by its name: the user opens it with File > Open";
