// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The methods of `part` for what is shown and where it lies: hiding and showing bodies and components,
// layers, the names of bodies and components, and the attributes of the user. Everything they change is
// kept in the document and saved with it.
import type { EngineClient } from "../engine/client";
import { featureShowHideType } from "../app/visibility";
import type { AssemblyComponent, Body, LayerDefaults, LayerStatus, UserAttributes } from "../engine/types";

/** A body as the part holds it: `name` designates it everywhere, `title` is the name the user gave it. */
export interface JournalBody {
  name: string;
  title?: string;
  /** The feature that made it. */
  feature: number;
  kind: string;
  layer: number;
  /** False once hidden. */
  visible: boolean;
  /** Visible, and its layer not invisible: what the user sees. */
  shown: boolean;
  material?: string;
}

/**
 * A body by its name or its title, a top-level component by `{ component: id }`, a nested one by `{ component: [ids down to it] }`,
 * a sketch, datum, point, curve or image by `{ feature: id }`.
 */
export type ShownObject = string | number | { component: number | number[] } | { feature: number };

export interface JournalVisibility {
  bodies: { shown: string[]; hidden: string[]; onInvisibleLayers: string[] };
  /** Ids of the top level, paths below it. */
  components: { shown: (number | number[])[]; hidden: (number | number[])[] };
  /** Sketches, datums, points, curves and images by feature id; `byDefault` are the sketches with no setting, which the window shows unless a feature was built from them. */
  features: { shown: number[]; hidden: number[]; byDefault: number[] };
}

export interface JournalLayers {
  /** The layer new features go on; always selectable. */
  work: number;
  /** Every layer that is not selectable, by number. */
  statuses: Record<string, LayerStatus>;
  /** What each layer holding something holds, by number. */
  used: Record<string, { bodies: string[]; features: number[] }>;
  defaults: LayerDefaults;
}

export interface LayersApi {
  /** The bodies of the current part: name, title, feature, kind, layer, whether hidden and whether seen, material. */
  bodies(): Promise<JournalBody[]>;
  /** What is shown and hidden: bodies by name, those on an invisible layer apart; components by id, or path when nested. */
  visibility(): Promise<JournalVisibility>;
  /** Hides bodies (by name or title), components (`{ component: id }`) and sketches, datums, points, curves and images (`{ feature: id }`), kept in the part. */
  hide(objects: ShownObject | ShownObject[]): Promise<void>;
  /** Shows bodies and components hidden; answers the bodies given that stay unseen because their layer is invisible. */
  show(objects: ShownObject | ShownObject[]): Promise<string[]>;
  /** Shows the objects given and hides every other body and component of the current part; answers the bodies given that stay unseen because their layer is invisible. */
  showOnly(objects: ShownObject | ShownObject[]): Promise<string[]>;
  /** Shows every body, component, datum, curve and image hidden, and every sketch; layers keep their status. */
  showAll(): Promise<void>;
  /** The work layer, the status of each layer not selectable, what each layer holds and the layers new features take by kind. Layers are 1 to 256. */
  layers(): Promise<JournalLayers>;
  /** The layer new features go on; the one that was becomes selectable. */
  setWorkLayer(layer: number): Promise<void>;
  /** "selectable", "visibleOnly" (seen, not picked) or "invisible"; refused for the work layer. */
  setLayerStatus(layers: number | number[], status: LayerStatus): Promise<void>;
  /** Moves bodies (names or titles) and features (ids) to a layer; a body moved alone leaves its feature where it is. A list given alone is of bodies. */
  moveToLayer(layer: number, objects: { bodies?: string[]; features?: number[] } | string[]): Promise<void>;
  /** The layers new features take by kind (solid, sketch, curve, datum) while `enabled`; what is not given is kept. */
  setLayerDefaults(defaults: Partial<LayerDefaults>): Promise<void>;
  /** Gives a body a title, shown in the part navigator, parts lists and prints; its name stays what designates it. An empty title takes it away. */
  renameBody(body: string, title: string): Promise<void>;
  /** Renames a component of the current part, by its id. */
  renameComponent(component: number, name: string): Promise<void>;
  /** The attributes of the user of the current part, or of a component by its id, by title. */
  attributes(component?: number): Promise<UserAttributes>;
  /** Sets attributes of the user (text, number or true / false) on the current part, or on a component by its id; the others are kept. */
  setAttributes(values: UserAttributes, component?: number): Promise<void>;
  /** Takes attributes of the user away by their titles; a title the part does not hold is refused. */
  removeAttributes(titles: string | string[], component?: number): Promise<void>;
}

export const LAYERS_METHODS: readonly (keyof LayersApi)[] = [
  "bodies", "visibility", "hide", "show", "showOnly", "showAll", "layers", "setWorkLayer", "setLayerStatus", "moveToLayer", "setLayerDefaults",
  "renameBody", "renameComponent", "attributes", "setAttributes", "removeAttributes",
];

export type LayersEngine = Pick<
  EngineClient,
  "documentState" | "assemblyState" | "setFeatureVisibility" | "setCsysDisplay" | "setBodyAttributes" | "setWorkLayer" | "setLayerStatus" | "moveToLayer" | "setLayerDefaults" | "updateComponents" | "showOccurrences" | "updateComponent" | "setDocAttributes"
>;

const LAYER_COUNT = 256;
const STATUSES: readonly LayerStatus[] = ["selectable", "visibleOnly", "invisible"];
const DEFAULT_KINDS = ["enabled", "solid", "sketch", "curve", "datum"] as const;
const hideableType = (type: string) => featureShowHideType(type) !== null || type === "rasterImage";
/** As long as the Attributes list of the interface takes. */
const TITLE_LENGTH = 128;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);
const quoted = (names: readonly string[]) => (names.length === 0 ? "none" : names.map((each) => JSON.stringify(each)).join(", "));

const layerNumber = (value: unknown): number => {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > LAYER_COUNT) throw new Error(`a layer is a whole number from 1 to ${LAYER_COUNT}; ${JSON.stringify(value) ?? "nothing"} is not one`);
  return value as number;
};
const nameText = (value: unknown, what: string): string => {
  if (typeof value !== "string") throw new Error(`${what} is a string`);
  return value.trim();
};
const titleOf = (value: unknown): string => {
  const title = nameText(value, "an attribute title");
  if (title === "") throw new Error("an attribute title is not empty");
  if (title.length > TITLE_LENGTH) throw new Error(`an attribute title is ${TITLE_LENGTH} characters at most`);
  return title;
};

export function layersMethods(engine: LayersEngine, current: () => number): LayersApi {
  const doc = () => current();
  const state = () => engine.documentState(doc());
  const bodyText = (each: Body) => `${each.name}${each.attributes?.name ? ` (${each.attributes.name})` : ""}`;
  const statusOf = (statuses: Record<string, LayerStatus> | undefined, layer: number | undefined) => statuses?.[String(layer ?? 1)] ?? "selectable";
  const journalBody = (each: Body, statuses: Record<string, LayerStatus> | undefined): JournalBody => {
    const visible = each.attributes?.visible !== false;
    const layer = each.layer ?? 1;
    return {
      name: each.name,
      ...(each.attributes?.name ? { title: each.attributes.name } : {}),
      feature: each.feature,
      kind: each.kind ?? "solid",
      layer,
      visible,
      shown: visible && statusOf(statuses, layer) !== "invisible",
      ...(each.material?.name ? { material: each.material.name } : {}),
    };
  };

  const bodyIn = (given: unknown, all: Awaited<ReturnType<typeof state>>): Body => {
    if (typeof given !== "string" && typeof given !== "number") throw new Error(`a body is its name from part.bodies() or its title; ${JSON.stringify(given) ?? "nothing"} is neither`);
    const wanted = String(given);
    const found = all.bodies.find((each) => each.name === wanted) ?? all.bodies.find((each) => each.attributes?.name?.toLowerCase() === wanted.trim().toLowerCase());
    if (found) return found;
    const feature = all.features.find((each) => String(each.id) === wanted);
    if (feature && hideableType(feature.type)) throw new Error(`${wanted} is the ${feature.type} feature, not a body: give it as { feature: ${wanted} }; bodies: ${all.bodies.map(bodyText).join(", ") || "none"}`);
    throw new Error(`the current part has no body ${JSON.stringify(given)}; bodies by name (title): ${all.bodies.map(bodyText).join(", ") || "none"}`);
  };

  const flat = async (): Promise<AssemblyComponent[]> => {
    const out: AssemblyComponent[] = [];
    const walk = (level: readonly AssemblyComponent[]) => {
      for (const each of level) {
        out.push(each);
        walk(each.children ?? []);
      }
    };
    walk((await engine.assemblyState(doc())).components);
    return out;
  };
  const pathKey = (path: readonly number[]) => path.join("/");
  const shownPath = (path: readonly number[]): number | number[] => (path.length === 1 ? (path[0] as number) : [...path]);
  const componentIn = (given: unknown, all: readonly AssemblyComponent[]): number[] => {
    const path = listOf(given as number | number[]);
    if (path.length === 0 || path.some((each) => !Number.isInteger(each) || (each as number) <= 0)) throw new Error(`a component is { component: id } with its id from part.components(), or { component: [ids down to it] }; ${JSON.stringify(given) ?? "nothing"} is neither`);
    if (all.some((each) => pathKey(each.path) === pathKey(path))) return path;
    if (all.length === 0) throw new Error("the current part has no component");
    throw new Error(`the current part has no component ${pathKey(path)}; components: ${all.filter((each) => each.path.length === 1).map((each) => `${each.id} ${JSON.stringify(each.name || each.partName)}`).join(", ")}`);
  };
  const topComponent = async (given: unknown): Promise<AssemblyComponent> => {
    const all = await flat();
    if (!Number.isInteger(given)) throw new Error(`a component is its id from part.components(); ${JSON.stringify(given) ?? "nothing"} is not one`);
    componentIn(given, all);
    return all.find((each) => each.path.length === 1 && each.id === given) as AssemblyComponent;
  };

  const featureIn = (given: unknown, all: Awaited<ReturnType<typeof state>>): number => {
    const found = all.features.find((each) => each.id === given);
    if (found && hideableType(found.type)) return found.id;
    const hideable = all.features.filter((each) => hideableType(each.type)).map((each) => `${each.id} ${each.type}`);
    throw new Error(`${found ? `feature ${found.id} is a ${found.type}, which has nothing to hide on its own` : `the current part has no feature ${JSON.stringify(given) ?? "nothing"}`}; sketches, datums, points, curves and images: ${hideable.join(", ") || "none"}`);
  };

  /** The bodies, component paths and features the objects designate, each once. */
  const resolve = async (objects: unknown) => {
    const all = await state();
    const components = await flat();
    const bodies = new Map<string, Body>();
    const paths = new Map<string, number[]>();
    const features = new Set<number>();
    for (const each of listOf(objects as ShownObject | ShownObject[])) {
      if (isObject(each) && "feature" in each) features.add(featureIn(each.feature, all));
      else if (isObject(each) && "component" in each) {
        const path = componentIn(each.component, components);
        paths.set(pathKey(path), path);
      } else {
        const body = bodyIn(each, all);
        bodies.set(body.name, body);
      }
    }
    if (bodies.size === 0 && paths.size === 0 && features.size === 0) throw new Error("name a body, a component or a feature at least: part.bodies() and part.components() list them, { feature: id } is a sketch, datum, curve or image");
    return { all, components, bodies: [...bodies.values()], paths: [...paths.values()], features: [...features] };
  };

  const setBodies = async (bodies: readonly Body[], visible: boolean) => {
    for (const each of bodies) if ((each.attributes?.visible !== false) !== visible) await engine.setBodyAttributes(doc(), each.name, { visible: visible ? null : false });
  };
  const setComponents = async (paths: readonly number[][], visible: boolean) => {
    const top = paths.filter((path) => path.length === 1).map((path) => path[0] as number);
    const nested = paths.filter((path) => path.length > 1);
    if (top.length > 0) await engine.updateComponents(doc(), top, { visible });
    if (nested.length > 0) await engine.showOccurrences(doc(), nested.map((path) => ({ path, visible })));
  };
  /** One request, so one step of undo; a sketch shown is set, any other feature gets its setting taken away. */
  const setFeatures = async (ids: readonly number[], visible: boolean) => {
    const all = await state();
    const held = all.featureVisibility ?? {};
    const changes: Record<number, boolean | null> = {};
    for (const id of ids) {
      const sketch = all.features.find((each) => each.id === id)?.type === "sketch";
      const wanted = visible ? (sketch ? true : null) : false;
      if ((held[String(id)] ?? null) !== wanted) changes[id] = wanted;
    }
    if (Object.keys(changes).length > 0) await engine.setFeatureVisibility(doc(), changes);
  };
  const unseen = (bodies: readonly Body[], statuses: Record<string, LayerStatus> | undefined) => bodies.filter((each) => statusOf(statuses, each.layer) === "invisible").map((each) => each.name);

  const attributesOf = async (component: unknown): Promise<UserAttributes> => {
    if (component === undefined) return { ...((await state()).userAttributes ?? {}) };
    return { ...((await topComponent(component)).attributes ?? {}) };
  };
  const storeAttributes = async (attributes: UserAttributes, component: unknown) => {
    if (component === undefined) await engine.setDocAttributes(doc(), attributes);
    else await engine.updateComponent(doc(), (await topComponent(component)).id, { attributes });
  };

  return {
    bodies: async () => {
      const all = await state();
      return all.bodies.map((each) => journalBody(each, all.layers?.statuses));
    },
    visibility: async () => {
      const all = await state();
      const bodies = all.bodies.map((each) => journalBody(each, all.layers?.statuses));
      const components = await flat();
      const hideable = all.features.filter((each) => hideableType(each.type));
      const held = all.featureVisibility ?? {};
      return {
        features: {
          shown: hideable.filter((each) => held[String(each.id)] === true || (held[String(each.id)] === undefined && each.type !== "sketch")).map((each) => each.id),
          hidden: hideable.filter((each) => held[String(each.id)] === false).map((each) => each.id),
          byDefault: hideable.filter((each) => each.type === "sketch" && held[String(each.id)] === undefined).map((each) => each.id),
        },
        bodies: {
          shown: bodies.filter((each) => each.shown).map((each) => each.name),
          hidden: bodies.filter((each) => !each.visible).map((each) => each.name),
          onInvisibleLayers: bodies.filter((each) => each.visible && !each.shown).map((each) => each.name),
        },
        components: {
          shown: components.filter((each) => each.visible).map((each) => shownPath(each.path)),
          hidden: components.filter((each) => !each.visible).map((each) => shownPath(each.path)),
        },
      };
    },
    hide: async (objects) => {
      const { bodies, paths, features } = await resolve(objects);
      await setBodies(bodies, false);
      await setComponents(paths, false);
      await setFeatures(features, false);
    },
    show: async (objects) => {
      const { all, bodies, paths, features } = await resolve(objects);
      await setBodies(bodies, true);
      await setComponents(paths, true);
      await setFeatures(features, true);
      return unseen(bodies, all.layers?.statuses);
    },
    showOnly: async (objects) => {
      const { all, components, bodies, paths, features } = await resolve(objects);
      await setFeatures(features, true);
      const kept = new Set(bodies.map((each) => each.name));
      await setBodies(all.bodies.filter((each) => !kept.has(each.name)), false);
      await setBodies(bodies, true);
      // A component given is shown with the components above it; its siblings and the others are hidden.
      const shownKeys = new Set(paths.flatMap((path) => path.map((_, at) => pathKey(path.slice(0, at + 1)))));
      const insideGiven = (path: readonly number[]) => paths.some((each) => each.length < path.length && pathKey(path.slice(0, each.length)) === pathKey(each));
      const hidden = components.filter((each) => !shownKeys.has(pathKey(each.path)) && !insideGiven(each.path) && (each.path.length === 1 || shownKeys.has(pathKey(each.path.slice(0, -1)))) && each.visible);
      await setComponents(hidden.map((each) => each.path), false);
      await setComponents(components.filter((each) => shownKeys.has(pathKey(each.path)) && !each.visible).map((each) => each.path), true);
      return unseen(bodies, all.layers?.statuses);
    },
    showAll: async () => {
      const all = await state();
      await setBodies(all.bodies, true);
      await setComponents((await flat()).filter((each) => !each.visible).map((each) => each.path), true);
      const held = all.featureVisibility ?? {};
      const changes: Record<number, boolean | null> = {};
      for (const each of all.features) {
        if (each.type === "sketch") {
          if (held[String(each.id)] !== true) changes[each.id] = true;
        } else if (held[String(each.id)] === false && hideableType(each.type)) changes[each.id] = null;
      }
      if (Object.keys(changes).length > 0) await engine.setFeatureVisibility(doc(), changes);
      for (const [id, settings] of Object.entries(all.csysDisplay ?? {})) if (settings.hidden?.length) await engine.setCsysDisplay(doc(), Number(id), { hidden: null });
    },

    layers: async () => {
      const all = await state();
      const used: JournalLayers["used"] = {};
      const at = (layer: number) => (used[String(layer)] ??= { bodies: [], features: [] });
      for (const each of all.features) if (each.layer !== undefined) at(each.layer).features.push(each.id);
      for (const each of all.bodies) at(each.layer ?? 1).bodies.push(each.name);
      const settings = all.layers;
      return {
        work: settings?.work ?? 1,
        statuses: { ...(settings?.statuses ?? {}) },
        used,
        defaults: settings?.defaults ?? { enabled: false, solid: 1, sketch: 1, curve: 1, datum: 1 },
      };
    },
    setWorkLayer: async (layer) => engine.setWorkLayer(doc(), layerNumber(layer)),
    setLayerStatus: async (layers, status) => {
      const chosen = listOf(layers).map(layerNumber);
      if (chosen.length === 0) throw new Error("name a layer at least");
      if (!STATUSES.includes(status)) throw new Error(`a layer status is ${STATUSES.map((each) => JSON.stringify(each)).join(", ")}; ${JSON.stringify(status) ?? "nothing"} is none`);
      const work = (await state()).layers?.work ?? 1;
      if (chosen.includes(work)) throw new Error(`layer ${work} is the work layer, always selectable: part.setWorkLayer(another) first`);
      await engine.setLayerStatus(doc(), chosen, status);
    },
    moveToLayer: async (layer, objects) => {
      const to = layerNumber(layer);
      if (!Array.isArray(objects) && !isObject(objects)) throw new Error("the objects are { bodies: [names], features: [ids] }");
      const given: { bodies?: unknown; features?: unknown } = Array.isArray(objects) ? { bodies: objects } : objects;
      const all = await state();
      const bodies = listOf(given.bodies ?? []).map((each) => bodyIn(each, all).name);
      const features = listOf(given.features ?? []).map((each) => {
        if (!all.features.some((feature) => feature.id === each)) throw new Error(`the current part has no feature ${JSON.stringify(each)}; part.features() lists them`);
        return each as number;
      });
      if (bodies.length === 0 && features.length === 0) throw new Error("name a body or a feature at least: { bodies: [names], features: [ids] }");
      await engine.moveToLayer(doc(), to, { ...(bodies.length > 0 ? { bodies } : {}), ...(features.length > 0 ? { features } : {}) });
    },
    setLayerDefaults: async (defaults) => {
      if (!isObject(defaults)) throw new Error("the defaults are { enabled, solid, sketch, curve, datum }");
      const changes: Partial<LayerDefaults> = {};
      for (const [key, value] of Object.entries(defaults)) {
        if (!(DEFAULT_KINDS as readonly string[]).includes(key)) throw new Error(`the layer defaults are ${DEFAULT_KINDS.join(", ")}; not ${key}`);
        if (key === "enabled") {
          if (typeof value !== "boolean") throw new Error("enabled is true or false");
          changes.enabled = value;
        } else changes[key as Exclude<(typeof DEFAULT_KINDS)[number], "enabled">] = layerNumber(value);
      }
      await engine.setLayerDefaults(doc(), changes);
    },

    renameBody: async (body, title) => {
      const found = bodyIn(body, await state());
      const clean = nameText(title, "a title");
      await engine.setBodyAttributes(doc(), found.name, { name: clean === "" ? null : clean });
    },
    renameComponent: async (component, name) => {
      const found = await topComponent(component);
      const clean = nameText(name, "a name");
      if (clean === "") throw new Error("a component name is not empty");
      await engine.updateComponent(doc(), found.id, { name: clean });
    },
    attributes: (component) => attributesOf(component),
    setAttributes: async (values, component) => {
      if (!isObject(values)) throw new Error('the attributes are { title: value }, each a text, a number or true / false, as { Material: "S235", Mass: 1.2 }');
      const merged = await attributesOf(component);
      for (const [title, value] of Object.entries(values)) {
        if (typeof value !== "string" && typeof value !== "boolean" && (typeof value !== "number" || !Number.isFinite(value))) throw new Error(`the attribute ${title} is a text, a finite number or true / false`);
        merged[titleOf(title)] = value;
      }
      await storeAttributes(merged, component);
    },
    removeAttributes: async (titles, component) => {
      const held = await attributesOf(component);
      for (const title of listOf(titles)) {
        const clean = titleOf(title);
        if (!(clean in held)) throw new Error(`no attribute ${JSON.stringify(clean)}; attributes: ${quoted(Object.keys(held))}`);
        delete held[clean];
      }
      await storeAttributes(held, component);
    },
  };
}
