// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** What dropping a file from the system's file explorer does: the extension decides, whatever the case. */
export type DropKind = "part" | "step" | "stl" | "image" | "unknown";

/** `open`: the graphics window and anywhere else; `components`: the Assembly Navigator of a displayed assembly. */
export type DropTarget = "open" | "components";

export function dropKind(name: string): DropKind {
  if (/\.mprt$/i.test(name)) return "part";
  if (/\.(step|stp|igs|iges)$/i.test(name)) return "step";
  if (/\.stl$/i.test(name)) return "stl";
  if (/\.(png|jpe?g)$/i.test(name)) return "image";
  return "unknown";
}

export interface DropStep {
  /** The place of the file among those dropped. */
  index: number;
  kind: "part" | "step" | "stl" | "component";
}

export interface DropPlan {
  /** Why nothing is done at all. */
  refused: string | null;
  steps: DropStep[];
  /** What was left out and why, one sentence each. */
  notes: string[];
}

/** Only a drag that carries files means anything here: the tabs and the navigators drag their own types. */
export const carriesFiles = (types: readonly string[]): boolean => types.includes("Files");

export const dropLabel = (target: DropTarget): string => (target === "components" ? "Add Component" : "Open");

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "without an extension";
}

/** Files taken in turn; those that cannot be taken are named, and the others still are. */
export function planDrop(names: readonly string[], target: DropTarget, sketching: boolean): DropPlan {
  if (names.length === 0) return { refused: null, steps: [], notes: [] };
  if (sketching) return { refused: `Finish or exit the sketch before ${target === "components" ? "adding a component" : "opening a file"}`, steps: [], notes: [] };
  const steps: DropStep[] = [];
  const notes: string[] = [];
  let stl = false;
  names.forEach((name, index) => {
    const kind = dropKind(name);
    if (target === "components") {
      if (kind === "part") steps.push({ index, kind: "component" });
      else notes.push(`${name} is not a part file: only a Monge3D part can be added as a component`);
    } else if (kind === "image") {
      notes.push(`${name} is an image: images cannot be opened yet`);
    } else if (kind === "unknown") {
      notes.push(`${name} cannot be opened: files ${extensionOf(name)} are not read`);
    } else if (kind === "stl" && stl) {
      notes.push(`${name} was left out: one STL file is imported at a time`);
    } else {
      if (kind === "stl") stl = true;
      steps.push({ index, kind });
    }
  });
  return { refused: null, steps, notes };
}
