// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnnotationKind, AnnotationReassociation, DimensionReference, DrawingState, StoredLeader, Vec2 } from "../engine/types";
import { referenceOf, type CurvePick } from "./dimension";
import { centrePick, centreReference, isCentreKind } from "./annotations/centerlines";
import { isHatchKind, KIND_TITLES, leaderOf } from "./annotations/annotation";

/**
 * A retained annotation is drawn in a colour, style and width of its own, which the inventory does not
 * name: this purple stands apart from the black ink, the orange of selection and the blue of
 * preselection and previews. The engine writes retained items in it in the exports too.
 */
export const RETAINED = "#9333ea";

/** What a reassociation replaces: the references of a dimension or a centre line, the leaders of an annotation, the boundary of a hatch. */
export type ReassociateMode = "references" | "leaders" | "boundary";

const LEADER_KINDS: readonly AnnotationKind[] = ["note", "featureControlFrame", "datumFeature", "datumTarget", "surfaceFinish", "weld", "balloon", "holeCallout"];

/** What of an annotation can be reassociated; null for the tables and a frame attached to a dimension, which the engine refuses. */
export function reassociableMode(kind: AnnotationKind, attached = false): ReassociateMode | null {
  if (isCentreKind(kind)) return "references";
  if (isHatchKind(kind)) return "boundary";
  if (kind === "featureControlFrame" && attached) return null;
  return LEADER_KINDS.includes(kind) ? "leaders" : null;
}

/** One entry of the dialog: what it asks for, and why it cannot be replaced when it cannot. */
export interface ReassociateSlot {
  label: string;
  /** A point (an end or a centre), a whole curve, an object as a leader takes it, or a point inside a region. */
  wants: "point" | "curve" | "leader" | "region";
  /** A leader ending on a point of the sheet follows nothing and cannot be reassociated. */
  locked?: string;
}

/** The new object of a slot: the curve picked, or for a boundary the point clicked inside the region. */
export interface SlotPick {
  pick: CurvePick | null;
  at: Vec2;
}

/** Reassociate of a retained dimension or annotation: each slot kept until a new object is picked for it. */
export interface ReassociateCommand {
  kind: "reassociate";
  target: "dimension" | "annotation";
  id: number;
  /** The annotation's kind; absent for a dimension. */
  annotation?: AnnotationKind;
  mode: ReassociateMode;
  slots: ReassociateSlot[];
  picks: (SlotPick | null)[];
  /** The slot the next pick goes to; -1 when every slot is locked. */
  active: number;
  error: string;
  /** The view of the item: new objects are picked there only. */
  view?: number;
}

const firstOpen = (slots: readonly ReassociateSlot[], from = 0): number => {
  for (let step = 0; step < slots.length; step++) {
    const index = (from + step) % slots.length;
    if (!slots[index]?.locked) return index;
  }
  return -1;
};

const referenceSlots = (references: readonly DimensionReference[]): ReassociateSlot[] =>
  references.map((reference, index) => ({ label: `Reference ${index + 1}`, wants: reference.point ? "point" : "curve" }));

const leaderSlots = (leaders: readonly StoredLeader[]): ReassociateSlot[] =>
  leaders.map((leader, index) => ({ label: `Leader ${index + 1}`, wants: "leader", ...("point" in leader ? { locked: "Ends on a point of the sheet" } : {}) }));

function command(target: ReassociateCommand["target"], id: number, mode: ReassociateMode, slots: ReassociateSlot[], view: number | undefined, annotation?: AnnotationKind): ReassociateCommand | string {
  if (slots.length === 0) return "Nothing to reassociate: it has no reference";
  const active = firstOpen(slots);
  if (active < 0) return "Nothing to reassociate: its leaders end on points of the sheet";
  return { kind: "reassociate", target, id, ...(annotation ? { annotation } : {}), ...(view !== undefined ? { view } : {}), mode, slots, picks: slots.map(() => null), active, error: "" };
}

/** The command for a dimension or an annotation as the drawing stores it, or why it cannot be reassociated. */
export function startReassociate(drawing: Pick<DrawingState, "dimensions" | "annotations">, target: ReassociateCommand["target"], id: number): ReassociateCommand | string {
  if (target === "dimension") {
    const stored = drawing.dimensions?.find((each) => each.id === id);
    if (!stored) return "The dimension is gone";
    return command("dimension", id, "references", referenceSlots(stored.references ?? []), stored.view);
  }
  const stored = drawing.annotations?.find((each) => each.id === id);
  if (!stored) return "The annotation is gone";
  const mode = reassociableMode(stored.kind, stored.attach !== undefined);
  if (mode === null) return `A ${KIND_TITLES[stored.kind].toLowerCase()} cannot be reassociated`;
  if (mode === "boundary") return command("annotation", id, mode, [{ label: "Boundary", wants: "region" }], stored.view, stored.kind);
  return command("annotation", id, mode, mode === "leaders" ? leaderSlots(stored.leaders ?? []) : referenceSlots(stored.references ?? []), stored.view, stored.kind);
}

/** The title of the dialog: Reassociate and what it acts on. */
export const reassociateTitle = (command: Pick<ReassociateCommand, "target" | "annotation">): string =>
  `Reassociate ${command.target === "dimension" || !command.annotation ? "Dimension" : KIND_TITLES[command.annotation]}`;

/** The pick a slot takes from what the cursor designates: a whole curve drops the end or centre snapped to; a point needs one. */
export function slotPick(slot: ReassociateSlot | undefined, pick: CurvePick | null): CurvePick | null {
  if (!slot || slot.locked || slot.wants === "region" || !pick) return null;
  if (slot.wants === "curve") return { ...pick, snap: null };
  if (slot.wants === "point") return pick.snap ? pick : null;
  return pick;
}

/** A click while the command runs: the pick goes to the active slot, the next open slot becomes active. */
export function withPick(command: ReassociateCommand, pick: CurvePick | null, at: Vec2): ReassociateCommand {
  const slot = command.slots[command.active];
  if (!slot) return command;
  if (slot.wants === "region") return { ...command, picks: [{ pick: null, at }], error: "" };
  const taken = slotPick(slot, pick);
  if (!taken) return { ...command, error: slot.wants === "point" ? `${slot.label} is a point: select an end or a centre of a curve` : "Select a curve of a view" };
  if (command.view !== undefined && taken.view !== command.view) return { ...command, error: `Select in the view of the ${command.target}` };
  if (command.mode === "references" && command.annotation && isCentreKind(command.annotation)) {
    const problem = centrePick(command.annotation, [], taken);
    if (typeof problem === "string") return { ...command, error: problem };
  }
  const picks = command.picks.map((each, index) => (index === command.active ? { pick: taken, at } : each));
  const next = firstOpen(command.slots, command.active + 1);
  return { ...command, picks, active: next < 0 ? command.active : next, error: "" };
}

/** A row clicked: its slot takes the next pick. */
export const selectSlot = (command: ReassociateCommand, index: number): ReassociateCommand =>
  command.slots[index] && !command.slots[index].locked ? { ...command, active: index, error: "" } : command;

/** Keep: the slot goes back to what the item has. */
export const keepSlot = (command: ReassociateCommand, index: number): ReassociateCommand => ({ ...command, picks: command.picks.map((each, at) => (at === index ? null : each)), error: "" });

/** How the dialog names a pick, as the dimension dialogs do: what was picked and in which view. */
export function pickLabel(pick: SlotPick | null, viewName: (view: number) => string = () => ""): string {
  if (!pick) return "Kept";
  if (!pick.pick) return `Point (${pick.at[0].toFixed(1)}, ${pick.at[1].toFixed(1)})`;
  const { curve, snap, view } = pick.pick;
  const what = snap ? (snap.kind === "center" ? "Centre" : "End point") : curve.type === "circle" ? (curve.endAngle - curve.startAngle >= 360 ? "Circle" : "Arc") : curve.type === "line" ? "Line" : "Curve";
  const name = viewName(view);
  return name ? `${what} in ${name}` : what;
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

/** What OK sends, or what is missing. */
export function reassociateRequest(command: ReassociateCommand): { dimension: (DimensionReference | null)[] } | { annotation: AnnotationReassociation } | { error: string } {
  if (command.picks.every((each) => each === null)) return { error: command.mode === "boundary" ? "Click inside the region the boundary is to follow" : "Select a new object for at least one entry" };
  if (command.target === "dimension") return { dimension: command.picks.map((each) => (each?.pick ? referenceOf(each.pick) : null)) };
  if (command.mode === "boundary") {
    const at = command.picks[0]!.at;
    return { annotation: { boundary: { point: [round(at[0]), round(at[1])] } } };
  }
  if (command.mode === "leaders") return { annotation: { leaders: command.picks.map((each) => (each?.pick ? leaderOf(each.pick) : null)) } };
  const kind = command.annotation;
  return { annotation: { references: command.picks.map((each) => (each?.pick ? (kind && isCentreKind(kind) ? centreReference(kind, each.pick) : referenceOf(each.pick)) : null)) } };
}
