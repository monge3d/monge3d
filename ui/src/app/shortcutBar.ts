// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IconName } from "../panels/icons";
import type { Need } from "../panels/commandIndex";
import type { Target } from "./store";

export type ShortcutAction = "editParameters" | "editWithRollback" | "editSketch" | "suppress" | "delete" | "hide" | "objectDisplay" | "information" | "makeWorkPart" | "moveComponent" | "assemblyConstraints";

/** What a shortcut toolbar or MB3 entry does: start a command on the selection, with what the ribbon requires of the part for it, or run one of the actions the controller owns. */
export type ShortcutRun = { kind: "command"; command: string; needs?: Need } | { kind: "action"; action: ShortcutAction };

export interface ShortcutEntry {
  icon: IconName;
  label: string;
  run: ShortcutRun;
  /** The double-click action, in bold in the MB3 menu. */
  primary?: true;
  /** Why the entry cannot run, shown on a greyed button. */
  disabled?: string;
}

/** The part of a feature the toolbar needs to choose its buttons. */
export interface ShortcutFeature {
  type: string;
  suppressed: boolean;
  /** Whether a dialog reopens on it. */
  editable: boolean;
  /** Whether the feature's own objects are hidden, null when it has nothing to hide. */
  hidden?: boolean | null;
}

/** The component a target stands for, or whose plane or axis it is while the displayed part cannot refer to it. */
export interface ShortcutComponent {
  visible: boolean;
  /** Make Work Part is refused, and why: not loaded, suppressed, nested under another component. */
  notWorkable?: string;
  /** A component under another one, which acts at the first level for everything but Make Work Part. */
  nested?: boolean;
}

export interface ShortcutContext {
  feature?: ShortcutFeature | null;
  component?: ShortcutComponent | null;
  /** Whether Hide applies to the selected plane: the fixed planes and those of the work part's absolute system. */
  hideable?: boolean;
}

const command = (icon: IconName, label: string, kind: string, needs?: Need): ShortcutEntry => ({ icon, label, run: { kind: "command", command: kind, ...(needs ? { needs } : {}) } });
const action = (icon: IconName, label: string, name: ShortcutAction): ShortcutEntry => ({ icon, label, run: { kind: "action", action: name } });

const SKETCH = command("sketch", "Sketch", "createSketch");
const DATUM_PLANE = command("datumPlane", "Datum Plane", "datumPlane");
const DATUM_AXIS = command("datumAxis", "Datum Axis", "datumAxis");
const INFORMATION = action("information", "Information", "information");
const HIDE = action("suppress", "Hide", "hide");

/** The entries a datum plane feature adds to its toolbar and its MB3 menu, ahead of the feature's own. */
export function datumPlaneEntries(feature: ShortcutFeature): ShortcutEntry[] {
  return feature.type === "datumPlane" && !feature.suppressed ? [SKETCH, DATUM_PLANE] : [];
}

/** The edit entries of a feature, the double-click one marked primary: Edit Sketch for a sketch, Edit with Rollback for a feature with a dialog. */
export function editEntries(feature: ShortcutFeature): ShortcutEntry[] {
  if (feature.type === "sketch") return [{ ...action("sketch", "Edit Sketch", "editSketch"), primary: true }];
  if (!feature.editable) return [];
  return [action("dimension", "Edit Parameters", "editParameters"), { ...action("rolledBack", "Edit with Rollback", "editWithRollback"), primary: true }];
}

function featureEntries(feature: ShortcutFeature): ShortcutEntry[] {
  const entries = [...datumPlaneEntries(feature), ...editEntries(feature)];
  if (feature.type === "sketch" && !feature.suppressed) entries.push(command("extrude", "Extrude", "extrude"), command("revolve", "Revolve", "revolve", "profile"));
  if (feature.hidden === false) entries.push(HIDE);
  entries.push(action("suppressFeature", feature.suppressed ? "Unsuppress" : "Suppress", "suppress"), action("delete", "Delete", "delete"), INFORMATION);
  return entries;
}

function componentEntries(component: ShortcutComponent): ShortcutEntry[] {
  const work: ShortcutEntry = { ...action("part", "Make Work Part", "makeWorkPart"), primary: true, ...(component.notWorkable ? { disabled: component.notWorkable } : {}) };
  if (component.nested) return [work, INFORMATION];
  return [
    work,
    action("moveComponent", "Move", "moveComponent"),
    action("constraints", "Assembly Constraints", "assemblyConstraints"),
    { ...HIDE, label: component.visible ? "Hide" : "Show", icon: component.visible ? "suppress" : "show" },
    action("objectDisplay", "Edit Object Display", "objectDisplay"),
    INFORMATION,
  ];
}

/** The buttons beside a selected object, and what each starts. Empty when nothing is offered. */
export function shortcutEntries(target: Target, context: ShortcutContext = {}): ShortcutEntry[] {
  // A plane or an axis of a component the displayed part cannot refer to stands for its component.
  if (context.component) return componentEntries(context.component);
  if (target.kind === "component") return [];
  if (target.kind === "feature") return context.feature ? featureEntries(context.feature) : [];
  if (target.kind === "body") return [HIDE, action("objectDisplay", "Edit Object Display", "objectDisplay"), INFORMATION];
  if (target.kind === "face") return [SKETCH, command("shell", "Shell", "shell", "solid"), command("offsetFace", "Offset Face", "offsetFace", "solid"), INFORMATION];
  if (target.kind === "datum") return [SKETCH, DATUM_PLANE, ...(context.hideable ? [HIDE] : []), INFORMATION];
  if (target.kind === "axis") return [DATUM_PLANE, DATUM_AXIS, INFORMATION];
  if (target.kind === "edge") return [command("edgeBlend", "Edge Blend", "edgeBlend", "solid"), command("chamfer", "Chamfer", "chamfer", "solid"), INFORMATION];
  return [];
}
