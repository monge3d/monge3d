// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

export interface LoadedPart {
  doc: number;
  name: string;
  /** Whether the part's file carries the name, else the interface gave it one. */
  named: boolean;
}

export interface BaseComponent {
  id: number;
  doc: number;
  name: string;
  /** The name of its part, for a component with no name of its own. */
  partName?: string;
  loaded: boolean;
}

/** What a Base View can show: a component the drawing holds, or a loaded part that becomes one when the view is placed. */
export type BaseChoice =
  | { kind: "component"; key: string; id: number; doc: number; name: string }
  | { kind: "part"; key: string; doc: number; name: string; named: boolean };

/** The choices of the Base View dialog: the components of the drawing first, in their order, then the loaded parts that are not shown by one. */
export function baseChoices(loaded: readonly LoadedPart[], components: readonly BaseComponent[]): BaseChoice[] {
  const held = components.filter((component) => component.loaded);
  const shown = held.map((component) => component.doc);
  return [
    ...held.map((component): BaseChoice => ({ kind: "component", key: `c${component.id}`, id: component.id, doc: component.doc, name: component.name || loaded.find((part) => part.doc === component.doc)?.name || component.partName || `Component ${component.id}` })),
    ...loaded.filter((part) => !shown.includes(part.doc)).map((part): BaseChoice => ({ kind: "part", key: `p${part.doc}`, doc: part.doc, name: part.name, named: part.named })),
  ];
}

/** The choice a new Base View starts on: the last one used when still listed, else the first listed, which is the drawing's master. */
export function defaultBaseChoice(choices: readonly BaseChoice[], last: string | null): string | null {
  if (last !== null && choices.some((choice) => choice.key === last)) return last;
  return choices[0]?.key ?? null;
}

/** The `source` of the view: the occurrence path of the component, or null when the part is to be added to the drawing first. */
export function baseViewSource(choice: BaseChoice): number[] | null {
  return choice.kind === "component" ? [choice.id] : null;
}
