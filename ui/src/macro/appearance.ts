// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The methods of `part` for how objects look and what bodies are made of: Edit Object Display on bodies,
// faces, edges, features and components, visual materials, the physical materials of the part and the
// density of a body. Colours are those of the dialog: a name of its palette or "#rrggbb".
import { DISPLAY_PALETTE, LINE_FONTS, LINE_WIDTHS } from "../app/objectDisplay";
import type { EngineClient } from "../engine/client";
import type { AssemblyComponent, CsysPart, DisplayObject, LineFont, MaterialRecord, ObjectDisplaySettings, OccurrenceDisplay, Vec3, VisualMaterialRecord } from "../engine/types";

/** A body, face or edge by its name (part.names()), or one of these; a feature by id is a sketch, datum or curve, or the bodies it made. */
export type JournalDisplayObject =
  | string
  | { body: string }
  | { face: string }
  | { edge: string }
  | { feature: number; part?: CsysPart }
  /** A component of the current assembly by its id or the path of ids down to it; with `faces`, those faces of its part only. */
  | { component: number | number[]; faces?: string[] };

/** What setDisplay changes, each left out kept, null taking it back to the default. */
export interface JournalDisplay {
  /** A name of the palette (Default, Red, Orange, Yellow, Green, Cyan, Blue, Purple, Light Gray, Dark Gray) or "#rrggbb". */
  color?: string | null;
  /** 0 opaque to 100. */
  translucency?: number | null;
  /** Of edges and curves: solid, dashed, phantom, centerline, dotted, longDashed, dottedDashed. */
  font?: LineFont | null;
  /** Of edges and curves, mm: 0.13, 0.18 (normal), 0.25, 0.35, 0.5, 0.7, 1, 1.4, 2. */
  width?: number | null;
}

export interface JournalVisualMaterial {
  name: string;
  category: string;
  color: string;
  metalness: number;
  roughness: number;
  /** 0 opaque to 1 clear. */
  transmission: number;
  /** The library's, or one the part holds. */
  source: "library" | "part";
}

/** A physical material to save in the part: fields left out are those of `from` (a material of part.materials()), or of the one replaced. */
export interface JournalMaterialInput {
  name: string;
  from?: string;
  category?: string;
  /** kg/m3. */
  density?: number;
  /** Pa. */
  youngsModulus?: number;
  poissonRatio?: number;
  /** Pa. */
  yieldStrength?: number;
  tensileStrength?: number;
  /** 1/K. */
  thermalExpansion?: number;
  /** W/(m K). */
  thermalConductivity?: number;
  /** The colour a body of this material takes, as setDisplay's. */
  color?: string;
}

export interface JournalBodyLook {
  body: string;
  color?: string;
  translucency?: number;
  visualMaterial?: string;
  /** The faces with a display or a visual material of their own. */
  faces?: { face: string; color?: string; translucency?: number; visualMaterial?: string }[];
  /** Its own or the part's default. */
  material?: string;
  materialSource?: "body" | "part";
  /** kg/m3: the material's, the body's own, or 7830.64 by default. */
  density: number;
  densitySource: "material" | "body" | "default";
}

export interface JournalComponentLook {
  /** The path of ids down to it. */
  component: number[];
  name: string;
  color?: string;
  translucency?: number;
  visualMaterial?: string;
}

export interface JournalLooks {
  bodies: JournalBodyLook[];
  /** The components of the current assembly that have a display of their own. */
  components: JournalComponentLook[];
}

export interface AppearanceApi {
  /** Edit Object Display: the colour, translucency, line font and width of bodies, faces, edges, sketches, datums, curves and components, one or a list; a face takes colour and translucency only. */
  setDisplay(objects: JournalDisplayObject | JournalDisplayObject[], display: JournalDisplay): Promise<void>;
  /** The visual materials, the library's and the part's: how a body looks in shaded and rendered views. */
  visualMaterials(): Promise<JournalVisualMaterial[]>;
  /** Gives bodies, faces or components a visual material by its name; null takes it away. */
  setVisualMaterial(objects: JournalDisplayObject | JournalDisplayObject[], material: string | null): Promise<void>;
  /** Saves a physical material of the part's own, or replaces the one named `previous` (its bodies follow a new name); part.assignMaterial gives it to bodies. */
  saveMaterial(material: JournalMaterialInput, previous?: string): Promise<void>;
  /** Deletes a physical material of the part's own. */
  removeMaterial(name: string): Promise<void>;
  /** The density of bodies without a material, in kg/m3; null takes it away. A body with a material weighs by its material's. */
  setDensity(bodies: string | string[], density: number | null): Promise<void>;
  /** How each body and component looks and what each body is made of: colours as setDisplay takes them, densities in kg/m3. */
  looks(): Promise<JournalLooks>;
}

export const APPEARANCE_METHODS: readonly (keyof AppearanceApi)[] = ["setDisplay", "visualMaterials", "setVisualMaterial", "saveMaterial", "removeMaterial", "setDensity", "looks"];

export type AppearanceEngine = Pick<
  EngineClient,
  "documentState" | "entityNames" | "assemblyState" | "setObjectDisplay" | "setOccurrencesDisplay" | "visualMaterialLibrary" | "assignVisualMaterial" | "materialLibrary" | "saveMaterial" | "removeMaterial" | "setBodyAttributes"
>;

const COLOR_FORMS = `a name of the palette (${DISPLAY_PALETTE.map(([name]) => name).join(", ")}), "#rrggbb", or null for the default`;
const key = (name: string) => name.toLowerCase().replace(/grey/g, "gray").replace(/[^a-z0-9]/g, "");
const SHOWN = 8;

/** The colour of the engine, 0 to 1, from a name of the palette or "#rrggbb"; null for Default or null. */
export function colorOf(value: unknown): Vec3 | null {
  if (value === null) return null;
  if (typeof value === "string") {
    const named = DISPLAY_PALETTE.find(([name]) => key(name) === key(value));
    if (named) return named[0] === "Default" ? null : (named[1].map((each) => each / 255) as unknown as Vec3);
    const hex = /^#?([0-9a-f]{6})$/i.exec(value.trim());
    if (hex) {
      const number = parseInt(hex[1]!, 16);
      return [((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255];
    }
  }
  throw new Error(`a color is ${COLOR_FORMS}; not ${JSON.stringify(value) ?? "nothing"}`);
}

/** A colour of the engine as a journal gives it: its name in the palette, else "#rrggbb". */
export function colorText(color: readonly number[]): string {
  const rgb = color.map((each) => Math.round(Math.min(1, Math.max(0, each)) * 255));
  const named = DISPLAY_PALETTE.find(([name, each]) => name !== "Default" && each.every((value, at) => value === rgb[at]));
  return named ? named[0] : `#${rgb.map((each) => each.toString(16).padStart(2, "0")).join("")}`;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value === "") throw new Error(`${what} is a string`);
  return value;
};
const listed = (known: readonly string[], given: string) => {
  const start = given.toLowerCase().slice(0, 3);
  const near = known.filter((each) => each.toLowerCase().startsWith(start));
  const shown = (near.length > 0 ? near : known).slice(0, SHOWN);
  return `${shown.join(", ")}${(near.length > 0 ? near : known).length > SHOWN ? ", ..." : ""}`;
};
/** The faces a name designates: the face itself, or the pieces of a face split since, `<name>#<n>`. */
const designates = (known: readonly string[], name: string) => known.some((each) => each === name || each.startsWith(`${name}#`));

const flat = (components: readonly AssemblyComponent[]): AssemblyComponent[] => components.flatMap((each) => [each, ...flat(each.children ?? [])]);
const componentsText = (level: readonly AssemblyComponent[]) => (level.length === 0 ? "none" : level.map((each) => `${each.id} ${JSON.stringify(each.name || each.partName)}`).join(", "));

type Resolved = { objects: DisplayObject[]; components: { path: number[]; faces?: string[] }[] };

export function appearanceMethods(engine: AppearanceEngine, current: () => number): AppearanceApi {
  const doc = () => current();

  const componentPath = async (given: unknown): Promise<number[]> => {
    const path = (Array.isArray(given) ? given : [given]).map((each) => {
      if (!Number.isInteger(each) || (each as number) <= 0) throw new Error(`a component is its id from part.components(), or the list of ids down to a nested one; not ${JSON.stringify(given) ?? "nothing"}`);
      return each as number;
    });
    if (path.length === 0) throw new Error("a component is its id from part.components(), or the list of ids down to a nested one, not []");
    let level = (await engine.assemblyState(doc())).components;
    if (level.length === 0) throw new Error("the current part has no component: a component is set in the assembly that holds it");
    for (const step of path) {
      const found = level.find((each) => each.id === step);
      if (!found) throw new Error(`the current part has no component ${path.join("/")}; components${path.length > 1 ? ` at the level of ${step}` : ""}: ${componentsText(level)}`);
      level = found.children ?? [];
    }
    return path;
  };

  const resolve = async (given: unknown): Promise<Resolved> => {
    const list = Array.isArray(given) ? given : [given];
    if (list.length === 0) throw new Error("the objects are one at least: a body, face or edge name, { feature }, or { component }");
    const names = await engine.entityNames(doc());
    const bodies = names.bodies.map((each) => each.name);
    const out: Resolved = { objects: [], components: [] };
    const body = (name: string) => {
      if (!bodies.includes(name)) throw new Error(`the part has no body ${name}; its bodies: ${bodies.join(", ") || "none"}`);
      out.objects.push({ body: name });
    };
    const entity = (kind: "face" | "edge", name: string) => {
      const known = kind === "face" ? names.faces : names.edges;
      if (!designates(known, name)) throw new Error(`the part has no ${kind} ${name}; nearest: ${listed(known, name) || "none"}; part.names() lists them`);
      out.objects.push(kind === "face" ? { face: name } : { edge: name });
    };
    for (const each of list) {
      if (typeof each === "string") {
        if (bodies.includes(each)) out.objects.push({ body: each });
        else if (designates(names.faces, each)) out.objects.push({ face: each });
        else if (designates(names.edges, each)) out.objects.push({ edge: each });
        else throw new Error(`no body, face or edge ${each}; bodies: ${bodies.join(", ") || "none"}; faces and edges by part.names(), a component as { component: id }`);
      } else if (isObject(each) && "body" in each) body(text(each.body, "a body"));
      else if (isObject(each) && "face" in each) entity("face", text(each.face, "a face"));
      else if (isObject(each) && "edge" in each) entity("edge", text(each.edge, "an edge"));
      else if (isObject(each) && "feature" in each) {
        const id = each.feature;
        const features = (await engine.documentState(doc())).features;
        if (!Number.isInteger(id) || (id !== 0 && !features.some((feature) => feature.id === id))) throw new Error(`the part has no feature ${JSON.stringify(id)}; part.features() lists them`);
        const made = names.bodies.filter((owned) => owned.feature === id).map((owned) => owned.name);
        if (made.length > 0 && each.part === undefined) out.objects.push(...made.map((name) => ({ body: name })));
        else out.objects.push(each.part === undefined ? { feature: id as number } : { feature: id as number, part: each.part as CsysPart });
      } else if (isObject(each) && "component" in each) {
        const path = await componentPath(each.component);
        if (each.faces === undefined) out.components.push({ path });
        else {
          if (!Array.isArray(each.faces) || each.faces.length === 0 || each.faces.some((face) => typeof face !== "string")) throw new Error("the faces of a component are a list of face names of its part, as part.findFaces({ component }) gives them");
          out.components.push({ path, faces: each.faces as string[] });
        }
      } else throw new Error(`an object is a body, face or edge name, { body }, { face }, { edge }, { feature: id } or { component: id, faces? }; not ${JSON.stringify(each) ?? "nothing"}`);
    }
    return out;
  };

  const displayOf = (given: unknown): { [K in keyof ObjectDisplaySettings]?: ObjectDisplaySettings[K] | null } => {
    if (!isObject(given)) throw new Error("the display is an object { color, translucency, font, width }");
    const unknown = Object.keys(given).filter((each) => !["color", "translucency", "font", "width"].includes(each));
    if (unknown.length > 0) throw new Error(`a display has no ${unknown.join(", ")}; it takes color, translucency, font and width${unknown.some((each) => /material/i.test(each)) ? "; part.setVisualMaterial gives a visual material, part.assignMaterial a physical one" : ""}`);
    const out: { [K in keyof ObjectDisplaySettings]?: ObjectDisplaySettings[K] | null } = {};
    if ("color" in given) out.color = colorOf(given.color);
    if ("translucency" in given) {
      const value = given.translucency;
      if (value !== null && (typeof value !== "number" || !(value >= 0 && value <= 100))) throw new Error("a translucency is a number from 0 (opaque) to 100, or null");
      out.translucency = value === 0 ? null : (value as number | null);
    }
    if ("font" in given) {
      const fonts = LINE_FONTS.map(([font]) => font);
      if (given.font !== null && !fonts.includes(given.font as LineFont)) throw new Error(`a line font is ${fonts.join(", ")}, or null`);
      out.font = given.font === "solid" ? null : (given.font as LineFont | null);
    }
    if ("width" in given) {
      if (given.width !== null && !(LINE_WIDTHS as readonly unknown[]).includes(given.width)) throw new Error(`a line width is ${LINE_WIDTHS.join(", ")} mm, or null`);
      out.width = given.width as number | null;
    }
    if (Object.keys(out).length === 0) throw new Error("the display gives one of color, translucency, font, width at least");
    return out;
  };

  const visualLibrary = async (): Promise<{ record: VisualMaterialRecord; source: "library" | "part" }[]> => {
    const [library, state] = await Promise.all([engine.visualMaterialLibrary(), engine.documentState(doc())]);
    const held = state.visualMaterials ?? [];
    return [...held.map((record) => ({ record, source: "part" as const })), ...library.filter((each) => !held.some((own) => own.name === each.name)).map((record) => ({ record, source: "library" as const }))];
  };

  const physical = async () => {
    const [library, state] = await Promise.all([engine.materialLibrary(), engine.documentState(doc())]);
    return { library, own: (state.materials?.local ?? []).filter((each) => !each.library) };
  };

  const finitePositive = (value: unknown, what: string) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error(`${what} is a number above 0`);
    return value;
  };

  return {
    setDisplay: async (objects, display) => {
      const change = displayOf(display);
      const { objects: own, components } = await resolve(objects);
      const lines = "font" in change || "width" in change;
      if (lines && (own.some((each) => "face" in each) || components.some((each) => each.faces))) throw new Error("a face takes color and translucency only; font and width are of edges, curves and whole bodies");
      if (own.length > 0) await engine.setObjectDisplay(doc(), own, change);
      if (components.length === 0) return;
      const shaded: { [K in "color" | "translucency"]?: OccurrenceDisplay[K] | null } = {};
      if ("color" in change) shaded.color = change.color ?? null;
      if ("translucency" in change) shaded.translucency = change.translucency ?? null;
      await engine.setOccurrencesDisplay(doc(), components.map((each) => (each.faces ? { path: each.path, faces: each.faces, ...shaded } : { path: each.path, ...change })));
    },
    visualMaterials: async () =>
      (await visualLibrary()).map(({ record, source }) => ({ name: record.name, category: record.category, color: colorText(record.color), metalness: record.metalness, roughness: record.roughness, transmission: record.transmission, source })),
    setVisualMaterial: async (objects, material) => {
      let record: VisualMaterialRecord | null = null;
      let held = false;
      if (material !== null) {
        const name = text(material, "a visual material name");
        const all = await visualLibrary();
        const found = all.find((each) => each.record.name.toLowerCase() === name.toLowerCase());
        if (!found) throw new Error(`no visual material ${name}; nearest: ${listed(all.map((each) => each.record.name), name)}; part.visualMaterials() lists them`);
        record = found.record;
        held = found.source === "part";
      }
      const { objects: own, components } = await resolve(objects);
      if (own.some((each) => "edge" in each || "feature" in each)) throw new Error("a visual material is given to bodies, faces and components, not to edges, sketches or datums");
      if (components.some((each) => each.faces)) throw new Error("a component takes a visual material whole; for faces of its part, part.setWorkPart(component) first and give the faces by name");
      const bodies = own.flatMap((each) => ("body" in each ? [each.body] : []));
      const faces = own.flatMap((each) => ("face" in each ? [each.face] : []));
      if (bodies.length > 0 || faces.length > 0) await engine.assignVisualMaterial(doc(), { ...(bodies.length > 0 ? { bodies } : {}), ...(faces.length > 0 ? { faces } : {}) }, record && record.name, record && !held ? record : undefined);
      if (components.length > 0) await engine.setOccurrencesDisplay(doc(), components.map(({ path }) => ({ path, visualMaterial: record })));
    },
    saveMaterial: async (material, previous) => {
      if (!isObject(material)) throw new Error("a material is an object { name, from?, density?, youngsModulus?, poissonRatio?, thermalExpansion?, ... }");
      const name = text(material.name, "a material name").trim();
      const { library, own } = await physical();
      const findIn = (list: readonly MaterialRecord[], wanted: string) => list.find((each) => each.name.toLowerCase() === wanted.toLowerCase());
      let base: MaterialRecord | undefined;
      let replacing: string | undefined;
      if (previous !== undefined) {
        const replaced = text(previous, "the material replaced");
        base = findIn(own, replaced);
        replacing = base?.name;
        if (!base) throw new Error(findIn(library, replaced) ? `${replaced} is of the library and stays as it is: part.saveMaterial({ name: "My ${replaced}", from: ${JSON.stringify(replaced)}, ... }) makes a copy of the part's own` : `the part has no material ${replaced} of its own; its own: ${own.map((each) => each.name).join(", ") || "none"}`);
      }
      if (material.from !== undefined) {
        const from = text(material.from, "from, a material name");
        base = findIn(own, from) ?? findIn(library, from);
        if (!base) throw new Error(`no material ${from}; nearest: ${listed([...library, ...own].map((each) => each.name), from)}; part.materials() lists them`);
      }
      const ofLibrary = findIn(library, name);
      if (ofLibrary) throw new Error(`${ofLibrary.name} is a material of the library: give another name`);
      const clash = previous !== undefined && name.toLowerCase() === previous.toLowerCase() ? undefined : findIn(own, name);
      if (clash) throw new Error(`the part has a material ${clash.name}: part.saveMaterial(material, ${JSON.stringify(clash.name)}) replaces it`);
      const field = (name: keyof JournalMaterialInput) => (material[name] !== undefined ? material[name] : base?.[name as keyof MaterialRecord]);
      const missing = (["density", "youngsModulus", "poissonRatio", "thermalExpansion"] as const).filter((each) => field(each) === undefined);
      if (missing.length > 0) throw new Error(`a new material gives ${missing.join(", ")}, or takes them from a material: { name, from: "Steel S235JR", density: 7900 }`);
      const record: MaterialRecord = {
        name,
        category: material.category === undefined ? (base?.category ?? "Other") : text(material.category, "a category"),
        density: finitePositive(field("density"), "a density, in kg/m3,"),
        youngsModulus: finitePositive(field("youngsModulus"), "a Young's modulus, in Pa,"),
        poissonRatio: field("poissonRatio") as number,
        thermalExpansion: field("thermalExpansion") as number,
        color: material.color === undefined ? (base?.color ?? [0.7, 0.7, 0.7]) : (colorOf(material.color) ?? [0.7, 0.7, 0.7]),
      };
      if (typeof record.poissonRatio !== "number" || !(record.poissonRatio > -1 && record.poissonRatio < 0.5)) throw new Error("a Poisson's ratio is a number above -1 and below 0.5");
      if (typeof record.thermalExpansion !== "number" || !Number.isFinite(record.thermalExpansion)) throw new Error("a thermal expansion, in 1/K, is a number");
      for (const optional of ["yieldStrength", "tensileStrength", "thermalConductivity"] as const) {
        const value = field(optional);
        if (value !== undefined) record[optional] = finitePositive(value, optional);
      }
      await engine.saveMaterial(doc(), record, replacing);
    },
    removeMaterial: async (given) => {
      const name = text(given, "a material name");
      const { library, own } = await physical();
      const found = own.find((each) => each.name.toLowerCase() === name.toLowerCase());
      if (!found) throw new Error(library.some((each) => each.name.toLowerCase() === name.toLowerCase()) ? `${name} is of the library, which is not deleted from` : `the part has no material ${name} of its own; its own: ${own.map((each) => each.name).join(", ") || "none"}`);
      await engine.removeMaterial(doc(), found.name);
    },
    setDensity: async (given, density) => {
      if (density !== null && (typeof density !== "number" || !Number.isFinite(density) || density <= 0)) throw new Error("a density is a number above 0 in kg/m3 (steel 7850), or null");
      const names = Array.isArray(given) ? given : [given];
      if (names.length === 0 || names.some((each) => typeof each !== "string")) throw new Error("the bodies are one body name at least");
      const state = await engine.documentState(doc());
      for (const name of names) {
        const body = state.bodies.find((each) => each.name === name);
        if (!body) throw new Error(`the part has no body ${name}; its bodies: ${state.bodies.map((each) => each.name).join(", ") || "none"}`);
        if (density !== null && body.material?.densitySource === "material")
          throw new Error(`${name} weighs by its material ${body.material.name} (${Math.round(body.material.density)} kg/m3): part.assignMaterial gives it another, part.saveMaterial makes one of the density wanted`);
      }
      for (const name of names as string[]) await engine.setBodyAttributes(doc(), name, { density: density === null ? null : density / 1e9 });
    },
    looks: async () => {
      const [state, assembly] = await Promise.all([engine.documentState(doc()), engine.assemblyState(doc())]);
      const bodies = state.bodies.map((body): JournalBodyLook => {
        const attributes = body.attributes ?? {};
        const faces = new Map<string, NonNullable<JournalBodyLook["faces"]>[number]>();
        const face = (name: string) => faces.get(name) ?? faces.set(name, { face: name }).get(name)!;
        for (const [name, own] of Object.entries(attributes.faceDisplay ?? {})) {
          if (own.color) face(name).color = colorText(own.color);
          if (own.translucency) face(name).translucency = own.translucency;
        }
        // A face with a colour of its own is listed among the visual faces too, under a material without a name.
        for (const each of body.visual?.faces ?? []) if (each.material.name) face(each.name).visualMaterial = each.material.name;
        const material = body.material;
        return {
          body: body.name,
          ...(attributes.color ? { color: colorText(attributes.color) } : {}),
          ...(attributes.translucency ? { translucency: attributes.translucency } : {}),
          ...(body.visual?.source === "body" && body.visual.material ? { visualMaterial: body.visual.material.name } : {}),
          ...(faces.size > 0 ? { faces: [...faces.values()] } : {}),
          ...(material?.name ? { material: material.name, ...(material.source ? { materialSource: material.source } : {}) } : {}),
          density: material?.density ?? 7830.64,
          densitySource: material?.densitySource ?? "default",
        };
      });
      const components = flat(assembly.components).flatMap((each): JournalComponentLook[] => {
        const own = each.path.length > 1 ? (each.occurrenceDisplay ?? {}) : each;
        if (!own.color && !own.translucency && !own.visualMaterial) return [];
        return [{ component: [...each.path], name: each.name || each.partName, ...(own.color ? { color: colorText(own.color) } : {}), ...(own.translucency ? { translucency: own.translucency } : {}), ...(own.visualMaterial ? { visualMaterial: own.visualMaterial.name } : {}) }];
      });
      return { bodies, components };
    },
  };
}
