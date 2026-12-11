// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { isMarker } from "../engine/markers";

/** Where the file of each component's part is looked for when an assembly opens from a work folder. */
export type PartVersions = "asSaved" | "fromFolder" | "fromSearchFolders";
/** All Components, or the assembly files alone, every other part left unloaded until asked for. */
export type LoadScope = "all" | "structure";
/** How the parts open: lightweight from a size of assembly, always built, or always from their facets. */
export type LoadAs = "automatic" | "exact" | "partial" | "lightweight";

/** Assembly Load Options, applied at every open of a file. */
export interface LoadOptions {
  partVersions: PartVersions;
  scope: LoadScope;
  load: LoadAs;
  cancelOnFailure: boolean;
}

/** What a user who never chose gets: the behaviour of an open before the options existed. */
export const FACTORY_LOAD_OPTIONS: LoadOptions = { partVersions: "fromSearchFolders", scope: "all", load: "automatic", cancelOnFailure: false };

export const LOAD_OPTIONS_KEY = "monge3d.loadOptions";
export const LOAD_OPTIONS_DEFAULT_KEY = "monge3d.loadOptionsDefault";

const PART_VERSIONS: readonly PartVersions[] = ["asSaved", "fromFolder", "fromSearchFolders"];
const SCOPES: readonly LoadScope[] = ["all", "structure"];
const LOADS: readonly LoadAs[] = ["automatic", "exact", "partial", "lightweight"];

const oneOf = <T extends string>(choices: readonly T[], value: unknown, fallback: T): T => (choices.includes(value as T) ? (value as T) : fallback);

/** The options a stored text holds; any member missing or of another kind takes its value in `fallback`. */
export function parseLoadOptions(text: string | null, fallback: LoadOptions = FACTORY_LOAD_OPTIONS): LoadOptions {
  let kept: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(text ?? "null") as unknown;
    if (parsed && typeof parsed === "object") kept = parsed as Record<string, unknown>;
  } catch {
    kept = null;
  }
  if (!kept) return fallback;
  return {
    partVersions: oneOf(PART_VERSIONS, kept.partVersions, fallback.partVersions),
    scope: oneOf(SCOPES, kept.scope, fallback.scope),
    load: oneOf(LOADS, kept.load, fallback.load),
    cancelOnFailure: typeof kept.cancelOnFailure === "boolean" ? kept.cancelOnFailure : fallback.cancelOnFailure,
  };
}

export const LOAD_OPTIONS_FILE_FORMAT = "monge3d-load-options";

/** The text of a file holding the options: Save to File. */
export const loadOptionsFileText = (options: LoadOptions): string => JSON.stringify({ format: LOAD_OPTIONS_FILE_FORMAT, ...options }, null, 2);

/** The options a file holds, each member missing or invalid taken from `fallback`; null when the text is not a file of options. */
export function readLoadOptionsFile(text: string, fallback: LoadOptions): LoadOptions | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || (parsed as Record<string, unknown>).format !== LOAD_OPTIONS_FILE_FORMAT) return null;
  } catch {
    return null;
  }
  return parseLoadOptions(text, fallback);
}

/** The saved default, else the factory options. */
export const defaultLoadOptions = (storage: Pick<Storage, "getItem"> | null): LoadOptions => parseLoadOptions(read(storage, LOAD_OPTIONS_DEFAULT_KEY));

/** The options in force: those last applied, else the saved default. */
export const currentLoadOptions = (storage: Pick<Storage, "getItem"> | null): LoadOptions => parseLoadOptions(read(storage, LOAD_OPTIONS_KEY), defaultLoadOptions(storage));

function read(storage: Pick<Storage, "getItem"> | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function keepLoadOptions(storage: Pick<Storage, "setItem"> | null, key: string, options: LoadOptions): void {
  try {
    storage?.setItem(key, JSON.stringify(options));
  } catch {
    // A private window or blocked site data: the options last for the visit.
  }
}

/** What `doc.load` is given for the options; a part loaded on demand (`part`) takes no scope. */
export const loadParams = (options: LoadOptions, onDemand = false): { load: LoadAs; scope?: LoadScope } => (onDemand || options.scope === "all" ? { load: options.load } : { load: options.load, scope: options.scope });

/** Whether an opening leaves parts unloaded that Open > Component later loads from the file opened. */
export const leavesPartsUnloaded = (options: LoadOptions): boolean => options.scope === "structure" || options.load === "partial";

/** Whether a file of a work folder is that of an assembly: Structure Only reads those and holds back the others. */
export function holdsComponents(content: string): boolean {
  try {
    const file = JSON.parse(content) as { format?: unknown; assembly?: { components?: unknown } };
    if (isMarker(file.format, "assembly")) return true;
    return Array.isArray(file.assembly?.components) && file.assembly.components.length > 0;
  } catch {
    return false;
  }
}
