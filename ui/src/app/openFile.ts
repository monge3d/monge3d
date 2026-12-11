// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** What File > Open does with a file chosen: the extension decides, whatever the case. */
export type OpenKind = "step" | "stl" | "part";

export const OPEN_ACCEPT = ".mprt,application/json,.step,.stp,.igs,.iges,.stl";

export function openKind(name: string): OpenKind {
  return /\.(step|stp|igs|iges)$/i.test(name) ? "step" : /\.stl$/i.test(name) ? "stl" : "part";
}

/** A file Open and Import read as STEP is: an IGES file is told by its extension. */
export function exchangeFormat(name: string): "step" | "iges" {
  return /\.(igs|iges)$/i.test(name) ? "iges" : "step";
}

export function nameOfFile(name: string): string {
  return name.replace(/\.[^.]*$/, "");
}

/** `stem`, or `stem (2)`, `stem (3)`... when that name is taken, as the parts of an imported assembly are numbered. */
export function uniquePartName(stem: string, taken: readonly string[]): string {
  const base = stem.trim() || "model";
  if (!taken.includes(base)) return base;
  let count = 2;
  while (taken.includes(`${base} (${count})`)) count++;
  return `${base} (${count})`;
}

export interface Filled {
  filled: boolean;
  /** Why the file could not fill the part, when it said. */
  failure: string | null;
}

/**
 * A part made to receive a file: when filling it fails or throws, the part is discarded so that no
 * empty tab stays behind. `fill` returns null when it filled the part, else why it could not.
 */
export async function fillNewPart(create: () => Promise<number | null>, fill: (doc: number) => Promise<string | null>, discard: (doc: number) => Promise<void>): Promise<Filled> {
  const doc = await create();
  if (doc === null) return { filled: false, failure: null };
  let failure: string | null;
  try {
    failure = await fill(doc);
  } catch (error) {
    // The first error is the one to report: a discard that fails too must not replace it.
    await discard(doc).catch(() => undefined);
    throw error;
  }
  if (failure !== null) await discard(doc);
  return { filled: failure === null, failure };
}
