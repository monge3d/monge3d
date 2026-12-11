// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ComponentClipboard } from "../engine/client";
import type { Target } from "./store";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** What the clipboard holds, as Paste names it. */
export function clipboardLabel(clipboard: ComponentClipboard): string {
  const { components } = clipboard;
  if (components.length === 1) {
    const only = components[0]!;
    return only.name || only.partName || `Component ${only.source}`;
  }
  return plural(components.length, "component");
}

/**
 * The components Cut and Copy take from a context menu: the first-level components selected when the one
 * clicked is among them, the one clicked alone otherwise.
 */
export function clipboardTargets(selection: readonly Target[], clicked?: number): number[] {
  const selected = selection.flatMap((target) => (target.kind === "component" && target.path.length === 1 ? [target.id] : []));
  if (clicked === undefined) return selected;
  return selected.includes(clicked) ? selected : [clicked];
}

export function copiedStatus(clipboard: ComponentClipboard, cut: { constraints: number; components: number } | null): string {
  const label = clipboardLabel(clipboard);
  const constraints = clipboard.constraints.length > 0 ? ` with ${plural(clipboard.constraints.length, "constraint")}` : "";
  if (!cut) return `${label} copied${constraints}: Paste (Ctrl+V) puts a copy where it stands`;
  const others = cut.components - clipboard.components.length;
  const patterned = others > 0 ? `, ${plural(others, "pattern instance")} deleted with it` : "";
  const back = clipboard.components.length === 1 ? "it back where it stood" : "them back where they stood";
  return `${label} cut${constraints}${patterned}: Paste (Ctrl+V) puts ${back}`;
}

export function pastedStatus(label: string, into: string | null, result: { constraints: unknown[]; dropped: unknown[] }): string {
  const where = into ? ` into ${into}` : "";
  const kept = result.constraints.length > 0 ? ` with ${plural(result.constraints.length, "constraint")}` : "";
  const dropped = result.dropped.length > 0 ? `; ${plural(result.dropped.length, "constraint")} to what was not copied left out` : "";
  return `${label} pasted${where}${kept}, where it stood${dropped}: Move places it`;
}

/** What the window is doing when Ctrl+C, Ctrl+X or Ctrl+V is pressed outside of a text field. */
export interface ClipboardKeyState {
  /** A sketch, a command, an assembly dialog or Measure is open: the keys are theirs. */
  busy: boolean;
  drawing: boolean;
  /** First-level components are selected. */
  components: boolean;
  /** Bodies of the displayed part are selected. */
  bodies: boolean;
  held: boolean;
  /** Text is selected on the page, in an information window for instance: Ctrl+C copies it. */
  textSelected: boolean;
}

/** The clipboard command a key runs; null leaves the key to the page. */
export function clipboardKey(letter: string, state: ClipboardKeyState): "copy" | "cut" | "paste" | null {
  if (state.busy || state.drawing) return null;
  if (letter === "c" && (state.components || state.bodies) && !state.textSelected) return "copy";
  if (letter === "x" && state.components) return "cut";
  if (letter === "v" && state.held) return "paste";
  return null;
}

/** Why Paste cannot put components into the displayed part; null when it can. Add Component asks the same. */
export function pasteRefusal(displayed: { drawing: boolean; components: boolean; assemblies: boolean }): string | null {
  if (displayed.drawing) return "Paste puts components into an assembly: a drawing takes its parts by Base View";
  if (!displayed.components && !displayed.assemblies) return "Paste puts components into an assembly: start Assemblies from the Application tab to make this part one";
  return null;
}

/** The document a paste made its step of undo in (the subassembly made the work part, or the displayed one), and what to select. */
export function pasteOutcome(displayed: number, pasted: { components: { id: number }[]; assembly?: number }, work: readonly number[] | null): { stepped: number; selection: Target[] } {
  const under = pasted.assembly !== undefined && work ? work : [];
  return {
    stepped: pasted.assembly ?? displayed,
    selection: pasted.components.map(({ id }) => ({ kind: "component" as const, id, path: [...under, id] })),
  };
}
