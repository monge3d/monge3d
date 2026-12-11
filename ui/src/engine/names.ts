// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EntityNames } from "./types";

/** A facet body's names as the engine sends them (`model::namesOf` with `compact`): faces `<prefix>#1` to `#N`. */
interface CompactFacetNames {
  /** Its rank in `bodies`. */
  body: number;
  prefix: string;
  /** Base64 varints, per name: a count of faces, then the first face id and the zigzag differences of the next. */
  edges: string;
  vertices: string;
}

type SentNames = EntityNames & { facets?: CompactFacetNames[] };

export function facetNamesOf(lists: string, kind: string, prefix: string, count: number): string[] {
  const binary = atob(lists);
  let at = 0;
  const next = (): number => {
    let value = 0;
    let scale = 1;
    for (;;) {
      if (at >= binary.length) throw new Error("the names of a facet body are damaged");
      const byte = binary.charCodeAt(at++);
      value += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) return value;
      scale *= 128;
    }
  };
  const names = new Array<string>(count);
  for (let k = 0; k < count; k++) {
    const size = next();
    let name = `${kind}(`;
    let number = 0;
    for (let n = 0; n < size; n++) {
      const coded = next();
      number += coded % 2 === 0 ? coded / 2 : -(coded + 1) / 2;
      name += `${n === 0 ? "" : "|"}${prefix}#${number}`;
    }
    names[k] = `${name})`;
  }
  return names;
}

/**
 * The names as every reader indexes them, by id - 1. Those of a facet body sent compact are written out
 * only when first read: a million triangles name three million entities.
 */
export function expandNames(sent: SentNames): EntityNames {
  const compact = sent.facets;
  if (!compact?.length) return sent;
  const byBody = new Map(compact.map((entry) => [entry.body, entry]));
  const build = (kind: "faces" | "edges" | "vertices"): string[] => {
    const out: string[] = [];
    let taken = 0;
    sent.bodies.forEach((body, index) => {
      const count = kind === "faces" ? body.faceCount : kind === "edges" ? body.edgeCount : body.vertexCount;
      const entry = byBody.get(index);
      if (!entry) {
        for (let k = 0; k < count; k++) out.push(sent[kind][taken++] ?? "");
      } else if (kind === "faces") {
        for (let k = 1; k <= count; k++) out.push(`${entry.prefix}#${k}`);
      } else {
        for (const name of facetNamesOf(kind === "edges" ? entry.edges : entry.vertices, kind === "edges" ? "edge" : "vertex", entry.prefix, count)) out.push(name);
      }
    });
    return out;
  };
  const names = { bodies: sent.bodies } as EntityNames;
  for (const kind of ["faces", "edges", "vertices"] as const) {
    let value: string[] | undefined;
    Object.defineProperty(names, kind, {
      enumerable: true,
      get: () => (value ??= build(kind)),
      set: (given: string[]) => {
        value = given;
      },
    });
  }
  return names;
}
