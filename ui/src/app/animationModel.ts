// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { Matrix4, Quaternion, Vector3 } from "three";
import type { Vec3 } from "../engine/types";
import type { Rgb } from "../theme";

export type Easing = "linear" | "easeIn" | "easeOut" | "easeInOut";
export const EASINGS: [Easing, string][] = [["linear", "Linear"], ["easeIn", "Ease In"], ["easeOut", "Ease Out"], ["easeInOut", "Ease In and Out"]];

/** The share of the way at a share of the time, both from 0 to 1. */
export function eased(easing: Easing | undefined, t: number): number {
  if (easing === "easeIn") return t * t;
  if (easing === "easeOut") return 1 - (1 - t) * (1 - t);
  if (easing === "easeInOut") return t * t * (3 - 2 * t);
  return t;
}

/** A stretch of the timeline: from `start` over `duration` seconds, eased, optionally there and back. */
export interface Span {
  start: number;
  duration: number;
  easing?: Easing;
  backAndForth?: boolean;
}

/** How far along a span is at a time, from 0 to 1: 0 before it starts, its last share after it ends. */
export function spanShare(span: Span, time: number): number {
  const along = Math.min(1, Math.max(0, (time - span.start) / span.duration));
  return eased(span.easing, span.backAndForth ? 1 - Math.abs(2 * along - 1) : along);
}

/**
 * One track drives an expression (of the displayed part, or of the part of a component, named by its identity in
 * `part`) or the value of a constraint of the assembly, from `from` to `to`, linearly, over `duration` seconds
 * from `start`; with `backAndForth`, it comes back to `from` by the end.
 */
export interface AnimationTrack extends Span {
  expression?: string;
  part?: string;
  constraint?: number;
  from: number;
  to: number;
}

/** The view at a time: the views between two keys are eased into the later one. */
export interface CameraKey {
  time: number;
  orientation: [number, number, number, number];
  centre: [number, number, number];
  half: number;
  easing?: Easing;
}

/**
 * Effects act, as it is drawn, on a top component of the displayed assembly by its id or on a body of the displayed part
 * by its name; a section cuts the whole view. The model is not changed.
 */
interface EffectSpan extends Span {
  component?: number;
  body?: string;
}
/** A move along `direction` by `distance`, turning by `spin` degrees about that direction through the target's origin. */
export interface MoveEffect extends EffectSpan {
  kind: "move";
  direction: [number, number, number];
  distance: number;
  spin: number;
}
/** Translucency from 0 (opaque) to 100. */
export interface TranslucencyEffect extends EffectSpan {
  kind: "translucency";
  from: number;
  to: number;
}
/** Colours as `#rrggbb`, mixed channel by channel. */
export interface ColourEffect extends EffectSpan {
  kind: "colour";
  from: string;
  to: string;
}
/**
 * Along a polyline taken from edges when the effect was made: the point of the target at the start of the path is carried
 * along it; `follow` also turns the target as the direction of the path turns.
 */
export interface PathEffect extends EffectSpan {
  kind: "path";
  points: Vec3[];
  orientation: PathOrientation;
}
/** A cut of the view square to `direction`, its plane going from `from` to `to` along it from the middle of the model. */
export interface SectionEffect extends Span {
  kind: "section";
  direction: [number, number, number];
  from: number;
  to: number;
}
export type AnimationEffect = MoveEffect | TranslucencyEffect | ColourEffect | PathEffect | SectionEffect;
export type PathOrientation = "fixed" | "follow";
export const PATH_ORIENTATIONS: [PathOrientation, string][] = [["fixed", "Fixed"], ["follow", "Follow Path"]];
export const MAX_PATH_POINTS = 4096;

/** Who an effect acts on, as `effectsAt` keys it: `c:` and a component id, `b:` and a body name, or "" for a section. */
export const targetKey = (effect: AnimationEffect): string => (effect.kind === "section" ? "" : effect.body !== undefined ? `b:${effect.body}` : `c:${effect.component}`);

export interface AnimationStudy {
  name: string;
  fps: number;
  duration: number;
  tracks: AnimationTrack[];
  camera?: CameraKey[];
  effects?: AnimationEffect[];
}

export const DEFAULT_STUDY: AnimationStudy = { name: "Animation1", fps: 24, duration: 2, tracks: [] };
export const MAX_FRAMES = 3600;

export const driveKey = (track: Pick<AnimationTrack, "expression" | "part" | "constraint">): string => (track.constraint !== undefined ? `c:${track.constraint}` : `e:${track.part ?? ""}:${track.expression ?? ""}`);

export const frameCount = (study: Pick<AnimationStudy, "fps" | "duration">): number => Math.min(MAX_FRAMES, Math.max(1, Math.round(study.duration * study.fps) + 1));
export const frameTime = (study: Pick<AnimationStudy, "fps">, frame: number): number => frame / study.fps;
export const tracksEnd = (tracks: readonly Span[]): number => tracks.reduce((end, track) => Math.max(end, track.start + track.duration), 0);
/** Where the last track, effect or camera key of a study ends. */
export const studyEnd = (study: Pick<AnimationStudy, "tracks" | "camera" | "effects">): number => Math.max(tracksEnd(study.tracks), tracksEnd(study.effects ?? []), ...(study.camera ?? []).map((key) => key.time));

/** What the engine computes: a change of anything else keeps the frames computed. */
export const engineKey = (study: AnimationStudy): string => JSON.stringify([study.fps, study.duration, study.tracks]);

/** The value of one track at a time: `from` before it starts, its last value after it ends. */
export const trackValue = (track: AnimationTrack, time: number): number => track.from + (track.to - track.from) * spanShare(track, time);

/**
 * The value of each drive at a time. Tracks of one drive follow one another: the one started last holds it, and
 * before the first starts the drive stands at that track's `from`. Tracks of different drives run in parallel.
 */
export function driveValues(tracks: readonly AnimationTrack[], time: number): Map<string, number> {
  const byDrive = new Map<string, AnimationTrack[]>();
  for (const track of tracks) byDrive.set(driveKey(track), [...(byDrive.get(driveKey(track)) ?? []), track]);
  const values = new Map<string, number>();
  for (const [key, held] of byDrive) {
    const ordered = [...held].sort((a, b) => a.start - b.start);
    const leading = ordered.filter((track) => track.start <= time).at(-1) ?? ordered[0]!;
    values.set(key, trackValue(leading, time));
  }
  return values;
}

/** The distinct drives of a study, in the order of their first track. */
export function drivesOf(tracks: readonly AnimationTrack[]): AnimationTrack[] {
  const seen = new Set<string>();
  return tracks.filter((track) => !seen.has(driveKey(track)) && Boolean(seen.add(driveKey(track))));
}

/** For each frame, the value of each drive of `drivesOf`, in that order. */
export function frameValues(study: AnimationStudy): number[][] {
  const drives = drivesOf(study.tracks).map(driveKey);
  return Array.from({ length: frameCount(study) }, (_, frame) => {
    const values = driveValues(study.tracks, frameTime(study, frame));
    return drives.map((key) => values.get(key)!);
  });
}

/** Each track after the one before it, in their order. */
export function inSequence(tracks: readonly AnimationTrack[]): AnimationTrack[] {
  let at = 0;
  return tracks.map((track) => {
    const placed = { ...track, start: at };
    at += track.duration;
    return placed;
  });
}

/** Every track from the start. */
export const inParallel = (tracks: readonly AnimationTrack[]): AnimationTrack[] => tracks.map((track) => ({ ...track, start: 0 }));

/** A span dragged on the timeline by `delta` seconds, whole or by its end, kept on frames. */
export function draggedSpan(span: Span, how: "move" | "end", delta: number, fps: number): Pick<Span, "start" | "duration"> {
  const snap = (time: number) => Math.round(time * fps) / fps;
  if (how === "move") return { start: Math.max(0, snap(span.start + delta)), duration: span.duration };
  return { start: span.start, duration: Math.max(1 / fps, snap(span.start + span.duration + delta) - span.start) };
}

/** The view at a time from the keys: the first before it, the last after it, slerped and eased between. */
export function cameraAt(keys: readonly CameraKey[], time: number): Pick<CameraKey, "orientation" | "centre" | "half"> | null {
  const sorted = [...keys].sort((a, b) => a.time - b.time);
  const next = sorted.findIndex((key) => key.time > time);
  const before = next < 0 ? sorted.at(-1) : sorted[next - 1];
  const after = next < 0 ? undefined : sorted[next];
  if (!before || !after) return before ?? after ?? null;
  const t = eased(after.easing, (time - before.time) / (after.time - before.time));
  const orientation = new Quaternion().slerpQuaternions(new Quaternion(...before.orientation), new Quaternion(...after.orientation), t);
  const centre = new Vector3(...before.centre).lerp(new Vector3(...after.centre), t);
  return { orientation: [orientation.x, orientation.y, orientation.z, orientation.w], centre: [centre.x, centre.y, centre.z], half: before.half * Math.pow(after.half / before.half, t) };
}

/** The keys with `key` added, in the place of one at the same time. */
export const withKey = (keys: readonly CameraKey[], key: CameraKey): CameraKey[] => [...keys.filter((each) => Math.abs(each.time - key.time) > 1e-6), key].sort((a, b) => a.time - b.time);

/**
 * The point at a share of a polyline's length and the direction there. Directions at the inner points are the mean of the
 * segments meeting there, blended along each segment, so that a target following a sampled curve turns smoothly.
 */
export function alongPath(points: readonly Vec3[], share: number): { at: Vector3; tangent: Vector3 } {
  const at = points.map((point) => new Vector3(...point));
  const segments = at.slice(1).map((point, k) => point.clone().sub(at[k]!));
  const lengths = segments.map((segment) => segment.length());
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (total === 0) return { at: at[0]?.clone() ?? new Vector3(), tangent: new Vector3(1, 0, 0) };
  const directions = segments.map((segment, k) => (lengths[k]! > 0 ? segment.clone().divideScalar(lengths[k]!) : null));
  const tangentAt = (vertex: number) => {
    const before = directions.slice(0, vertex).reverse().find(Boolean);
    const after = directions.slice(vertex).find(Boolean);
    return before && after ? before.clone().add(after).normalize() : (before ?? after)!.clone();
  };
  let left = Math.min(1, Math.max(0, share)) * total;
  let k = 0;
  while (k < lengths.length - 1 && left > lengths[k]!) left -= lengths[k++]!;
  const fraction = lengths[k]! > 0 ? Math.min(1, left / lengths[k]!) : 0;
  const tangent = tangentAt(k).lerp(tangentAt(k + 1), fraction);
  return { at: at[k]!.clone().lerp(at[k + 1]!, fraction), tangent: tangent.lengthSq() > 0 ? tangent.normalize() : directions.find(Boolean)!.clone() };
}

/** The motion of a path effect at a share of its way, sixteen numbers column by column. */
export function pathMotion(effect: Pick<PathEffect, "points" | "orientation">, share: number): Matrix4 {
  const start = alongPath(effect.points, 0);
  const now = alongPath(effect.points, share);
  if (effect.orientation === "fixed") return new Matrix4().makeTranslation(now.at.x - start.at.x, now.at.y - start.at.y, now.at.z - start.at.z);
  const turn = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(start.tangent, now.tangent));
  return new Matrix4().makeTranslation(now.at.x, now.at.y, now.at.z).multiply(turn).multiply(new Matrix4().makeTranslation(-start.at.x, -start.at.y, -start.at.z));
}

/**
 * Polylines of edges joined end to end in their order, each turned to start where the path so far ends; points closer
 * than a micron to the one before are dropped, and a longer path is thinned to `MAX_PATH_POINTS`.
 */
export function chainedPath(polylines: readonly (readonly Vec3[])[]): Vec3[] {
  const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const path: Vec3[] = [];
  for (const line of polylines.filter((each) => each.length > 0)) {
    const next = [...line];
    if (path.length === 0 && polylines.length > 1) {
      const second = polylines.find((each) => each !== line && each.length > 0);
      const nearest = (point: Vec3) => (second ? Math.min(distance(point, second[0]!), distance(point, second.at(-1)!)) : 0);
      if (second && nearest(next[0]!) < nearest(next.at(-1)!)) next.reverse();
    } else if (path.length > 0 && distance(path.at(-1)!, next.at(-1)!) < distance(path.at(-1)!, next[0]!)) next.reverse();
    for (const point of next) if (path.length === 0 || distance(path.at(-1)!, point) > 1e-3) path.push([...point]);
  }
  if (path.length <= MAX_PATH_POINTS) return path;
  const step = (path.length - 1) / (MAX_PATH_POINTS - 1);
  return Array.from({ length: MAX_PATH_POINTS }, (_, k) => path[Math.round(k * step)]!);
}

/** `#rrggbb` as three channels from 0 to 1, or null. */
export function hexRgb(text: string): Rgb | null {
  const found = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text);
  return found ? [parseInt(found[1]!, 16) / 255, parseInt(found[2]!, 16) / 255, parseInt(found[3]!, 16) / 255] : null;
}

export interface EffectsShown {
  /** By `targetKey`: the motion over where the target stands, sixteen numbers column by column. */
  moves: Map<string, number[]>;
  translucency: Map<string, number>;
  colour: Map<string, Rgb>;
  section: { direction: Vec3; offset: number } | null;
}

/**
 * At a time, for each target an effect acts on: the motion that carries it (in the coordinates it is drawn in), its
 * translucency and its colour, and the section of the view. Moves and paths of one target add up in the order they start,
 * a move turning about the origin where the ones before left it; translucencies of one target, its colours and the
 * sections follow one another as tracks of one drive do. `origins` gives where each target's origin stands, by `targetKey`.
 */
export function effectsAt(effects: readonly AnimationEffect[], time: number, origins: ReadonlyMap<string, readonly number[]>): EffectsShown {
  const shown: EffectsShown = { moves: new Map(), translucency: new Map(), colour: new Map(), section: null };
  const pivots = new Map<string, Vector3>();
  const held = (map: Map<string, unknown>, key: string, effect: Span) => effect.start <= time || !map.has(key);
  let sectionHeld = false;
  for (const effect of [...effects].sort((a, b) => a.start - b.start)) {
    const share = spanShare(effect, time);
    const key = targetKey(effect);
    if (effect.kind === "translucency") {
      if (held(shown.translucency, key, effect)) shown.translucency.set(key, effect.from + (effect.to - effect.from) * share);
      continue;
    }
    if (effect.kind === "colour") {
      const [from, to] = [hexRgb(effect.from), hexRgb(effect.to)];
      if (from && to && held(shown.colour, key, effect)) shown.colour.set(key, [0, 1, 2].map((k) => from[k]! + (to[k]! - from[k]!) * share) as unknown as Rgb);
      continue;
    }
    if (effect.kind === "section") {
      const direction = new Vector3(...effect.direction);
      if (direction.lengthSq() > 0 && (effect.start <= time || !sectionHeld)) shown.section = { direction: direction.normalize().toArray(), offset: effect.from + (effect.to - effect.from) * share };
      sectionHeld = true;
      continue;
    }
    const origin = origins.get(key);
    const pivot = pivots.get(key) ?? (origin?.length === 3 ? new Vector3().fromArray(origin) : new Vector3());
    let motion: Matrix4;
    if (effect.kind === "path") {
      if (effect.points.length < 2) continue;
      motion = pathMotion(effect, share);
    } else {
      const axis = new Vector3(...effect.direction);
      if (axis.lengthSq() === 0) continue;
      axis.normalize();
      const shift = axis.clone().multiplyScalar(effect.distance * share);
      motion = new Matrix4().makeTranslation(pivot.x + shift.x, pivot.y + shift.y, pivot.z + shift.z).multiply(new Matrix4().makeRotationAxis(axis, (effect.spin * share * Math.PI) / 180)).multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    }
    pivots.set(key, pivot.applyMatrix4(motion));
    const before = shown.moves.get(key);
    shown.moves.set(key, (before ? motion.multiply(new Matrix4().fromArray(before)) : motion).toArray());
  }
  return shown;
}

const isEasing = (value: unknown): value is Easing => EASINGS.some(([easing]) => easing === value);
const numbers = (value: unknown, length: number): value is number[] => Array.isArray(value) && value.length === length && value.every((each) => Number.isFinite(each));

/** A study as a file keeps it, its camera keys and effects read leniently: an entry that does not read is left out. */
export function readStudy(stored: { name: string; fps: number; duration: number; tracks: object[]; camera?: unknown[]; effects?: unknown[] }): AnimationStudy {
  const easing = (entry: Record<string, unknown>) => (isEasing(entry.easing) && entry.easing !== "linear" ? { easing: entry.easing } : {});
  const objects = (list: readonly unknown[] | undefined) => (list ?? []).filter((entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null);
  const camera = objects(stored.camera).flatMap((key): CameraKey[] =>
    Number(key.time) >= 0 && numbers(key.orientation, 4) && numbers(key.centre, 3) && Number(key.half) > 0 ? [{ time: Number(key.time), orientation: [...key.orientation] as CameraKey["orientation"], centre: [...key.centre] as CameraKey["centre"], half: Number(key.half), ...easing(key) }] : [],
  );
  const effects = objects(stored.effects).flatMap((entry): AnimationEffect[] => {
    const span = { start: Number(entry.start), duration: Number(entry.duration), ...easing(entry), ...(entry.backAndForth === true ? { backAndForth: true } : {}) };
    if (!(span.start >= 0) || !(span.duration > 0)) return [];
    if (entry.kind === "section") return numbers(entry.direction, 3) && Number.isFinite(entry.from) && Number.isFinite(entry.to) ? [{ ...span, kind: "section", direction: [...entry.direction] as SectionEffect["direction"], from: Number(entry.from), to: Number(entry.to) }] : [];
    const target = Number.isInteger(entry.component) ? { component: Number(entry.component) } : typeof entry.body === "string" && entry.body !== "" ? { body: entry.body } : null;
    if (!target) return [];
    const base = { ...target, ...span };
    if (entry.kind === "move" && numbers(entry.direction, 3) && Number.isFinite(entry.distance) && Number.isFinite(entry.spin)) return [{ ...base, kind: "move", direction: [...entry.direction] as MoveEffect["direction"], distance: Number(entry.distance), spin: Number(entry.spin) }];
    if (entry.kind === "translucency" && Number.isFinite(entry.from) && Number.isFinite(entry.to)) return [{ ...base, kind: "translucency", from: Number(entry.from), to: Number(entry.to) }];
    if (entry.kind === "colour" && typeof entry.from === "string" && typeof entry.to === "string" && hexRgb(entry.from) && hexRgb(entry.to)) return [{ ...base, kind: "colour", from: entry.from, to: entry.to }];
    if (entry.kind === "path" && Array.isArray(entry.points) && entry.points.length >= 2 && entry.points.every((point) => numbers(point, 3)) && PATH_ORIENTATIONS.some(([orientation]) => orientation === entry.orientation)) return [{ ...base, kind: "path", points: (entry.points as Vec3[]).map((point) => [...point] as Vec3), orientation: entry.orientation as PathOrientation }];
    return [];
  });
  const tracks = objects(stored.tracks).map((track) => {
    const read = { ...(track as unknown as AnimationTrack) };
    delete read.easing;
    return { ...read, ...easing(track) };
  });
  return { name: stored.name, fps: stored.fps, duration: stored.duration, tracks, ...(camera.length > 0 ? { camera } : {}), ...(effects.length > 0 ? { effects } : {}) };
}

function effectWrong(effect: AnimationEffect): boolean {
  if (effect.kind === "move") return !effect.direction.some((value) => value !== 0) || !Number.isFinite(effect.distance + effect.spin);
  if (effect.kind === "section") return !effect.direction.some((value) => value !== 0) || !Number.isFinite(effect.from + effect.to);
  if (effect.kind === "translucency") return !(effect.from >= 0 && effect.from <= 100 && effect.to >= 0 && effect.to <= 100);
  if (effect.kind === "colour") return !hexRgb(effect.from) || !hexRgb(effect.to);
  return effect.points.length < 2;
}

/** What is wrong with a study before it is computed, or null. */
export function studyProblem(study: AnimationStudy): string | null {
  if (!(study.fps >= 1 && study.fps <= 120)) return "Frames per second must be from 1 to 120";
  if (!(study.duration > 0)) return "Duration must be greater than 0";
  if (study.duration * study.fps + 1 > MAX_FRAMES) return `An animation has at most ${MAX_FRAMES} frames`;
  if (study.tracks.length === 0 && !study.camera?.length && !study.effects?.length) return "Add a track";
  const wrong = study.tracks.findIndex((track) => !(track.duration > 0) || !(track.start >= 0) || !Number.isFinite(track.from) || !Number.isFinite(track.to));
  if (wrong >= 0) return `Track ${wrong + 1}: start must be 0 or more, duration more than 0, and both values numbers`;
  if (study.tracks.some((track) => track.expression === undefined && track.constraint === undefined)) return "Every track drives an expression or a constraint";
  const effect = (study.effects ?? []).findIndex((each) => !(each.duration > 0) || !(each.start >= 0) || effectWrong(each));
  if (effect >= 0) return `Effect ${effect + 1}: start must be 0 or more, duration more than 0, a direction not zero, translucency from 0 to 100, a path of two points or more`;
  return null;
}

/** One frame as the engine gives it: the parts whose shape differs from the model, by their state, and where the components stand. */
export interface AnimationFrame {
  error?: string;
  parts: Map<number, string>;
  placements: Map<string, number[]> | null;
}

/** The frame shown at a time of playback. */
export function playedFrame(elapsed: number, fps: number, count: number, loop: boolean): { frame: number; ended: boolean } {
  const raw = Math.floor(elapsed * fps + 1e-9);
  if (loop) return { frame: ((raw % count) + count) % count, ended: false };
  return raw >= count - 1 ? { frame: count - 1, ended: true } : { frame: Math.max(0, raw), ended: false };
}

/** The frames that failed, as runs [first, last] to mark on the timeline. */
export function failedRuns(frames: readonly (AnimationFrame | undefined)[]): [number, number][] {
  const runs: [number, number][] = [];
  frames.forEach((frame, index) => {
    if (!frame?.error) return;
    const last = runs.at(-1);
    if (last && last[1] === index - 1) last[1] = index;
    else runs.push([index, index]);
  });
  return runs;
}
