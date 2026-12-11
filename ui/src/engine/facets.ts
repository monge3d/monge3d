// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readMesh } from "./client";
import type { EntityNames, Mesh } from "./types";
import { isMarker } from "./markers";
import { expandNames } from "./names";
import { Reader } from "./wire";

/** The faceted representation of a part saved with it, as the engine writes it (`model::facets::write`). */
export interface SavedFacets {
  model: string;
  /** The engine that made them, as `doc.facets` gives its own. */
  engine: string;
  tolerance: [number, number, number];
  mesh: Mesh;
  names: EntityNames;
}

/** The 64-bit FNV-1a hash of an ASCII text, as 16 hexadecimal digits, worked in 16-bit limbs. */
export function fnv1a64(text: string): string {
  let h0 = 0x2325;
  let h1 = 0x8422;
  let h2 = 0x9ce4;
  let h3 = 0xcbf2;
  for (let k = 0; k < text.length; k++) {
    h0 ^= text.charCodeAt(k) & 0xff;
    // Times 2^40 + 0x1b3, modulo 2^64.
    const a0 = h0 * 0x1b3;
    let a1 = h1 * 0x1b3;
    let a2 = h2 * 0x1b3 + (h0 << 8);
    let a3 = h3 * 0x1b3 + (h1 << 8);
    a1 += a0 >>> 16;
    a2 += a1 >>> 16;
    a3 += a2 >>> 16;
    h0 = a0 & 0xffff;
    h1 = a1 & 0xffff;
    h2 = a2 & 0xffff;
    h3 = a3 & 0xffff;
  }
  return [h3, h2, h1, h0].map((limb) => limb.toString(16).padStart(4, "0")).join("");
}

function bytesOfBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let k = 0; k < binary.length; k++) bytes[k] = binary.charCodeAt(k);
  return bytes;
}

/** What the engine checks in `holdsTogether`: a consistent text from a faulty writer must not reach the GPU. */
function holdsTogether(mesh: Mesh): boolean {
  const vertices = mesh.positions.length / 3;
  if (mesh.positions.length % 3 !== 0 || mesh.normals.length !== mesh.positions.length || mesh.indices.length % 3 !== 0 || mesh.faceRanges.length % 3 !== 0 || mesh.edgeRanges.length % 3 !== 0 || mesh.edgePositions.length % 3 !== 0 || mesh.bodyRanges.length % 4 !== 0) return false;
  for (const index of mesh.indices) if (index >= vertices) return false;
  for (let k = 0; k < mesh.faceRanges.length; k += 3) if (mesh.faceRanges[k + 1]! + mesh.faceRanges[k + 2]! > mesh.indices.length) return false;
  for (let k = 0; k < mesh.edgeRanges.length; k += 3) if (mesh.edgeRanges[k + 1]! + mesh.edgeRanges[k + 2]! > mesh.edgePositions.length / 3) return false;
  return true;
}

/** The facets a text holds; null when it is of another format, altered, cut, or its mesh does not hold together. */
export function readFacets(text: string): SavedFacets | null {
  const lines: string[] = [];
  let at = 0;
  for (let k = 0; k < 3; k++) {
    const end = text.indexOf("\n", at);
    if (end < 0) return null;
    lines.push(text.slice(at, end));
    at = end + 1;
  }
  const body = text.slice(at);
  if (!isMarker(lines[0], "facets 1") || fnv1a64(body) !== lines[2]) return null;
  try {
    const header = JSON.parse(lines[1]!) as { model: string; engine?: string; tolerance: [number, number, number] };
    const reader = new Reader(bytesOfBase64(body).buffer as ArrayBuffer);
    const mesh = readMesh(reader);
    const names = JSON.parse(reader.string()) as EntityNames;
    if (!holdsTogether(mesh) || typeof names !== "object" || names === null) return null;
    return { model: header.model, engine: header.engine ?? "", tolerance: header.tolerance, mesh, names: expandNames(names) };
  } catch {
    return null;
  }
}
