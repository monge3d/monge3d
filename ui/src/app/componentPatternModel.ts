// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyRef, ComponentPattern, ComponentPatternDirection, ComponentPatternInput, ComponentPatternLayout, Value, Vec3 } from "../engine/types";
import { AXIS_CHOICES, axisVector, refOf, type AssemblyPickRef, type AxisChoice } from "./assemblyModel";

export type Spacing = "countAndPitch" | "countAndSpan";

export interface PatternDirectionRow {
  vector: AxisChoice;
  /** A face, an edge or a datum picked; it takes the place of `vector`. */
  ref: AssemblyPickRef | null;
  /** The direction of the pattern edited, sent back as stored until another is chosen. */
  kept: Vec3 | AssemblyRef | null;
  reverse: boolean;
  spacing: Spacing;
  count: string;
  pitch: string;
  span: string;
}

export interface PatternAxis {
  vector: AxisChoice;
  ref: AssemblyPickRef | null;
  /** An axis of an occurrence, as stored: sent back until another is chosen. */
  kept: AssemblyRef | null;
  /** A stored direction in the assembly that the Vector list does not hold; it turns about `point`. */
  custom: Vec3 | null;
  point: [string, string, string];
}

export interface ReferenceFeatureChoice {
  occurrence: number[];
  feature: number;
  label: string;
}

export type PatternStep = "component" | "direction1" | "direction2" | "axis";

export interface ComponentPatternDialog {
  kind: "componentPattern";
  /** The pattern edited; null for a new one. */
  pattern: number | null;
  seed: number | null;
  /** The pattern carried whole, the seed being one of its components; null for the seed alone, absent for the default of `defaultCarry`. */
  of?: number | null;
  layout: ComponentPatternLayout;
  step: PatternStep;
  direction1: PatternDirectionRow;
  useDirection2: boolean;
  direction2: PatternDirectionRow;
  axis: PatternAxis;
  angular: { spacing: Spacing; count: string; pitch: string; span: string };
  reference: ReferenceFeatureChoice | null;
  error: string;
}

export const PATTERN_LAYOUTS: [ComponentPatternLayout, string][] = [
  ["linear", "Linear"],
  ["circular", "Circular"],
  ["reference", "Reference"],
];

export const PATTERN_FEATURE_TYPES = ["pattern", "patternGeometry", "patternFace"];

const row = (vector: AxisChoice, count: string, pitch: string): PatternDirectionRow => ({ vector, ref: null, kept: null, reverse: false, spacing: "countAndPitch", count, pitch, span: "" });

/** What the members of a pattern are read from: a mirror (`layout` mirror) counts its copies alone. */
export interface PatternMembership {
  id: number;
  layout: string;
  seed?: number | readonly number[];
  of?: number;
  instances: readonly { component: number }[];
}

/** What a pattern repeats when another carries it whole: its seed, or the pattern it carries, and its instances, as the engine reads them. */
export function patternMembers(patterns: readonly PatternMembership[], id: number, depth = 0): number[] {
  const pattern = patterns.find((each) => each.id === id);
  if (!pattern || depth > patterns.length) return [];
  const own = pattern.instances.map((instance) => instance.component);
  if (pattern.layout === "mirror") return own;
  const first = pattern.of !== undefined ? patternMembers(patterns, pattern.of, depth + 1) : typeof pattern.seed === "number" ? [pattern.seed] : [];
  return [...first, ...own];
}

/** The patterns a component belongs to, in the order they were made: those a new pattern or a mirror may carry whole. */
export const patternsHolding = <P extends PatternMembership>(patterns: readonly P[], component: number): P[] => patterns.filter((pattern) => patternMembers(patterns, pattern.id).includes(component));

/** What a deletion takes, as the engine answers it for each of the two choices of the confirmation. */
export interface PatternRemoval {
  deleted: readonly number[];
  kept: readonly number[];
  patterns: readonly number[];
}

const counted = (count: number) => `${count} component${count === 1 ? "" : "s"}`;

/** The lines of the delete confirmation: what each button takes, `label` naming a pattern. */
export function removalLines(id: number, deleting: PatternRemoval, keeping: PatternRemoval, label: (pattern: number) => string): string[] {
  const line = (button: string, removal: PatternRemoval) => {
    const parts = [
      ...removal.patterns.filter((each) => each !== id).map((each) => `deletes ${label(each)}`),
      ...(removal.deleted.length > 0 ? [`deletes ${counted(removal.deleted.length)}`] : []),
      ...(removal.kept.length > 0 ? [`keeps ${counted(removal.kept.length)} where they are`] : []),
    ];
    return `${button} ${parts.length > 0 ? parts.join(", ") : "deletes nothing else"}`;
  };
  return [line("Delete Instances", deleting), line("Keep Instances", keeping)];
}

/**
 * The pattern carried by default: for an instance, the latest pattern holding it that carries the pattern it
 * is an instance of, in turn, so the row it stands in; none for a component of no pattern or for the original
 * of a pattern, which stands for itself as it did before it was patterned.
 */
export function defaultCarry(patterns: readonly PatternMembership[], component: number): number | null {
  const owner = patterns.find((pattern) => pattern.instances.some((instance) => instance.component === component));
  if (!owner) return null;
  const carries = (pattern: PatternMembership | undefined, depth = 0): boolean =>
    pattern !== undefined && depth <= patterns.length && (pattern.id === owner.id || (pattern.of !== undefined && carries(patterns.find((each) => each.id === pattern.of), depth + 1)));
  return patternsHolding(patterns, component).filter((pattern) => carries(pattern)).at(-1)?.id ?? owner.id;
}

/**
 * The rows of Mirror Setup another row brings, by component, with the component of that row, as the engine reads
 * `carry`: a pattern held whole by another carried is dropped, and a component of a carried pattern is mirrored
 * with it, whatever its own row says.
 */
export function mirrorBrought(components: readonly number[], carry: Readonly<Record<number, number>>, patterns: readonly PatternMembership[], excluded: (component: number) => boolean = () => false): Record<number, number> {
  const carried: { pattern: number; from: number; members: Set<number> }[] = [];
  for (const component of components) {
    const pattern = carry[component];
    if (pattern === undefined || excluded(component) || carried.some((each) => each.pattern === pattern)) continue;
    carried.push({ pattern, from: component, members: new Set(patternMembers(patterns, pattern)) });
  }
  const within = (mine: Set<number>, theirs: Set<number>) => [...mine].every((member) => theirs.has(member));
  const kept = carried.filter((mine, k) => !carried.some((theirs, other) => other !== k && within(mine.members, theirs.members) && (theirs.members.size > mine.members.size || other < k)));
  const brought: Record<number, number> = {};
  for (const component of components) {
    if (kept.some((each) => each.from === component)) continue;
    const by = kept.find((each) => each.members.has(component));
    if (by) brought[component] = by.from;
  }
  return brought;
}

/** The pattern the dialog carries whole, or null for its seed alone. */
export function carriedPattern(dialog: Pick<ComponentPatternDialog, "seed" | "of" | "pattern">, patterns: readonly PatternMembership[]): number | null {
  if (dialog.seed === null) return null;
  if (dialog.of !== undefined) return dialog.of;
  // A pattern edited carries only what was made before it.
  return defaultCarry(dialog.pattern === null ? patterns : patterns.filter((each) => each.id < dialog.pattern!), dialog.seed);
}

export function newPatternDialog(seed: number | null): ComponentPatternDialog {
  return {
    kind: "componentPattern",
    pattern: null,
    seed,
    layout: "linear",
    step: seed === null ? "component" : "direction1",
    direction1: row("+X", "3", "50"),
    useDirection2: false,
    direction2: row("+Y", "2", "50"),
    axis: { vector: "+Z", ref: null, kept: null, custom: null, point: ["0", "0", "0"] },
    angular: { spacing: "countAndSpan", count: "4", pitch: "90", span: "360" },
    reference: null,
    error: "",
  };
}

const text = (value: Value | undefined): string => (value === undefined ? "" : String(value));

const isVec3 = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((each) => typeof each === "number");

/** An axis of the list whose vector is `direction`, if there is one. */
function axisChoiceOf(direction: Vec3): AxisChoice | null {
  return AXIS_CHOICES.find(([choice]) => axisVector(choice).every((value, k) => Math.abs(value - direction[k]!) < 1e-9))?.[0] ?? null;
}

function withoutReverse(direction: AssemblyRef & { reverse?: boolean }): AssemblyRef {
  const ref: AssemblyRef & { reverse?: boolean } = { ...direction };
  delete ref.reverse;
  return ref;
}

function rowOf(stored: ComponentPatternDirection | undefined, fallback: PatternDirectionRow): PatternDirectionRow {
  if (!stored) return fallback;
  const direction = stored.direction as Vec3 | (AssemblyRef & { reverse?: boolean });
  const choice = isVec3(direction) ? axisChoiceOf(direction) : null;
  return {
    vector: choice ?? fallback.vector,
    ref: null,
    kept: choice ? null : isVec3(direction) ? direction : withoutReverse(direction),
    reverse: !isVec3(direction) && Boolean(direction.reverse),
    spacing: stored.spacing ?? "countAndPitch",
    count: text(stored.count),
    pitch: text(stored.pitch),
    span: text(stored.span),
  };
}

/** The dialog that edits a stored pattern: what is not changed is sent back as it is stored. */
export function patternDialogOf(pattern: ComponentPattern): ComponentPatternDialog {
  const base = newPatternDialog(typeof pattern.seed === "number" ? pattern.seed : null);
  const axis = pattern.axis as AssemblyRef | { point?: Vec3; direction: Vec3 } | undefined;
  const plainAxis = axis && "direction" in axis && isVec3(axis.direction) && !("occurrence" in axis) ? (axis as { point?: Vec3; direction: Vec3 }) : null;
  const axisChoice = plainAxis ? axisChoiceOf(plainAxis.direction) : null;
  return {
    ...base,
    pattern: pattern.id,
    of: pattern.of ?? null,
    layout: pattern.layout === "mirror" ? "linear" : pattern.layout,
    step: "component",
    direction1: rowOf(pattern.direction1, base.direction1),
    useDirection2: pattern.direction2 !== undefined,
    direction2: rowOf(pattern.direction2, base.direction2),
    axis: {
      vector: axisChoice ?? base.axis.vector,
      ref: null,
      kept: axis && !plainAxis ? (axis as AssemblyRef) : null,
      custom: plainAxis && !axisChoice ? plainAxis.direction : null,
      point: plainAxis?.point ? (plainAxis.point.map(String) as [string, string, string]) : base.axis.point,
    },
    angular: pattern.angular ? { spacing: pattern.angular.spacing ?? "countAndPitch", count: text(pattern.angular.count), pitch: text(pattern.angular.pitch), span: text(pattern.angular.span) } : base.angular,
    reference: pattern.reference ? { occurrence: [...pattern.reference.occurrence], feature: pattern.reference.feature, label: `Feature ${pattern.reference.feature}` } : null,
  };
}

/** A number typed, or an expression of the assembly kept as text; null when nothing is typed. */
export function valueOf(typed: string): Value | null {
  const trimmed = typed.trim();
  if (trimmed === "") return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : trimmed;
}

function directionOf(direction: PatternDirectionRow, name: string): ComponentPatternDirection | string {
  const count = valueOf(direction.count);
  if (count === null) return `Type the Count of ${name}`;
  const amount = valueOf(direction.spacing === "countAndPitch" ? direction.pitch : direction.span);
  if (amount === null) return `Type the ${direction.spacing === "countAndPitch" ? "Pitch Distance" : "Span Distance"} of ${name}`;
  const flipped = (vector: Vec3): Vec3 => (direction.reverse ? (vector.map((value) => -value + 0) as Vec3) : vector);
  const chosen: Vec3 | AssemblyRef = direction.ref ? refOf(direction.ref) : (direction.kept ?? axisVector(direction.vector));
  const along = isVec3(chosen) ? flipped(chosen) : direction.reverse ? ({ ...chosen, reverse: true } as unknown as AssemblyRef) : chosen;
  return { direction: along, count, spacing: direction.spacing, ...(direction.spacing === "countAndPitch" ? { pitch: amount } : { span: amount }) };
}

type Optional = "direction1" | "direction2" | "axis" | "angular" | "reference" | "of";
/** The fields of a pattern, null for those to take away. */
export type PatternFields = Omit<ComponentPatternInput, Optional> & { [K in Optional]: NonNullable<ComponentPatternInput[K]> | null };

/**
 * What OK sends: the fields of the layout chosen, and null for every field of the others so that an
 * edit that changes the layout, or turns Use Direction 2 off, leaves nothing behind. A string says
 * what is missing.
 */
export function patternInputOf(dialog: ComponentPatternDialog, patterns: readonly PatternMembership[] = []): PatternFields | string {
  if (dialog.seed === null) return "Select the Component to Pattern";
  const cleared = { direction1: null, direction2: null, axis: null, angular: null, reference: null, of: carriedPattern(dialog, patterns) };
  if (dialog.layout === "linear") {
    const first = directionOf(dialog.direction1, "Direction 1");
    if (typeof first === "string") return first;
    const second = dialog.useDirection2 ? directionOf(dialog.direction2, "Direction 2") : null;
    if (typeof second === "string") return second;
    return { ...cleared, seed: dialog.seed, layout: "linear", direction1: first, direction2: second };
  }
  if (dialog.layout === "circular") {
    const count = valueOf(dialog.angular.count);
    if (count === null) return "Type the Count";
    const amount = valueOf(dialog.angular.spacing === "countAndPitch" ? dialog.angular.pitch : dialog.angular.span);
    if (amount === null) return `Type the ${dialog.angular.spacing === "countAndPitch" ? "Pitch Angle" : "Span Angle"}`;
    let axis: ComponentPatternInput["axis"];
    if (dialog.axis.ref) axis = refOf(dialog.axis.ref);
    else if (dialog.axis.kept) axis = dialog.axis.kept;
    else {
      const point = dialog.axis.point.map((each) => Number(each.trim() || "0"));
      if (point.some((each) => !Number.isFinite(each))) return "Type the point of the Rotation Axis as three numbers";
      axis = { point: point as Vec3, direction: dialog.axis.custom ?? axisVector(dialog.axis.vector) };
    }
    return { ...cleared, seed: dialog.seed, layout: "circular", axis, angular: { count, spacing: dialog.angular.spacing, ...(dialog.angular.spacing === "countAndPitch" ? { pitch: amount } : { span: amount }) } };
  }
  if (!dialog.reference) return "Select the pattern feature the components follow";
  return { ...cleared, seed: dialog.seed, layout: "reference", reference: { occurrence: dialog.reference.occurrence, feature: dialog.reference.feature } };
}

/** The name of a pattern in the Assembly Navigator: its layout, what it repeats and how many places it fills. */
export function patternTitle(pattern: Pick<ComponentPattern, "layout" | "components" | "of">, seed: string, patterns: readonly ComponentPattern[] = [], depth = 0): string {
  if (pattern.layout === "mirror") return `Mirror of ${pattern.components.length} component${pattern.components.length === 1 ? "" : "s"}`;
  const layout = PATTERN_LAYOUTS.find(([value]) => value === pattern.layout)?.[1] ?? pattern.layout;
  const carried = pattern.of !== undefined && depth <= patterns.length ? patterns.find((each) => each.id === pattern.of) : undefined;
  if (!carried) return `${layout} Pattern of ${seed} x ${pattern.components.length + 1}`;
  const members = Math.max(1, patternMembers(patterns, carried.id).length);
  return `${layout} Pattern of [${patternTitle(carried, seed, patterns, depth + 1)}] x ${Math.round(pattern.components.length / members) + 1}`;
}
