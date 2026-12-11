// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FeatureInfo, ImportedPmi } from "../engine/types";

/** The PMI of a file as the status line counts them. */
function pmiParts(pmi: ImportedPmi | undefined): string[] {
  const parts: string[] = [];
  if (pmi && pmi.read > 0) parts.push(`${pmi.read} PMI read`);
  if (pmi && pmi.skipped > 0) parts.push(`${pmi.skipped} PMI of the file skipped`);
  return parts;
}

/** What a STEP import made, as the status line says it: the bodies, then what the engine left out or made solid. */
export function importStatus(
  name: string,
  info: Pick<FeatureInfo, "bodies" | "leftOpen" | "madeSolid" | "healed">,
  structureNotRead?: string,
  warnings: readonly string[] = [],
  pmi?: ImportedPmi,
): string {
  const bodies = info.bodies?.length ?? 1;
  const parts = [`${name} imported as ${bodies === 1 ? "a body" : `${bodies} bodies`}`];
  if (structureNotRead) parts.push(`its assembly structure could not be read (${structureNotRead}), so each solid is a body of this part`);
  const open = info.leftOpen ?? 0;
  const made = info.madeSolid ?? 0;
  if (open > 0) parts.push(`${open} open sheet${open === 1 ? "" : "s"} left out`);
  if (made > 0) parts.push(`${made} closed shell${made === 1 ? "" : "s"} made solid`);
  const healed = info.healed ?? 0;
  if (healed > 0) parts.push(`${healed} invalid solid${healed === 1 ? "" : "s"} repaired`);
  if (warnings.length > 0) parts.push(`${warnings.length} colour${warnings.length === 1 ? "" : "s"} of the file not kept`);
  parts.push(...pmiParts(pmi));
  return parts.join("; ");
}

/** What a STEP import that held an assembly opened: its distinct parts, the components that place them, what was left out. */
export function assemblyImportStatus(name: string, counts: { parts: number; assemblies: number; empty: number }, components: number, pmi?: ImportedPmi): string {
  const plural = (count: number, word: string, words = `${word}s`) => `${count} ${count === 1 ? word : words}`;
  const parts = [`${name} opened as an assembly of ${plural(counts.parts, "part")} placed by ${plural(components, "component")}`];
  if (counts.assemblies > 1) parts.push(plural(counts.assemblies - 1, "subassembly", "subassemblies"));
  if (counts.empty > 0) parts.push(`${plural(counts.empty, "product")} without a solid left out`);
  parts.push(...pmiParts(pmi));
  return parts.join("; ");
}

/** The largest request the engine takes (256 MB, `maxRequestBytes` of the bridge), less room for what wraps the file. */
export const MAX_IMPORT_BYTES = 255 * 1024 * 1024;

/** The bytes a file's text takes in its request: JSON escapes quotes, backslashes and control characters. */
export function encodedSize(content: string): number {
  return new TextEncoder().encode(JSON.stringify(content)).length;
}

/** Why a file whose request takes that many bytes is not imported, or null when it can be. */
export function importTooLarge(name: string, bytes: number): string | null {
  if (bytes <= MAX_IMPORT_BYTES) return null;
  const mb = (value: number) => Math.round(value / 1024 / 1024);
  return `${name} could not be imported. The file takes ${mb(bytes)} MB to send to the modelling engine; at most ${mb(MAX_IMPORT_BYTES)} MB can be imported.`;
}
