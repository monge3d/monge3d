// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ExtendedFeatureParams, ExtendedFeatureType, Feature } from "../engine/types";
import { check, choice, elsewhereRef, step, type CommandDef, type Context, type ElsewhereFeature, type Getter, type Picked, type Row } from "./model";

// The Geometry Linker: geometry of another component copied into the work part as a
// `waveLink` feature. Region of Faces and Routing Object are absent; Mirror Body is made by Mirror
// Assembly and only edited here.

type Source = { occurrence: number[]; ref?: unknown };

export const LINK_TYPES: [string, string][] = [
  ["body", "Body"],
  ["face", "Face"],
  ["curve", "Composite Curve"],
  ["datum", "Datum"],
  ["sketch", "Sketch"],
  ["point", "Point"],
];

export const LINKED_LABELS: Record<string, string> = { body: "Linked Body", mirrorBody: "Linked Mirror Body", face: "Linked Face", curve: "Linked Composite Curve", sketch: "Linked Sketch", datum: "Linked Datum", point: "Linked Point" };

const STEPS: Record<string, () => Row> = {
  body: () => step("bodies", "Select Body", "Select bodies of another component, or a component in the Assembly Navigator", ["componentBody"], { multiple: true }),
  face: () => step("faces", "Select Face", "Select faces of another component", ["face"], { multiple: true }),
  curve: () => step("curves", "Select Curve", "Select edges of another component", ["edge"], { multiple: true }),
  datum: () => step("datum", "Select Datum", "Select a datum plane or axis of another component", ["planeFeature", "axisFeature"], { exactly: 1 }),
  point: () => step("point", "Select Point", "Select a vertex of another component, or the origin of its datum coordinate system", ["vertex", "csysFeature"], { exactly: 1 }),
};

const listKey = (occurrence: readonly number[], id: number) => `${occurrence.join(".")}/${id}`;

/** The types whose geometry is chosen from a list of what other components show, as it is not drawn in the assembly. */
const LISTS: Record<string, { field: string; label: string; of: (context: Context) => ElsewhereFeature[]; ref: (id: number) => unknown }> = {
  sketch: { field: "sketch", label: "Sketch", of: (context) => context.elsewhere?.sketches ?? [], ref: (id) => ({ type: "sketch", sketch: id }) },
  point: { field: "pointFeature", label: "Point Feature", of: (context) => context.elsewhere?.points ?? [], ref: (id) => ({ type: "feature", id }) },
};

/** What an edited link copies now, kept as long as nothing else is selected: `kind`, the occurrence it is in, and the sketch it copies. */
type Kept = { kind: string; to: number[] | null; listed?: string };

function keptOf(values: Record<string, string>): Kept | null {
  if (!values.kept) return null;
  try {
    return JSON.parse(values.kept) as Kept;
  } catch {
    return null;
  }
}

/**
 * Whether the dialog designates other geometry than the edited link holds. A source sent again,
 * even the same one, is linked anew: the engine forgets the timestamp of a fixed link and the copy
 * a broken one keeps.
 */
function selectsAnew(get: Getter, kind: string, kept: Kept | null): boolean {
  if (kept?.kind !== kind) return true;
  const row = STEPS[kind]?.();
  if (row?.row === "step" && get.picks(row.id).length > 0) return true;
  const list = LISTS[kind];
  return list !== undefined && get.text(list.field) !== "" && get.text(list.field) !== kept.listed;
}

function oneOccurrence(get: Getter, sources: Source[], what: string): Source[] {
  const first = sources[0]!.occurrence.join(".");
  if (sources.some((source) => source.occurrence.join(".") !== first)) get.refuse(`The ${what} selected are in several components: link each component on its own`);
  return sources;
}

const NO_ASSEMBLY = "Display an assembly with components: a link copies geometry of a component into the work part";
const OWN = "That geometry is the work part's own: a link copies geometry of another component";

function sourceOf(get: Getter, kind: string): Source | null {
  const row = STEPS[kind]?.();
  const picks = row?.row === "step" ? get.picks(row.id) : [];
  const list = LISTS[kind];
  if (picks.length === 0 && list) {
    const key = get.text(list.field);
    const found = list.of(get.context).find((each) => listKey(each.occurrence, each.id) === key);
    return found ? { occurrence: [...found.occurrence], ref: list.ref(found.id) } : null;
  }
  if (picks.length === 0) return null;
  if (kind === "body") {
    const bodies = oneOccurrence(
      get,
      picks.flatMap((picked) => (picked.kind === "componentBody" ? [{ occurrence: picked.occurrence, ref: picked.body }] : [])),
      "bodies",
    );
    // A whole component among them takes every body it shows.
    if (bodies.some((each) => each.ref === undefined)) return { occurrence: bodies[0]!.occurrence };
    const names = [...new Set(bodies.map((each) => each.ref as string))];
    return { occurrence: bodies[0]!.occurrence, ref: names.length === 1 ? names[0] : names };
  }
  const refs = picks.map((picked): Source => {
    if (picked.kind === "componentDatum") return { occurrence: [...picked.ref.occurrence], ref: picked.ref.ref };
    if (picked.kind === "face" || picked.kind === "edge" || picked.kind === "vertex") {
      const found = elsewhereRef(get.context, picked);
      if (found) return found;
    }
    return get.refuse(OWN);
  });
  oneOccurrence(get, refs, kind === "face" ? "faces" : "curves");
  const many = kind === "face" || (kind === "curve" && refs.length > 1);
  return { occurrence: refs[0]!.occurrence, ref: many ? refs.map((each) => each.ref) : refs[0]!.ref };
}

export const waveLink: CommandDef = {
  kind: "waveLink",
  title: "Geometry Linker",
  icon: "waveLink",
  type: "waveLink",
  ready: "Click OK or MB2: the geometry is copied into the work part",
  defaults: () => ({ type: "body", associative: "true" }),
  blocks(state, context) {
    const kind = state.values.type || "body";
    const kept = keptOf(state.values);
    const types = kept && !LINK_TYPES.some(([key]) => key === kept.kind) ? [...LINK_TYPES, [kept.kind, LINKED_LABELS[kept.kind]?.replace("Linked ", "") ?? kept.kind] as [string, string]] : LINK_TYPES;
    const list = LISTS[kind];
    const listed = list?.of(context) ?? [];
    const row: Row[] = [
      ...(STEPS[kind] ? [{ ...(STEPS[kind]!() as Extract<Row, { row: "step" }>), optional: kept?.kind === kind || list !== undefined }] : []),
      ...(list && listed.length > 0 ? [choice(list.field, list.label, [["", kind === "sketch" ? "Select a sketch" : "None"], ...listed.map((each): [string, string] => [listKey(each.occurrence, each.id), each.label])])] : []),
      ...(kind === "sketch" && listed.length === 0 ? [{ row: "note", text: "No sketch" } as Row] : []),
    ];
    const notes: Row[] = [];
    if (kept && kept.kind === kind && kept.to) notes.push({ row: "note", text: `Linked from ${context.elsewhere?.label(kept.to) ?? "another component"}` });
    return [
      { title: "Type", rows: [choice("type", "Type", types)] },
      { title: kind === "sketch" ? "Sketch" : (LINK_TYPES.find(([key]) => key === kind)?.[1] ?? "Object"), rows: [...row, ...notes] },
      { title: "Settings", rows: [check("associative", "Associative"), check("fixed", "Fix at Current Timestamp"), check("positionIndependent", "Make Position Independent")] },
    ];
  },
  params(get) {
    const kind = get.text("type") || "body";
    const kept = keptOf(get.state.values);
    const anew = selectsAnew(get, kind, kept);
    if (anew && !get.context.inAssembly) get.refuse(NO_ASSEMBLY);
    const source = anew ? sourceOf(get, kind) : null;
    if (!source && kept?.kind !== kind) get.refuse(kind === "sketch" ? "Select the sketch to link" : kind === "point" ? "Select a point of another component, or a point feature in the list" : "Select the geometry to link");
    const params = { kind, ...(source ? { source } : {}), associative: get.on("associative"), fixed: get.on("fixed"), positionIndependent: get.on("positionIndependent") };
    return { type: "waveLink" as ExtendedFeatureType, params: params as unknown as ExtendedFeatureParams[ExtendedFeatureType] };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as { kind?: string; associative?: boolean; fixed?: boolean; positionIndependent?: boolean; link?: { to?: number[]; ref?: { type?: string; sketch?: number; id?: number } } };
    const kind = p.kind ?? "body";
    load.set("type", kind);
    load.set("associative", p.associative !== false);
    load.set("fixed", p.fixed === true);
    load.set("positionIndependent", p.positionIndependent === true);
    const ref = p.link?.ref;
    const id = kind === "sketch" ? ref?.sketch : kind === "point" && ref?.type === "feature" ? ref.id : undefined;
    const listed = p.link?.to && typeof id === "number" ? listKey(p.link.to, id) : undefined;
    load.set("kept", JSON.stringify({ kind, to: p.link?.to ?? null, ...(listed ? { listed } : {}) }));
    if (LISTS[kind]) load.set(LISTS[kind]!.field, listed);
  },
};

/** A pick that the Assembly Navigator gives for a whole component. */
export const wholeComponent = (occurrence: readonly number[], label: string): Picked => ({ kind: "componentBody", occurrence: [...occurrence], label });

const startsWith = (long: readonly number[], short: readonly number[]) => long.length >= short.length && short.every((id, k) => long[k] === id);

/**
 * Why a component of the Assembly Navigator cannot be linked whole into the work part, as the
 * engine would refuse it, or null when it can; `work` is null while the displayed assembly is the
 * work part. The text follows the component's name.
 */
export function wholeComponentRefusal(path: readonly number[], work: { occurrence: readonly number[]; doc: number } | null, occurrences: readonly { path: readonly number[]; doc: number }[], hasBodies: boolean): string | null {
  if (!work) return hasBodies ? null : "has no bodies of its own: select a component under it";
  if (startsWith(path, work.occurrence)) return "is in the work part: a link copies geometry of another component";
  if (startsWith(work.occurrence, path)) return "holds the work part: link a component beside it";
  const doc = occurrences.find((each) => each.path.length === path.length && startsWith(each.path, path))?.doc;
  if (doc === work.doc) return "shows the part of the work part: a link copies geometry of another part";
  if (!hasBodies) return "has no bodies of its own: select a component under it";
  return null;
}
