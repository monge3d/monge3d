// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { brokenFormula } from "../app/assemblyModel";
import type { ComponentClipboard, EngineClient } from "../engine/client";
import type {
  Arrangement,
  AssemblyComponent,
  AssemblyRef,
  Explosion,
  Frame,
  InterpartLink,
  NewComponentOptions,
  PlacedComponent,
  PlacementInput,
  ReferenceSet,
  ReferenceSetMembers,
  Vec3,
  WaveLinkKind,
} from "../engine/types";

/** A component of the current part by its id, or a nested one by the path of ids down to it. */
export type ComponentRef = number | number[];

/** What a component keeps about how it joins its assembly. */
export interface JournalComponentProperties {
  id: number;
  /** model, entire, empty, or the name of a reference set of its part. */
  referenceSet: string;
  individuallyPositioned: boolean;
  /** The arrangement of its part a subassembly shows, when it is not the part's default. */
  arrangement?: number;
  referenceOnly: boolean;
  nonSectioned: boolean;
}

export interface ComponentPropertyChanges {
  /** model, entire (or entirePart), empty, maintain (keep the current one), or a reference set of its part by name or id. */
  referenceSet?: string | number;
  /** Placed and suppressed by each arrangement of the assembly rather than once for all. */
  individuallyPositioned?: boolean;
  /** The arrangement of the component's part a subassembly shows, by id or name; null for the part's default. */
  arrangement?: number | string | null;
  /** Left out of parts lists. */
  referenceOnly?: boolean;
  /** Drawn whole in section views. */
  nonSectioned?: boolean;
}

export interface JournalReferenceSets {
  sets: ReferenceSet[];
  /** The id of the current set; null when none is. */
  current: number | null;
  /** What Model leaves out of the part. */
  model: { bodiesOut: string[]; componentsOut: number[] };
}

export interface ReferenceSetInput extends ReferenceSetMembers {
  name?: string;
  /** New components of the part join the set. */
  autoComponents?: boolean;
}

export interface ReferenceSetEdit extends ReferenceSetInput {
  add?: ReferenceSetMembers;
  remove?: ReferenceSetMembers;
}

export interface JournalArrangements {
  arrangements: Arrangement[];
  /** The id of the one in use, and of the one a part opens with. */
  active: number;
  default: number;
}

export interface NewComponentInput extends Pick<NewComponentOptions, "name" | "componentName" | "origin" | "referenceSet" | "deleteOriginal"> {
  /** Bodies of the current assembly moved into the new part without their history, by name. */
  bodies?: string[];
  transform?: PlacementInput;
}

export interface NewComponentOutcome {
  /** The component's id in the current part. */
  id: number;
  /** The document of its new part, for `usePart`. */
  doc: number;
  part: string;
  /** The copies of the bodies in the new part. */
  features: number[];
  /** The feature of the assembly that took the originals out; 0 when none did. */
  deleted: number;
}

export interface UniqueOutcome {
  parts: { doc: number; part: string; name: string; components: number[] }[];
}

export interface PastedComponents {
  components: { source: number; id: number }[];
  constraints: { source: number; id: number }[];
  /** Constraints that could not come along. */
  dropped: number[];
}

export interface GeometryLink {
  kind: WaveLinkKind;
  /** The geometry to copy: `{ occurrence: [id], ref }` with `ref` a body, face, edge or datum name as the part of that component names it; without `ref`, the whole component. */
  source: AssemblyRef;
  /** `mirrorBody`: a planar face or datum plane of a component, or a frame. */
  plane?: AssemblyRef | { type: "frame"; frame: Frame };
  /** Follows the source as it was up to the first feature made after the link. */
  fixed?: boolean;
  /** False makes the link a plain copy. */
  associative?: boolean;
  /** In the coordinates of the source part rather than where it stands relative to this one. */
  positionIndependent?: boolean;
  /** Promote Body: the bodies of a component shown by the assembly itself; only without `into`. */
  promote?: boolean;
  /** The component whose part receives the link, as Geometry Linker does in a work part; without it the link is made in the current assembly. */
  into?: ComponentRef;
}

export type LinkChoice = { feature: number } | { expression: string };

export interface AssemblyMoreApi {
  /** Component properties: reference set, individually positioned, used arrangement, reference only, non-sectioned; answers them as read back. Name, colour and visibility are set elsewhere. */
  setComponentProperties(component: ComponentRef, changes: ComponentPropertyChanges): Promise<JournalComponentProperties>;
  /** New Component: a new part and a component of it in the current assembly, empty or holding `bodies` of the assembly moved in (the originals deleted unless `deleteOriginal: false`), at the assembly's origin or its WCS (`origin`). */
  newComponent(options?: NewComponentInput): Promise<NewComponentOutcome>;
  /** New Parent: a new assembly named `name` that holds the current part as a component, now the current part; answers its document and the component's id. */
  newParent(name?: string, componentName?: string): Promise<{ doc: number; component: number }>;
  /** Make Unique: each component gets a copy of its part that can change alone, constraints kept. `names` gives the new part of a component by its id. */
  makeUnique(components: ComponentRef[], names?: Record<number, string>): Promise<UniqueOutcome>;
  /** Copy of components of the current part, with the constraints between them, held for `pasteComponents` of this run. */
  copyComponents(components: ComponentRef[]): Promise<{ components: number; constraints: number }>;
  /** Cut: copy, then delete; answers what was deleted. */
  cutComponents(components: ComponentRef[]): Promise<{ components: number[]; constraints: number[] }>;
  /** Paste of what the last copy or cut holds, into the current part (another assembly after `usePart`), moved by `offset` mm. */
  pasteComponents(offset?: Vec3): Promise<PastedComponents>;
  /** The reference sets of the current part and the one in use. */
  referenceSets(): Promise<JournalReferenceSets>;
  /** New reference set of bodies (by name), features (datums, sketches, curves, points by id) and components (by id); answers its id. */
  createReferenceSet(set: ReferenceSetInput): Promise<number>;
  /** Changes a set by id or name, or `"model"` by `add` and `remove`. */
  editReferenceSet(set: number | string, changes: ReferenceSetEdit): Promise<void>;
  /** Deletes a reference set by id or name; components that showed it show Model. */
  removeReferenceSet(set: number | string): Promise<void>;
  /** Set as Current, by id or name; null for none. */
  setCurrentReferenceSet(set: number | string | null): Promise<void>;
  /** The arrangements of the current part. */
  arrangements(): Promise<JournalArrangements>;
  /** New arrangement, a copy of `from` (id or name) when given; answers its id. */
  createArrangement(options?: { name?: string; from?: number | string }): Promise<number>;
  /** Uses an arrangement, by id or name: the components that are individually positioned move to its places; answers where each lies. */
  useArrangement(arrangement: number | string): Promise<PlacedComponent[]>;
  /** The arrangement a part opens with. */
  setDefaultArrangement(arrangement: number | string): Promise<void>;
  /** Gives an arrangement, by id or name, a new name. */
  renameArrangement(arrangement: number | string, name: string): Promise<void>;
  /** Refused for the last arrangement and the one in use. */
  removeArrangement(arrangement: number | string): Promise<void>;
  /** Geometry Linker (WAVE link): copies geometry of another component into the current assembly, or into the part of `into`; answers the link feature's id. A source is `{ occurrence: [componentId], ref }`. */
  linkGeometry(link: GeometryLink): Promise<number>;
  /** Interpart Link Browser: the links of the current part to other parts, geometry and expressions, with their state; `all` lists those of every open part. */
  interpartLinks(options?: { all?: boolean }): Promise<InterpartLink[]>;
  /** Reads the links of the session again from their sources; answers those of the current part. */
  updateInterpartLinks(): Promise<InterpartLink[]>;
  /** Breaks a link of the current part: a geometry link, `{ feature }`, becomes a plain copy; an expression, `{ expression }` its name, keeps the value last read. Answers the links left. */
  breakInterpartLink(link: LinkChoice): Promise<InterpartLink[]>;
  /** Renames an exploded view. */
  renameExplosion(explosion: number, name: string): Promise<Explosion>;
  /** A trace line in an exploded view from where a component is to where the view draws it, from the middle of its first body or from `point` in its part's coordinates; answers the view with its lines. */
  createTraceline(explosion: number, component: ComponentRef, point?: Vec3): Promise<Explosion>;
  /** Deletes a trace line of an exploded view by its id; answers the view. */
  removeTraceline(explosion: number, traceline: number): Promise<Explosion>;
  /** Create Interference Bodies: the solids in common the last `interference` or `clearance` kept, all or those at the indices given, made bodies of the assembly; answers their features. */
  interferenceBodies(solids?: number[]): Promise<number[]>;
}

export const ASSEMBLY_MORE_METHODS: readonly (keyof AssemblyMoreApi)[] = [
  "setComponentProperties", "newComponent", "newParent", "makeUnique", "copyComponents", "cutComponents", "pasteComponents",
  "referenceSets", "createReferenceSet", "editReferenceSet", "removeReferenceSet", "setCurrentReferenceSet",
  "arrangements", "createArrangement", "useArrangement", "setDefaultArrangement", "renameArrangement", "removeArrangement",
  "linkGeometry", "interpartLinks", "updateInterpartLinks", "breakInterpartLink", "renameExplosion", "createTraceline", "removeTraceline", "interferenceBodies",
];

export type AssemblyMoreEngine = Pick<
  EngineClient,
  | "assemblyState" | "assemblyStateInContext" | "updateComponent" | "createComponent" | "entityNames" | "documentState" | "makeComponentsUnique" | "copyComponents" | "cutComponents" | "pasteComponents"
  | "arrangementsAndSets" | "createReferenceSet" | "updateReferenceSet" | "removeReferenceSet" | "setCurrentReferenceSet"
  | "createArrangement" | "renameArrangement" | "removeArrangement" | "setDefaultArrangement" | "useArrangement"
  | "addWaveLink" | "interpartLinks" | "updateInterpartLinks" | "updateFeature" | "expressions" | "updateExpression" | "steps" | "revert" | "joinSteps"
  | "explosionState" | "renameExplosion" | "addTraceline" | "removeTraceline" | "interferenceBody" | "addComponent"
>;

/** What the module takes from the session: the component lookup and the parts it makes current. */
export interface AssemblyMoreHooks {
  componentAt(choice: unknown): Promise<{ found: AssemblyComponent; path: number[] }>;
  newPart(name: string): Promise<number>;
  usePart(doc: number): Promise<void>;
}

const AUTOMATIC_SETS = ["model", "entire", "entirePart", "empty", "maintain"];
const PROPERTY_FIELDS = ["referenceSet", "individuallyPositioned", "arrangement", "referenceOnly", "nonSectioned"];
const LINK_KINDS: readonly WaveLinkKind[] = ["body", "mirrorBody", "face", "curve", "sketch", "datum", "point"];
const LINK_FORMS = '{ kind: "body", source: { occurrence: [componentId] } }, { kind: "face", source: { occurrence: [componentId], ref: { type: "face", name } } }, { kind: "mirrorBody", source, plane }';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const object = <T>(value: unknown, what: string): T => {
  if (!isObject(value)) throw new Error(`${what} is an object`);
  return value as T;
};
const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${what} is a non-empty string`);
  return value;
};
const wholes = (value: unknown, what: string): number[] => {
  if (!Array.isArray(value) || value.some((each) => !Number.isInteger(each) || (each as number) <= 0)) throw new Error(`${what} is a list of ids, whole numbers above 0`);
  return value as number[];
};
const strings = (value: unknown, what: string): string[] => {
  if (!Array.isArray(value) || value.some((each) => typeof each !== "string")) throw new Error(`${what} is a list of names`);
  return value as string[];
};
const flag = (value: unknown, what: string): boolean => {
  if (typeof value !== "boolean") throw new Error(`${what} is true or false`);
  return value;
};
const point = (value: unknown, what: string): Vec3 => {
  if (!Array.isArray(value) || value.length !== 3 || value.some((each) => typeof each !== "number" || !Number.isFinite(each))) throw new Error(`${what} is [x, y, z]`);
  return value as Vec3;
};
const known = (given: object, fields: readonly string[], what: string) => {
  const extra = Object.keys(given).filter((each) => !fields.includes(each));
  if (extra.length > 0) throw new Error(`${what} takes ${fields.join(", ")}; not ${extra.join(", ")}`);
};
const idText = (items: readonly { id: number; name: string }[]) => (items.length === 0 ? "none" : items.map((each) => `${each.id} ${JSON.stringify(each.name)}`).join(", "));
const membersOf = (value: unknown, what: string): ReferenceSetMembers => {
  const given = object<Record<string, unknown>>(value, what);
  known(given, ["bodies", "features", "components"], what);
  return {
    ...(given.bodies === undefined ? {} : { bodies: strings(given.bodies, `${what}: bodies`) }),
    ...(given.features === undefined ? {} : { features: wholes(given.features, `${what}: features`) }),
    ...(given.components === undefined ? {} : { components: wholes(given.components, `${what}: components`) }),
  };
};

export function assemblyMoreMethods(engine: AssemblyMoreEngine, current: () => number, hooks: AssemblyMoreHooks): AssemblyMoreApi {
  let held: ComponentClipboard | null = null;
  const level = async () => (await engine.assemblyState(current())).components.filter((each) => each.path.length <= 1);
  /** A component of the current part itself: what the engine requests below act on is a component of that level. */
  const own = async (choice: unknown, what: string): Promise<AssemblyComponent> => {
    const { found, path } = await hooks.componentAt(choice);
    if (path.length > 1) throw new Error(`${what} acts on a component of the current part; component ${path.join("/")} is nested: part.usePart(doc) of its assembly (components() gives the doc) and give its id there`);
    return found;
  };
  const owns = async (choices: unknown, what: string): Promise<AssemblyComponent[]> => {
    if (!Array.isArray(choices) || choices.length === 0) throw new Error(`${what} takes a list of components, each its id from components(): [3, 4]`);
    return Promise.all(choices.map((each) => own(each, what)));
  };
  const setsOf = async (doc: number) => engine.arrangementsAndSets(doc);
  const setIn = async (value: unknown, allowModel: boolean): Promise<number | "model"> => {
    if (allowModel && value === "model") return "model";
    const { referenceSets } = await setsOf(current());
    const found = referenceSets.find((each) => (typeof value === "number" ? each.id === value : each.name === value));
    if (found) return found.id;
    throw new Error(
      referenceSets.length === 0
        ? "the current part has no reference set of its own: part.createReferenceSet({ name, bodies }) makes one"
        : `no reference set ${JSON.stringify(value)}; reference sets: ${idText(referenceSets)}${allowModel ? ' or "model"' : ""}`,
    );
  };
  const arrangementIn = async (value: unknown, doc = current()): Promise<number> => {
    const { arrangements } = await setsOf(doc);
    const found = arrangements.find((each) => (typeof value === "number" ? each.id === value : each.name === value));
    if (found) return found.id;
    throw new Error(`no arrangement ${JSON.stringify(value)}; arrangements: ${idText(arrangements)}`);
  };
  const checkMembers = async (members: ReferenceSetMembers) => {
    const doc = current();
    if (members.bodies?.length) {
      const names = (await engine.entityNames(doc)).bodies.map((each) => each.name);
      const missing = members.bodies.filter((each) => !names.includes(each));
      if (missing.length > 0) throw new Error(`the current part has no body ${missing.join(", ")}; bodies: ${names.join(", ") || "none"}`);
    }
    if (members.components?.length) {
      const ids = (await level()).map((each) => each.id);
      const missing = members.components.filter((each) => !ids.includes(each));
      if (missing.length > 0) throw new Error(`the current part has no component ${missing.join(", ")}; components: ${ids.join(", ") || "none"}`);
    }
    if (members.features?.length) {
      const ids = (await engine.documentState(doc)).features.map((each) => each.id);
      const missing = members.features.filter((each) => !ids.includes(each));
      if (missing.length > 0) throw new Error(`the current part has no feature ${missing.join(", ")}`);
    }
  };
  const explosionIn = async (value: unknown): Promise<number> => {
    if (!Number.isInteger(value) || (value as number) <= 0) throw new Error("an exploded view is its id from explosions()");
    const all = (await engine.assemblyStateInContext(current())).explosions;
    if (all.some((each) => each.id === value)) return value as number;
    throw new Error(all.length === 0 ? "the current part has no exploded view: part.createExplosion() makes one" : `no exploded view ${String(value)}; exploded views: ${idText(all)}`);
  };
  const linksOf = async (all: boolean): Promise<InterpartLink[]> => {
    const doc = current();
    return (await engine.interpartLinks()).filter((each) => all || each.doc === doc);
  };
  const sourceOf = async (value: unknown, what: string): Promise<AssemblyRef> => {
    const given = object<Record<string, unknown>>(value, what);
    if (given.occurrence === undefined) throw new Error(`${what} is the geometry of a component: { occurrence: [componentId], ref }; ${LINK_FORMS}`);
    await hooks.componentAt(given.occurrence);
    return given as unknown as AssemblyRef;
  };

  return {
    setComponentProperties: async (component, changes) => {
      const found = await own(component, "setComponentProperties");
      const given = object<ComponentPropertyChanges>(changes, "the properties");
      known(given, PROPERTY_FIELDS, "a component's properties");
      if (Object.keys(given).length === 0) throw new Error(`give at least one of ${PROPERTY_FIELDS.join(", ")}`);
      const partDoc = found.loaded && found.doc > 0 ? found.doc : null;
      let referenceSet: string | number | undefined;
      if (given.referenceSet !== undefined) {
        const wanted = given.referenceSet;
        if (typeof wanted !== "string" && !Number.isInteger(wanted)) throw new Error('a reference set is "model", "entire", "empty", "maintain", or one of the component\'s part by name or id');
        if (typeof wanted === "string" && AUTOMATIC_SETS.includes(wanted)) referenceSet = wanted;
        else {
          if (partDoc === null) throw new Error(`the part of component ${found.id} is not loaded: only model, entire, empty and maintain can be chosen`);
          const { referenceSets } = await setsOf(partDoc);
          const set = referenceSets.find((each) => (typeof wanted === "number" ? each.id === wanted : each.name === wanted));
          if (!set) throw new Error(`the part ${JSON.stringify(found.partName)} has no reference set ${JSON.stringify(wanted)}; its sets: ${idText(referenceSets)}, or model, entire, empty`);
          referenceSet = set.id;
        }
      }
      let arrangement: number | null | undefined;
      if (given.arrangement !== undefined) {
        if (given.arrangement === null) arrangement = null;
        else {
          if (partDoc === null) throw new Error(`the part of component ${found.id} is not loaded: its arrangements are not known`);
          arrangement = await arrangementIn(given.arrangement, partDoc);
        }
      }
      await engine.updateComponent(current(), found.id, {
        ...(referenceSet === undefined ? {} : { referenceSet }),
        ...(given.individuallyPositioned === undefined ? {} : { individuallyPositioned: flag(given.individuallyPositioned, "individuallyPositioned") }),
        ...(arrangement === undefined ? {} : { arrangement }),
        ...(given.referenceOnly === undefined ? {} : { referenceOnly: flag(given.referenceOnly, "referenceOnly") }),
        ...(given.nonSectioned === undefined ? {} : { nonSectioned: flag(given.nonSectioned, "nonSectioned") }),
      });
      const now = (await level()).find((each) => each.id === found.id) ?? found;
      return {
        id: now.id,
        referenceSet: now.referenceSet,
        individuallyPositioned: now.individuallyPositioned === true,
        ...(now.usedArrangement === undefined ? {} : { arrangement: now.usedArrangement }),
        referenceOnly: now.referenceOnly === true,
        nonSectioned: now.nonSectioned === true,
      };
    },

    newComponent: async (options) => {
      const given = options === undefined ? {} : object<NewComponentInput>(options, "the options");
      known(given, ["name", "componentName", "origin", "referenceSet", "deleteOriginal", "bodies", "transform"], "newComponent");
      if (given.origin !== undefined && given.origin !== "wcs" && given.origin !== "absolute") throw new Error('origin is "wcs" (the work coordinate system, the default) or "absolute"');
      if (given.referenceSet !== undefined && !["model", "entire", "empty"].includes(given.referenceSet)) throw new Error('referenceSet is "model", "entire" or "empty"');
      if (given.bodies !== undefined) {
        const names = (await engine.entityNames(current())).bodies.map((each) => each.name);
        const wanted = strings(given.bodies, "bodies");
        const missing = wanted.filter((each) => !names.includes(each));
        if (missing.length > 0) throw new Error(`the current part has no body ${missing.join(", ")}; bodies of the assembly: ${names.join(", ") || "none"}`);
      }
      const made = await engine.createComponent(current(), {
        ...(given.name === undefined ? {} : { name: text(given.name, "a part name") }),
        ...(given.componentName === undefined ? {} : { componentName: text(given.componentName, "a component name") }),
        ...(given.origin === undefined ? {} : { origin: given.origin }),
        ...(given.referenceSet === undefined ? {} : { referenceSet: given.referenceSet }),
        ...(given.transform === undefined ? {} : { transform: object<PlacementInput>(given.transform, "a transform") }),
        ...(given.bodies === undefined ? {} : { bodies: given.bodies, deleteOriginal: given.deleteOriginal !== false }),
      });
      return { id: made.id, doc: made.doc, part: made.part, features: made.features, deleted: made.deleted };
    },

    newParent: async (name, componentName) => {
      const part = current();
      const parent = await hooks.newPart(name === undefined ? "assembly" : text(name, "a name"));
      const made = await engine.addComponent(parent, part, componentName === undefined ? {} : { name: text(componentName, "a component name") });
      await hooks.usePart(parent);
      return { doc: parent, component: made.id };
    },

    makeUnique: async (components, names) => {
      const found = await owns(components, "makeUnique");
      const given = names === undefined ? {} : object<Record<string, unknown>>(names, "the names");
      const byPart: Record<string, string> = {};
      for (const [key, value] of Object.entries(given)) {
        const target = found.find((each) => String(each.id) === key);
        if (!target) throw new Error(`names is keyed by the id of a component being made unique (${found.map((each) => each.id).join(", ")}); ${key} is not one`);
        byPart[target.part] = text(value, `the name of the copy of component ${key}`);
      }
      const { parts } = await engine.makeComponentsUnique(current(), found.map((each) => each.id), byPart);
      return { parts: parts.map(({ doc, part, name, components: made }) => ({ doc, part, name, components: made })) };
    },

    copyComponents: async (components) => {
      const found = await owns(components, "copyComponents");
      held = await engine.copyComponents(current(), found.map((each) => each.id));
      return { components: held.components.length, constraints: held.constraints.length };
    },
    cutComponents: async (components) => {
      const found = await owns(components, "cutComponents");
      const cut = await engine.cutComponents(current(), found.map((each) => each.id));
      held = cut.clipboard;
      return { components: cut.components, constraints: cut.constraints };
    },
    pasteComponents: async (offset) => {
      if (!held) throw new Error("nothing is copied: part.copyComponents([ids]) or part.cutComponents([ids]) first");
      const pasted = await engine.pasteComponents(current(), held, offset === undefined ? undefined : point(offset, "the offset"));
      return { components: pasted.components, constraints: pasted.constraints, dropped: pasted.dropped };
    },

    referenceSets: async () => {
      const { referenceSets, currentReferenceSet, modelSet } = await setsOf(current());
      return { sets: referenceSets, current: currentReferenceSet, model: modelSet };
    },
    createReferenceSet: async (set) => {
      const given = object<Record<string, unknown>>(set, "a reference set");
      known(given, ["name", "bodies", "features", "components", "autoComponents"], "a reference set");
      const members = membersOf(Object.fromEntries(Object.entries(given).filter(([key]) => ["bodies", "features", "components"].includes(key))), "a reference set");
      await checkMembers(members);
      return engine.createReferenceSet(current(), {
        ...(given.name === undefined ? {} : { name: text(given.name, "a name") }),
        ...members,
        ...(given.autoComponents === undefined ? {} : { autoComponents: flag(given.autoComponents, "autoComponents") }),
      });
    },
    editReferenceSet: async (set, changes) => {
      const target = await setIn(set, true);
      const given = object<Record<string, unknown>>(changes, "the changes");
      known(given, ["name", "bodies", "features", "components", "autoComponents", "add", "remove"], "a reference set edit");
      if (target === "model" && ["name", "bodies", "features", "components", "autoComponents"].some((each) => each in given)) throw new Error('Model is edited by add and remove: { add: { bodies: [...] }, remove: { components: [...] } }');
      const members = membersOf(Object.fromEntries(Object.entries(given).filter(([key]) => ["bodies", "features", "components"].includes(key))), "the changes");
      const add = given.add === undefined ? undefined : membersOf(given.add, "add");
      const remove = given.remove === undefined ? undefined : membersOf(given.remove, "remove");
      await checkMembers(members);
      if (add) await checkMembers(add);
      await engine.updateReferenceSet(current(), target, {
        ...(given.name === undefined ? {} : { name: text(given.name, "a name") }),
        ...members,
        ...(given.autoComponents === undefined ? {} : { autoComponents: flag(given.autoComponents, "autoComponents") }),
        ...(add ? { add } : {}),
        ...(remove ? { remove } : {}),
      });
    },
    removeReferenceSet: async (set) => engine.removeReferenceSet(current(), (await setIn(set, false)) as number),
    setCurrentReferenceSet: async (set) => engine.setCurrentReferenceSet(current(), set === null ? null : ((await setIn(set, false)) as number)),

    arrangements: async () => {
      const { arrangements, activeArrangement, defaultArrangement } = await setsOf(current());
      return { arrangements, active: activeArrangement, default: defaultArrangement };
    },
    createArrangement: async (options) => {
      const given = options === undefined ? {} : object<{ name?: string; from?: number | string }>(options, "the options");
      known(given, ["name", "from"], "createArrangement");
      return engine.createArrangement(current(), {
        ...(given.name === undefined ? {} : { name: text(given.name, "a name") }),
        ...(given.from === undefined ? {} : { from: await arrangementIn(given.from) }),
      });
    },
    useArrangement: async (arrangement) => engine.useArrangement(current(), await arrangementIn(arrangement)),
    setDefaultArrangement: async (arrangement) => engine.setDefaultArrangement(current(), await arrangementIn(arrangement)),
    renameArrangement: async (arrangement, name) => engine.renameArrangement(current(), await arrangementIn(arrangement), text(name, "a name")),
    removeArrangement: async (arrangement) => engine.removeArrangement(current(), await arrangementIn(arrangement)),

    linkGeometry: async (link) => {
      const given = object<Record<string, unknown>>(link, `a geometry link, ${LINK_FORMS}`);
      known(given, ["kind", "source", "plane", "fixed", "associative", "positionIndependent", "promote", "into"], "a geometry link");
      if (!LINK_KINDS.includes(given.kind as WaveLinkKind)) throw new Error(`a link's kind is ${LINK_KINDS.join(", ")}: ${LINK_FORMS}`);
      if (given.kind === "mirrorBody" && given.plane === undefined) throw new Error("a mirrorBody link takes plane: a planar face or datum plane of a component, { occurrence: [id], ref }, or a frame");
      const { into, promote, ...request } = given;
      const source = await sourceOf(given.source, "source");
      if (given.plane !== undefined && isObject(given.plane) && "occurrence" in given.plane) await sourceOf(given.plane, "plane");
      for (const key of ["fixed", "associative", "positionIndependent"]) if (given[key] !== undefined) flag(given[key], key);
      if (promote !== undefined && into !== undefined) throw new Error("promote is made in the assembly itself: leave out into");
      const wanted = { ...request, source, ...(promote === true ? { promote: true } : {}) } as unknown as Parameters<typeof engine.addWaveLink>[1];
      if (into === undefined) return engine.addWaveLink(current(), wanted);
      const target = await hooks.componentAt(into);
      if (!target.found.loaded || target.found.doc === 0) throw new Error(`the part of component ${target.found.id} is not loaded`);
      return engine.addWaveLink(target.found.doc, { ...wanted, assembly: current(), from: target.path });
    },
    interpartLinks: async (options) => linksOf(options === undefined ? false : object<{ all?: boolean }>(options, "the options").all === true),
    updateInterpartLinks: async () => {
      const doc = current();
      return (await engine.updateInterpartLinks()).filter((each) => each.doc === doc);
    },
    breakInterpartLink: async (link) => {
      const given = object<{ feature?: number; expression?: string }>(link, "a link, { feature: id } for geometry or { expression: name }");
      const doc = current();
      const mine = await linksOf(false);
      const found = mine.find((each) => (given.feature !== undefined ? each.kind === "geometry" && each.feature === given.feature : each.kind === "expression" && each.expression === given.expression));
      if (!found) {
        const listed = mine.map((each) => (each.kind === "geometry" ? `{ feature: ${each.feature} } from ${each.source}` : `{ expression: ${JSON.stringify(each.expression)} } from ${each.source}`));
        throw new Error(`the current part has no such link; its links: ${listed.join(", ") || "none: part.interpartLinks() lists them"}`);
      }
      if (found.kind === "geometry") {
        if (found.state === "unlinked") throw new Error(`the link of feature ${found.feature} is a plain copy already`);
        await engine.updateFeature(doc, found.feature, { associative: false } as never);
      } else {
        const since = await engine.steps(doc);
        try {
          const expressions = await engine.expressions(doc);
          for (const name of found.holders) {
            const holder = expressions.find((each) => each.name === name);
            if (holder) await engine.updateExpression(doc, name, brokenFormula(holder.formula, found.token, found.value, found.length));
          }
        } catch (error) {
          await engine.revert(doc, since);
          throw error;
        }
        await engine.joinSteps(doc, since);
      }
      return linksOf(false);
    },

    renameExplosion: async (explosion, name) => engine.renameExplosion(current(), await explosionIn(explosion), text(name, "a name")),
    createTraceline: async (explosion, component, at) => {
      const { path } = await hooks.componentAt(component);
      return engine.addTraceline(current(), await explosionIn(explosion), path, at === undefined ? undefined : point(at, "a point"));
    },
    removeTraceline: async (explosion, traceline) => {
      const view = await explosionIn(explosion);
      const lines = (await engine.explosionState(current(), view)).tracelines;
      if (!lines.some((each) => each.id === traceline)) throw new Error(`exploded view ${view} has no trace line ${String(traceline)}; its trace lines: ${lines.map((each) => each.id).join(", ") || "none"}`);
      return engine.removeTraceline(current(), view, traceline);
    },
    interferenceBodies: async (solids) => (await engine.interferenceBody(current(), solids === undefined ? undefined : wholes(solids, "the solids"))).features,
  };
}
