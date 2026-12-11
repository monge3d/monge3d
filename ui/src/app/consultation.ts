// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AppState, Consultation, Panel } from "./store";

/**
 * The commands that change no model, by the label their button, menu entry or Command Finder row
 * carries: the only ones offered while a sketch is held open in another window. An allow-list, so
 * that a command added later is refused there until it is listed (decision 221).
 */
export const READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  // Analysis
  "Measure",
  "Measure Body",
  "Curve Curvature",
  "Face Curvature",
  "Reflection",
  "Simple Interference",
  "Assembly Clearance",
  "Information",
  // View
  "Fit",
  "Fit All Views",
  "Restore",
  "Set to WCS",
  "Perspective",
  "Zoom",
  "Zoom In/Out",
  "Zoom and Pan",
  "Pan",
  "Rotate",
  "Snap View",
  "Orient View",
  "Named Views",
  "Trimetric",
  "Isometric",
  "Top",
  "Front",
  "Right",
  "Back",
  "Bottom",
  "Left",
  "Set Rotation Reference",
  "Clear Rotation Reference",
  "Shaded",
  "Shaded with Edges",
  "Static Wireframe",
  "Wireframe with Dim Edges",
  "Wireframe with Hidden Edges",
  "Studio",
  "Ray Traced Studio",
  "Ground Shadow",
  "Environment Background",
  "Background",
  "Background…",
  "Face Analysis",
  "Clip Section",
  "Edit Section",
  "Display WCS",
  // Windows
  "Activate",
  "Close",
  "Layout",
  "New Window",
  "Window Layout",
  "Reset Layout",
  "Switch Window",
  "Maximize",
  "Float Tab",
  "Float Tabbed Group",
  "Float All",
  "Dock to Main",
  // Help and the interface itself
  "Help",
  "Ribbon",
  "Ribbon tabs",
  "Top Border Bar",
]);

/** The dialogs that are not modelling commands and change nothing. */
export const READ_ONLY_PANELS: ReadonlySet<Panel> = new Set<Panel>(["information", "classSelection", "rayTracePreferences"]);

/** Why a command is refused while the sketch of `consultation` waits. */
export const consultationReason = (consultation: Consultation): string => `Sketch in progress in ${consultation.part}: Return to Sketch to change a model`;

/** Why the command labelled `label` cannot run in the consulted window, or null when it can. */
export function refusedInConsultation(label: string, consultation: Consultation | null): string | null {
  return consultation && !READ_ONLY_COMMANDS.has(label) ? consultationReason(consultation) : null;
}

export interface KeyPress {
  key: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

const VIEW_KEYS = new Set(["F6", "F7", "F8", "Home", "End", "F1", "Escape"]);
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]);

/** Whether a key press only looks, selects or moves between windows: the shortcuts kept while consulting. */
export function readOnlyKey({ key, ctrl, shift, alt }: KeyPress): boolean {
  const letter = key.toLowerCase();
  if (MODIFIERS.has(key) || VIEW_KEYS.has(key)) return true;
  if (ctrl && key === "Tab") return true;
  if (ctrl && alt) return ["t", "f", "r", "l"].includes(letter);
  if (ctrl && shift) return letter === "m";
  if (ctrl) return ["f", "i", "a"].includes(letter) || key === "F2";
  // Shift+F, G, B, E: the Top Selection Priority; W: the WCS shown or hidden.
  if (shift && !alt) return ["f", "g", "b", "e"].includes(letter);
  return letter === "w" && !alt;
}

/** What a click on window `target` does: open a consultation, end one, or an ordinary change of window. */
export function windowSwitch(consultation: Consultation | null, editing: boolean, target: number): "consult" | "resume" | "switch" {
  if (consultation) return target === consultation.window ? "resume" : "switch";
  return editing ? "consult" : "switch";
}

/**
 * Why closing is refused while a sketch waits: its window, or its whole part, stays open; another
 * window of its part, and every other window, may close.
 */
export function closeRefusal(consultation: Consultation | null, closing: { windows: number[]; doc: number | null }): string | null {
  if (!consultation) return null;
  return closing.windows.includes(consultation.window) || closing.doc === consultation.doc ? "Finish or exit the sketch before closing its part" : null;
}

/** What the sketch environment keeps of the interface while another window is consulted, given back as it was. */
export const SKETCH_KEPT = ["sketch", "tab", "selection", "hover", "status", "relationsOpen", "finderOpen", "navigatorTab"] as const satisfies readonly (keyof AppState)[];
export type SketchKept = Pick<AppState, (typeof SKETCH_KEPT)[number]>;

export function keptForSketch(state: AppState): SketchKept {
  return Object.fromEntries(SKETCH_KEPT.map((key) => [key, state[key]])) as SketchKept;
}

/**
 * What Copy Value puts on the clipboard for a result shown as `value`: a length with its unit, which
 * a length field of any part reads in its own units; otherwise the number alone, as an angle field
 * takes it.
 */
export function copiedValue(value: string): string {
  const length = /^\s*([+-]?\d+(?:\.\d*)?)\s*(mm|cm|in|ft)\s*$/i.exec(value);
  if (length) return `${length[1]!} ${length[2]!}`;
  return /[+-]?\d+(?:\.\d*)?(?:e[+-]?\d+)?/i.exec(value)?.[0] ?? value.trim();
}
