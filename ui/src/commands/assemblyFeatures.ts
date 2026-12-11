// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ExtendedFeatureParams, ExtendedFeatureType, Feature } from "../engine/types";
import { step, type CommandDef, type Getter, type Picked } from "./model";

// Promote Body and Assembly Cut: features of the displayed assembly, made while it is its own work
// part, on bodies of its components. The engine promotes and links what they need when OK is pressed.

type BodySource = { occurrence: number[]; ref?: string | string[] };

/** The bodies picked, one source for each component: a whole component among them takes every body it shows. */
function sourcesOf(picks: Picked[]): BodySource[] {
  const byPath = new Map<string, { occurrence: number[]; names: Set<string>; whole: boolean }>();
  for (const picked of picks) {
    if (picked.kind !== "componentBody") continue;
    const key = picked.occurrence.join(".");
    const held = byPath.get(key) ?? { occurrence: [...picked.occurrence], names: new Set<string>(), whole: false };
    if (picked.body === undefined) held.whole = true;
    else held.names.add(picked.body);
    byPath.set(key, held);
  }
  return [...byPath.values()].map((held) => (held.whole ? { occurrence: held.occurrence } : { occurrence: held.occurrence, ref: held.names.size === 1 ? [...held.names][0]! : [...held.names] }));
}

/** What a list of an assembly cut holds: bodies of the assembly by name, bodies of components as `{occurrence, ref}`. */
function bodiesOf(picks: Picked[]): unknown[] {
  const own = picks.flatMap((picked) => (picked.kind === "body" ? [picked.name] : []));
  const elsewhere = picks.flatMap((picked) => (picked.kind === "componentBody" ? [picked.body === undefined ? { occurrence: [...picked.occurrence] } : { occurrence: [...picked.occurrence], ref: picked.body }] : []));
  return [...new Set(own), ...elsewhere];
}

/** The commands whose features belong to the displayed assembly and take geometry of its components. */
export const ASSEMBLY_LEVEL_COMMANDS: ReadonlySet<string> = new Set(["promoteBody", "assemblyCut"]);

/** Whether a command takes geometry of components while the displayed assembly is its own work part: the Geometry Linker links into either. */
export const linksAtAssembly = (kind: string | undefined): boolean => kind !== undefined && (ASSEMBLY_LEVEL_COMMANDS.has(kind) || kind === "waveLink");

const NO_ASSEMBLY = "Display an assembly with components and keep it as the work part: these features belong to the assembly";

export const promoteBody: CommandDef = {
  kind: "promoteBody",
  title: "Promote Body",
  icon: "waveLink",
  type: [],
  assemblyLevel: true,
  ready: "Click OK or MB2: each body is copied into the assembly, shown there in place of its component's",
  defaults: () => ({}),
  blocks(state) {
    const editing = state.editing !== null;
    return [
      {
        title: "Body",
        rows: [
          step("bodies", "Select Body", "Select bodies of components, or a component in the Assembly Navigator", ["componentBody"], { multiple: true, optional: editing }),
        ],
      },
    ];
  },
  params(get: Getter) {
    if (!get.context.inAssembly || get.context.inAssembly.work.length > 0) get.refuse(NO_ASSEMBLY);
    const sources = sourcesOf(get.picks("bodies"));
    const editing = get.state.editing !== null;
    if (sources.length === 0 && !editing) get.refuse("Select the bodies to promote");
    if (editing && sources.length > 1) get.refuse("A promoted body copies bodies of one component: select bodies of one component");
    const params = { kind: "body", promote: true, ...(sources.length > 0 ? { source: editing ? sources[0] : sources } : {}) };
    return { type: "waveLink" as ExtendedFeatureType, params: params as unknown as ExtendedFeatureParams[ExtendedFeatureType] };
  },
  load() {},
};

export const assemblyCut: CommandDef = {
  kind: "assemblyCut",
  title: "Assembly Cut",
  icon: "subtract",
  type: "assemblyCut",
  assemblyLevel: true,
  ready: "Click OK or MB2: the tools are subtracted from each target in the assembly; the parts are not changed",
  defaults: () => ({}),
  blocks: () => [
    { title: "Target", rows: [step("targets", "Select Body", "Select the bodies to cut, of components or promoted", ["componentBody", "body"], { multiple: true })] },
    { title: "Tool", rows: [step("tools", "Select Body", "Select the bodies that cut, of components", ["componentBody", "body"], { multiple: true })] },
  ],
  params(get: Getter) {
    if (!get.context.inAssembly || get.context.inAssembly.work.length > 0) get.refuse(NO_ASSEMBLY);
    const targets = bodiesOf(get.picks("targets"));
    const tools = bodiesOf(get.picks("tools"));
    if (targets.length === 0) get.refuse("Select the target bodies");
    if (tools.length === 0) get.refuse("Select the tool bodies");
    const key = (value: unknown) => JSON.stringify(value);
    if (targets.some((target) => tools.some((tool) => key(tool) === key(target)))) get.refuse("A body cannot be both a target and a tool");
    return { type: "assemblyCut" as ExtendedFeatureType, params: { targets, tools } as unknown as ExtendedFeatureParams[ExtendedFeatureType] };
  },
  load(feature: Feature, load) {
    const p = feature.params as unknown as { targets?: string[]; tools?: string[] };
    for (const name of p.targets ?? []) load.add("targets", { kind: "body", name });
    for (const name of p.tools ?? []) load.add("tools", { kind: "body", name });
  },
};

/** Whether a feature is a promoted body, which Promote Body edits rather than the Geometry Linker. */
export const isPromotion = (feature: Feature): boolean => (feature.type as string) === "waveLink" && (feature.params as { promote?: boolean }).promote === true;
