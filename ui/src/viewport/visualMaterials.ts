// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BodyVisual, SurfaceTexture, Vec3, VisualMaterialRecord } from "../engine/types";
import type { Rgb } from "../theme";
import { surfaceFinish, type RenderStyle } from "./rendering";

/** What the view takes of a visual material. Outside Studio, transmission is shown as `opacity`. */
export interface Finish {
  colour: Rgb;
  metalness: number;
  roughness: number;
  opacity: number;
  transmission: number;
  ior: number;
  clearcoat: number;
  clearcoatRoughness: number;
  texture?: SurfaceTexture;
}

export interface Physics {
  transmission: number;
  ior: number;
  clearcoat: number;
  clearcoatRoughness: number;
}

/**
 * The properties a physical material draws in Studio, or null where a standard one shows the same:
 * transmission costs a pass of the opaque objects per frame, so it is taken only where a material has it.
 */
export function studioPhysics(finish: Finish | null, style: RenderStyle): Physics | null {
  if (style !== "studio" || !finish || (finish.transmission <= 0 && finish.clearcoat <= 0)) return null;
  return { transmission: finish.transmission, ior: finish.ior, clearcoat: finish.clearcoat, clearcoatRoughness: finish.clearcoatRoughness };
}

/**
 * Outside Studio no environment is reflected, and a metal, whose colour is all reflection, would draw black: its
 * metalness is capped so that the lights show its colour, with a broad highlight. Studio and the path tracer keep it.
 */
export const SHADED_METALNESS = 0.3;
export const SHADED_MIN_ROUGHNESS = 0.35;

/** How a face of `own` finish reflects in `style`; without a finish, the style's own surface. */
export function rasterSurface(own: Finish | null, style: RenderStyle): { roughness: number; metalness: number; envMapIntensity: number } {
  const plain = surfaceFinish(style);
  if (!own) return plain;
  if (style === "studio") return { roughness: own.roughness, metalness: own.metalness, envMapIntensity: plain.envMapIntensity };
  const metal = own.metalness > SHADED_METALNESS;
  return { roughness: metal ? Math.max(own.roughness, SHADED_MIN_ROUGHNESS) : own.roughness, metalness: Math.min(own.metalness, SHADED_METALNESS), envMapIntensity: plain.envMapIntensity };
}

export function finishOf(record: VisualMaterialRecord): Finish {
  return {
    colour: [Math.round(record.color[0] * 255), Math.round(record.color[1] * 255), Math.round(record.color[2] * 255)],
    metalness: record.metalness,
    roughness: record.roughness,
    opacity: 1 - 0.75 * record.transmission,
    transmission: record.transmission,
    ior: record.ior,
    clearcoat: record.clearcoat,
    clearcoatRoughness: record.clearcoatRoughness,
    ...(record.texture ? { texture: record.texture } : {}),
  };
}

/**
 * The aspect a body is drawn with: its own visual material in every shaded style, the default aspect of its
 * physical material only in Studio, so that the colours of Edit Object Display stay those of the plain shaded styles.
 */
export function bodyAspect(visual: BodyVisual | undefined, style: RenderStyle): VisualMaterialRecord | null {
  if (!visual?.material) return null;
  return style === "studio" || visual.source === "body" ? visual.material : null;
}

export interface BodyAppearance {
  aspect: VisualMaterialRecord | null;
  finish: Finish | null;
  colour: Rgb;
}

/**
 * The one place a body's look is decided, for the rasteriser and the path tracer alike: the visual
 * material its aspect gives wins over the colour of Edit Object Display, which wins over the default.
 * A draft analysis colours the faces itself.
 */
export function bodyAppearance(body: { visual?: BodyVisual; colour?: Rgb; sheet?: boolean }, style: RenderStyle, defaults: { body: Rgb; sheet: Rgb }, analysed = false): BodyAppearance {
  const aspect = analysed ? null : bodyAspect(body.visual, style);
  const finish = aspect ? finishOf(aspect) : null;
  return { aspect, finish, colour: finish?.colour ?? body.colour ?? (body.sheet ? defaults.sheet : defaults.body) };
}

export interface Group {
  start: number;
  count: number;
  /** 0 for the body, 1 + the index in `faces` for a face with its own material. */
  material: number;
}

/** Index runs of the body from `low` to `high`, the faces with their own material cut out of the body's runs. */
export function faceGroups(low: number, high: number, faces: { first: number; count: number }[]): Group[] {
  const own = faces.map((face, index) => ({ ...face, material: index + 1 })).filter((face) => face.count > 0 && face.first >= low && face.first + face.count <= high);
  own.sort((a, b) => a.first - b.first);
  const groups: Group[] = [];
  let at = low;
  for (const face of own) {
    if (face.first > at) groups.push({ start: at, count: face.first - at, material: 0 });
    groups.push({ start: face.first, count: face.count, material: face.material });
    at = face.first + face.count;
  }
  if (high > at) groups.push({ start: at, count: high - at, material: 0 });
  return groups;
}

/** What the view needs of a body of a part to draw it with its look at an occurrence. */
export interface BodyLook {
  firstFace: number;
  faceCount: number;
  visual?: BodyVisual;
  /** The colour (0 to 1) and translucency (0 to 100) of Edit Object Display, which the body has apart from any visual material. */
  colour?: Vec3;
  translucency?: number;
}

/** The look a plain colour and translucency give a body: opacity follows `finishOf`, which takes 0.75 of the transmission. */
export function colourLook(colour: Vec3, translucency: number | undefined): VisualMaterialRecord {
  return { name: "", category: "", color: colour, metalness: 0, roughness: 0.5, transmission: Math.min(1, (translucency ?? 0) / 100 / 0.75), ior: 1.5, clearcoat: 0, clearcoatRoughness: 0.1 };
}

/** The visual material each face is drawn with in `style`, by face id: a face's own over its body's. */
export function faceLooks(bodies: readonly BodyLook[], style: RenderStyle): Map<number, VisualMaterialRecord> {
  const looks = new Map<number, VisualMaterialRecord>();
  for (const body of bodies) {
    const aspect = bodyAspect(body.visual, style) ?? (body.visual?.source === "body" || !body.colour ? null : colourLook(body.colour, body.translucency));
    if (aspect) for (let id = body.firstFace; id < body.firstFace + body.faceCount; id++) looks.set(id, aspect);
    for (const face of body.visual?.faces ?? []) looks.set(face.id, face.material);
  }
  return looks;
}

/** A mesh cut into index runs by look: material 0 for the faces without one, k + 1 for `materials[k]`. */
export interface MeshLook {
  groups: Group[];
  materials: VisualMaterialRecord[];
  /** Short, and different for different groups or materials: it names the batch drawn with them. */
  key: string;
  /** The colour of the faces without a look, the theme's body colour when absent. */
  base?: Rgb;
}

/** The runs of a mesh's faces (triplets of face id, first index, index count) by look, or null when no face has one. */
export function meshLook(faceRanges: ArrayLike<number>, looks: ReadonlyMap<number, VisualMaterialRecord>): MeshLook | null {
  if (looks.size === 0) return null;
  const materials: VisualMaterialRecord[] = [];
  const indexOf = new Map<string, number>();
  const faces: { first: number; count: number; material: number }[] = [];
  for (let i = 0; i + 2 < faceRanges.length; i += 3) {
    const look = looks.get(faceRanges[i]!);
    let material = 0;
    if (look) {
      const text = JSON.stringify(look);
      material = indexOf.get(text) ?? 0;
      if (material === 0) {
        materials.push(look);
        material = materials.length;
        indexOf.set(text, material);
      }
    }
    if (faceRanges[i + 2]! > 0) faces.push({ first: faceRanges[i + 1]!, count: faceRanges[i + 2]!, material });
  }
  if (materials.length === 0) return null;
  faces.sort((a, b) => a.first - b.first);
  const groups: Group[] = [];
  for (const face of faces) {
    const last = groups.at(-1);
    if (last && last.material === face.material && last.start + last.count === face.first) last.count += face.count;
    else groups.push({ start: face.first, count: face.count, material: face.material });
  }
  const text = JSON.stringify([groups, materials]);
  let hash = 0;
  for (let k = 0; k < text.length; k++) hash = (Math.imul(hash, 31) + text.charCodeAt(k)) | 0;
  return { groups, materials, key: `${(hash >>> 0).toString(36)}-${text.length}` };
}

/** `amount` of the way from `colour` to `toward`, channel by channel (0 to 255). */
export const blend = (colour: readonly number[], toward: readonly number[], amount: number): [number, number, number] => [0, 1, 2].map((i) => Math.round(colour[i]! + (toward[i]! - colour[i]!) * amount)) as [number, number, number];

/** How far an occurrence outside the work part goes from its own colour to the de-emphasis grey. */
export const DEEMPHASIS = 0.8;

/**
 * The colours an occurrence's faces are drawn with: one colour (an override of the occurrence, or none
 * to show), else its looks. Outside the work part every source is blended toward `grey` by
 * `DEEMPHASIS`, looks included, so that de-emphasis is the same whatever gives a component its colour
 * and the colours come back unchanged with the emphasis.
 */
export function occurrenceTone(occurrence: { dimmed?: boolean | undefined; colour?: Rgb | undefined; looks?: readonly BodyLook[] | undefined }, shaded: boolean, body: Rgb, grey: Rgb): { plain: Rgb; withLooks: boolean } {
  const own = occurrence.colour ?? body;
  return { plain: occurrence.dimmed ? blend(own, grey, DEEMPHASIS) : own, withLooks: shaded && occurrence.colour === undefined && occurrence.looks !== undefined };
}

/** The looks of `faceLooks` blended toward `grey` as `occurrenceTone` blends a colour. */
export function deemphasisedLooks(looks: ReadonlyMap<number, VisualMaterialRecord>, grey: Rgb): Map<number, VisualMaterialRecord> {
  const toward = grey.map((channel) => channel / 255);
  const dull = (record: VisualMaterialRecord): VisualMaterialRecord => ({ ...record, color: [0, 1, 2].map((i) => record.color[i]! + (toward[i]! - record.color[i]!) * DEEMPHASIS) as Vec3 });
  const done = new Map<VisualMaterialRecord, VisualMaterialRecord>();
  return new Map([...looks].map(([face, record]) => [face, done.get(record) ?? done.set(record, dull(record)).get(record)!]));
}

/**
 * The looks of an occurrence outside the work part: its materials blended, the faces without a look in
 * `base`, the blended body colour. Its key differs from the look's own, so that the two never share a batch.
 */
export function deemphasisedMeshLook(faceRanges: ArrayLike<number>, looks: ReadonlyMap<number, VisualMaterialRecord>, grey: Rgb, base: Rgb): MeshLook | null {
  const look = meshLook(faceRanges, deemphasisedLooks(looks, grey));
  return look && { ...look, base, key: `${look.key}-d${base.join(".")}` };
}
