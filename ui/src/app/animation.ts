// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";
import { Quaternion, Vector3 } from "three";
import type { AnimationDrive, Mesh, PartDocumentState } from "../engine/types";
import type { SavedView } from "../viewport/ViewportScene";
import { animationOverride } from "./animationFrame";
import { cameraAt, chainedPath, DEFAULT_STUDY, draggedSpan, drivesOf, effectsAt, engineKey, frameCount, frameTime, frameValues, inParallel, inSequence, playedFrame, readStudy, studyEnd, studyProblem, targetKey, withKey, type AnimationEffect, type AnimationFrame, type AnimationStudy, type AnimationTrack, type CameraKey } from "./animationModel";
import { assemblyEdge, drawComponents } from "./assembly";
import { defaultSection } from "../viewport/viewtools";
import type { Vec3 } from "../engine/types";
import { MOVIE_MIME, MovieEncoder, movieFileName, movieSize, readMovieFrame, readMovieSamples, type AnimationMovieOptions, type MovieTexts } from "../render/movie";
import { activeViewport, COMPONENT_TOLERANCE, download, drawnBody, engine, inStudio, openPanel, refresh, showSection } from "./controller";
import { store } from "./store";

/** Frames asked of the engine in one request: small enough to show progress and to stop soon after Cancel. */
const BATCH = 6;

export interface DriveChoice {
  label: string;
  drive: Pick<AnimationTrack, "expression" | "part" | "constraint">;
  value: number;
}

export interface AnimationState {
  study: AnimationStudy;
  choices: DriveChoice[];
  phase: "edit" | "computing" | "ready";
  progress: number;
  frames: AnimationFrame[];
  current: number;
  playing: boolean;
  loop: boolean;
  speed: number;
  problem: string;
  /** The name of the study kept with the document that is being edited, null for a new one. */
  kept: string | null;
}

const INITIAL: AnimationState = { study: DEFAULT_STUDY, choices: [], phase: "edit", progress: 0, frames: [], current: 0, playing: false, loop: false, speed: 1, problem: "", kept: null };
let state = INITIAL;
const listeners = new Set<() => void>();
const set = (patch: Partial<AnimationState>) => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};
export const animationState = () => state;
export const useAnimation = (): AnimationState =>
  useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => state,
  );

const meshes = new Map<string, Mesh>();
let cancelled = false;
let frameRequest = 0;
let viewBefore: SavedView | null = null;
/** The bounds the section effects cut across, taken when a section is first shown. */
let sectionBox: { min: Vec3; max: Vec3 } | null = null;
/** The study last chosen, which the dialog opens again. */
let chosenStudy = "";
let playStart = 0;

const inAssembly = () => store.get().assembly !== null;

async function loadChoices(): Promise<DriveChoice[]> {
  const { doc, document, assembly } = store.get();
  const choices: DriveChoice[] = (document?.expressions ?? []).filter((expression) => !expression.error && !expression.type && Number.isFinite(expression.value)).map((expression) => ({ label: expression.name, drive: { expression: expression.name }, value: expression.value }));
  for (const part of assembly?.parts ?? []) {
    if (part.doc === doc || part.doc === 0 || part.deformedFrom !== undefined) continue;
    for (const expression of await engine.expressions(part.doc)) {
      if (!expression.error && Number.isFinite(expression.value)) choices.push({ label: `${part.name}::${expression.name}`, drive: { part: part.part, expression: expression.name }, value: expression.value });
    }
  }
  for (const constraint of assembly?.constraints ?? []) {
    if ((constraint.type !== "distance" && constraint.type !== "angle") || constraint.suppressed) continue;
    const value = typeof constraint.value === "number" ? constraint.value : Number(constraint.value);
    choices.push({ label: `${constraint.name || (constraint.type === "distance" ? "Distance" : "Angle")} (constraint ${constraint.id})`, drive: { constraint: constraint.id }, value: Number.isFinite(value) ? value : 0 });
  }
  return choices;
}

export interface EffectTarget {
  key: string;
  name: string;
  target: { component: number } | { body: string };
}

/** What effects act on: the top components of the displayed assembly, or the bodies of the displayed part. */
export function effectTargets(): EffectTarget[] {
  const { assembly, names } = store.get();
  if (assembly) return assembly.components.filter((component) => component.path.length === 1).map((component) => ({ key: `c:${component.id}`, name: component.name || component.partName, target: { component: component.id } }));
  return (names?.bodies ?? []).map((body) => ({ key: `b:${body.name}`, name: body.name, target: { body: body.name } }));
}

/** What the frames were computed from: every document's revision changes with an edit, an undo or a redo. */
const modelStamp = (): string => [(store.get().document as PartDocumentState | null)?.revision, ...(store.get().assembly?.parts ?? []).map((part) => `${part.doc}:${part.revision}`)].join(",");
let computedStamp = "";
let ownRefresh = false;
let watching: (() => void) | null = null;

/** An edit of the model while frames are held drops the frames that drive it. */
function watchModel(): void {
  watching ??= store.subscribe(() => {
    if (ownRefresh || state.phase !== "ready" || state.study.tracks.length === 0 || modelStamp() === computedStamp) return;
    leavePlayback();
    set({ phase: "edit", frames: [] });
  });
}

/** The names of the studies kept with the document. */
export const keptStudies = (): string[] => (store.get().document?.animations ?? []).map((study) => study.name);
const keptStudy = (name: string) => store.get().document?.animations?.find((study) => study.name.toLowerCase() === name.toLowerCase());

/** A name no kept study has: Animation1, Animation2 and so on. */
function freeName(): string {
  const taken = new Set(keptStudies().map((name) => name.toLowerCase()));
  let n = 1;
  while (taken.has(`animation${n}`)) n++;
  return `Animation${n}`;
}

/** Puts a kept study, or a new one, in the dialog: the frames of the one before are dropped. */
function openStudy(name: string | null): void {
  leavePlayback();
  const kept = name === null ? undefined : keptStudy(name);
  chosenStudy = kept?.name ?? "";
  set({ study: kept ? readStudy(kept) : { ...DEFAULT_STUDY, name: freeName() }, kept: kept?.name ?? null, phase: "edit", frames: [], current: 0, problem: "" });
}

export const chooseStudy = (name: string) => openStudy(name);
export const newStudy = () => openStudy(null);

/** Gives the kept study being edited the name typed. */
export async function renameStudy(): Promise<void> {
  const { doc } = store.get();
  const from = state.kept;
  const to = state.study.name.trim();
  if (doc === null || from === null) return;
  if (!to) return set({ problem: "Name the study" });
  try {
    const valid = modelStamp() === computedStamp;
    ownRefresh = true;
    await engine.renameAnimation(doc, from, to);
    await refresh();
    if (valid) computedStamp = modelStamp();
    chosenStudy = to;
    set({ kept: to, study: { ...state.study, name: to }, problem: "" });
    store.set({ status: `Animation ${from} renamed ${to}` });
  } catch (error) {
    set({ problem: error instanceof Error ? error.message : String(error) });
  } finally {
    ownRefresh = false;
  }
}

/** Deletes the kept study being edited, then opens the first one left or a new one. */
export async function deleteStudy(): Promise<void> {
  const { doc } = store.get();
  const name = state.kept;
  if (doc === null || name === null) return;
  try {
    ownRefresh = true;
    await engine.deleteAnimation(doc, name);
    await refresh();
    openStudy(keptStudies()[0] ?? null);
    store.set({ status: `Animation ${name} deleted` });
  } catch (error) {
    set({ problem: error instanceof Error ? error.message : String(error) });
  } finally {
    ownRefresh = false;
  }
}

/** Tools > Animation: the study chosen last, else the first kept with the document, else a new one. */
export async function openAnimation(): Promise<void> {
  const kept = keptStudy(chosenStudy) ?? store.get().document?.animations?.[0];
  set({ ...INITIAL, study: kept ? readStudy(kept) : DEFAULT_STUDY, kept: kept?.name ?? null, loop: state.loop, speed: state.speed });
  watchModel();
  openPanel("animation");
  try {
    set({ choices: await loadChoices() });
  } catch (error) {
    set({ problem: error instanceof Error ? error.message : String(error) });
  }
}

export function closeAnimation(): void {
  if (state.phase === "computing") cancelled = true;
  leavePlayback();
  watching?.();
  watching = null;
  store.set({ panel: null });
}

/**
 * A change of what the engine computes drops the frames; a change of the camera keys or the effects only, which playback
 * applies, keeps them and shows the frame again.
 */
export function editStudy(patch: Partial<AnimationStudy>): void {
  const merged = { ...state.study, ...patch };
  const study = { ...merged, duration: Math.max(merged.duration, studyEnd(merged)) };
  if (state.phase === "ready" && engineKey(study) === engineKey(state.study)) {
    set({ study, problem: "" });
    return showFrame(state.current);
  }
  leavePlayback();
  set({ study, phase: "edit", frames: [], problem: "" });
}

export function addTrack(choice: DriveChoice): void {
  const step = choice.value === 0 ? 10 : Math.abs(choice.value);
  editStudy({ tracks: [...state.study.tracks, { ...choice.drive, from: choice.value, to: choice.value + step, start: studyEnd({ tracks: state.study.tracks }), duration: 1 }] });
}
export const editTrack = (index: number, patch: Partial<AnimationTrack>) => editStudy({ tracks: state.study.tracks.map((track, k) => (k === index ? { ...track, ...patch } : track)) });
export const removeTrack = (index: number) => editStudy({ tracks: state.study.tracks.filter((_, k) => k !== index) });

/** The edges selected, joined into one path in the coordinates they are drawn in. */
function selectedPath(): Vec3[] {
  const edges = store.get().selection.filter((target) => target.kind === "edge").map((target) => assemblyEdge(target.id)?.points ?? []);
  return chainedPath(edges);
}

/** A new effect after the effects there are; a path is made of the edges selected. */
export function addEffect(target: EffectTarget["target"] | null, kind: AnimationEffect["kind"]): void {
  const span = { start: studyEnd({ tracks: [], effects: state.study.effects ?? [] }), duration: 1 };
  let effect: AnimationEffect;
  if (kind === "section") effect = { ...span, kind, direction: [1, 0, 0], from: -50, to: 50 };
  else if (!target) return;
  else if (kind === "move") effect = { ...target, ...span, kind, direction: [0, 0, 1], distance: 50, spin: 0 };
  else if (kind === "translucency") effect = { ...target, ...span, kind, from: 0, to: 80 };
  else if (kind === "colour") effect = { ...target, ...span, kind, from: "#b0b0b0", to: "#c87533" };
  else {
    const points = selectedPath();
    if (points.length < 2) return set({ problem: "Select the edges of the path" });
    effect = { ...target, ...span, kind, points, orientation: "fixed" };
  }
  editStudy({ effects: [...(state.study.effects ?? []), effect] });
}

/** The path of effect `index` made again of the edges selected. */
export function retakePath(index: number): void {
  const points = selectedPath();
  if (points.length < 2) return set({ problem: "Select the edges of the path" });
  editEffect(index, { points } as Partial<AnimationEffect>);
}
export const editEffect = (index: number, patch: Partial<AnimationEffect>) => editStudy({ effects: (state.study.effects ?? []).map((effect, k) => (k === index ? ({ ...effect, ...patch } as AnimationEffect) : effect)) });
export const removeEffect = (index: number) => editStudy({ effects: (state.study.effects ?? []).filter((_, k) => k !== index) });

/** The view of the graphics window kept as a key: at the frame shown, or a second after the last key. */
export function addCameraKey(): void {
  const viewport = activeViewport();
  if (!viewport) return;
  const view = viewport.saveView();
  const keys = state.study.camera ?? [];
  const time = state.phase === "ready" ? frameTime(state.study, state.current) : keys.length === 0 ? 0 : Math.max(...keys.map((key) => key.time)) + 1;
  const key: CameraKey = { time, orientation: [view.orientation.x, view.orientation.y, view.orientation.z, view.orientation.w], centre: [view.centre.x, view.centre.y, view.centre.z], half: view.half };
  editStudy({ camera: withKey(keys, key) });
}
export const editCameraKey = (index: number, patch: Partial<CameraKey>) => editStudy({ camera: (state.study.camera ?? []).map((key, k) => (k === index ? { ...key, ...patch } : key)) });
export const removeCameraKey = (index: number) => editStudy({ camera: (state.study.camera ?? []).filter((_, k) => k !== index) });

/** A bar or a key dragged on the timeline by `delta` seconds from where it was when the drag began. */
export function dragOnTimeline(what: { list: "tracks" | "effects"; index: number; how: "move" | "end" } | { list: "camera"; index: number }, from: { start: number; duration: number }, delta: number): void {
  const fps = state.study.fps;
  if (what.list === "camera") return editCameraKey(what.index, { time: Math.max(0, Math.round((from.start + delta) * fps) / fps) });
  const placed = draggedSpan(from, what.how, delta, fps);
  if (what.list === "tracks") editTrack(what.index, placed);
  else editEffect(what.index, placed);
}
export const arrangeTracks = (how: "sequence" | "parallel") => editStudy({ tracks: how === "sequence" ? inSequence(state.study.tracks) : inParallel(state.study.tracks) });
export const trackLabel = (track: AnimationTrack): string => state.choices.find((choice) => choice.drive.constraint === track.constraint && choice.drive.expression === track.expression && choice.drive.part === track.part)?.label ?? (track.constraint !== undefined ? `Constraint ${track.constraint}` : track.part ? `${track.part}::${track.expression}` : (track.expression ?? ""));

function driveOf(track: AnimationTrack): AnimationDrive {
  if (track.constraint !== undefined) return { constraint: track.constraint };
  const { doc, assembly } = store.get();
  const owner = track.part === undefined ? doc : assembly?.parts.find((part) => part.part === track.part)?.doc;
  if (owner === undefined || owner === null || owner === 0) throw new Error(`The part of ${trackLabel(track)} is not loaded`);
  return { doc: owner, expression: track.expression! };
}

/** Evaluates every frame in the engine, a batch at a time, then shows the first. */
export async function computeAnimation(): Promise<void> {
  const { doc } = store.get();
  const problem = studyProblem(state.study);
  if (doc === null || problem) return set({ problem: problem ?? "" });
  leavePlayback();
  cancelled = false;
  meshes.clear();
  if (state.study.tracks.length === 0) {
    set({ phase: "ready", frames: Array.from({ length: frameCount(state.study) }, () => ({ parts: new Map(), placements: null })), current: 0, problem: "" });
    return showFrame(0);
  }
  set({ phase: "computing", progress: 0, frames: [], problem: "" });
  const dirty = store.get().dirty;
  const frames: AnimationFrame[] = [];
  let failure = "";
  store.set({ busy: true, busyLabel: "Computing the animation" });
  try {
    const values = frameValues(state.study);
    const drives = drivesOf(state.study.tracks).map(driveOf);
    for (let first = 0; first < values.length && !cancelled; first += BATCH) {
      const reply = await engine.animationFrames(doc, drives, values.slice(first, first + BATCH), [...meshes.keys()], COMPONENT_TOLERANCE);
      for (const [key, mesh] of reply.meshes) meshes.set(key, mesh);
      for (const frame of reply.frames) {
        frames.push({ ...(frame.error ? { error: frame.error } : {}), parts: new Map(frame.parts.map((part) => [part.doc, part.key])), placements: frame.placements ? new Map(frame.placements.map((placement) => [placement.path.join("/"), placement.matrix])) : null });
      }
      set({ progress: frames.length / values.length });
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    store.set({ busy: false });
  }
  // The engine gave the model back as it was, under new revisions: the page reads it again.
  await refresh();
  store.set({ dirty });
  if (failure || cancelled) return set({ phase: "edit", frames: [], problem: failure });
  computedStamp = modelStamp();
  set({ phase: "ready", frames, current: 0 });
  showFrame(0);
}

export const cancelAnimation = (): void => void (cancelled = true);

/** Puts frame `index` in the graphics window from what was computed, without asking the engine anything. */
export function showFrame(index: number): void {
  const frame = state.frames[index];
  if (!frame) return;
  const time = frameTime(state.study, index);
  const drawn = new Map<number, Mesh>();
  for (const [doc, key] of frame.parts) {
    const mesh = meshes.get(key);
    if (mesh) drawn.set(doc, mesh);
  }
  const viewport = activeViewport();
  const view = cameraAt(state.study.camera ?? [], time);
  if (viewport && view) {
    viewBefore ??= viewport.saveView();
    viewport.showView({ orientation: new Quaternion(...view.orientation), centre: new Vector3(...view.centre), half: view.half });
  } else if (viewport && viewBefore) {
    viewport.showView(viewBefore);
    viewBefore = null;
  }
  const effects = state.study.effects ?? [];
  const { doc, names } = store.get();
  const mesh = (doc !== null ? drawn.get(doc) : undefined) ?? store.get().mesh;
  const bodies = names?.bodies ?? [];
  const occurrences = store.get().assembly?.occurrences ?? [];
  const originOf = (effect: AnimationEffect): number[] => {
    if (effect.kind === "section") return [];
    if (effect.body !== undefined) return mesh ? bodyCentre(mesh, bodies.findIndex((body) => body.name === effect.body)) : [];
    return (frame.placements?.get(String(effect.component)) ?? occurrences.find((each) => each.path.length === 1 && each.path[0] === effect.component)?.matrix ?? []).slice(12, 15);
  };
  const shown = effects.length > 0 ? effectsAt(effects, time, new Map(effects.map((effect) => [targetKey(effect), originOf(effect)]))) : null;
  const keyed = <T>(map: Map<string, T> | undefined, prefix: string, index: (name: string) => number) => (map ? new Map([...map].flatMap(([key, value]): [number, T][] => (key.startsWith(prefix) && index(key.slice(2)) >= 0 ? [[index(key.slice(2)), value]] : []))) : null);
  const byComponent = <T>(map: Map<string, T> | undefined) => keyed(map, "c:", Number);
  const byBody = <T>(map: Map<string, T> | undefined) => keyed(map, "b:", (name) => bodies.findIndex((body) => body.name === name));
  animationOverride.meshes = drawn;
  animationOverride.matrices = frame.placements;
  animationOverride.moves = byComponent(shown?.moves);
  animationOverride.translucency = byComponent(shown?.translucency);
  animationOverride.colour = byComponent(shown?.colour);
  animationOverride.bodyMoves = inAssembly() ? null : byBody(shown?.moves);
  if (!inAssembly()) {
    const translucency = byBody(shown?.translucency);
    const colour = byBody(shown?.colour);
    viewport?.setMesh(mesh, bodies.map((body, index) => ({ ...drawnBody(body.name), ...(colour?.has(index) ? { colour: colour.get(index)! } : {}), ...(translucency?.has(index) ? { translucency: translucency.get(index)! } : {}) })));
  }
  drawComponents();
  const cut = shown?.section ?? null;
  if (viewport && cut) {
    sectionBox ??= viewport.modelBounds();
    viewport.setClipSection({ ...defaultSection("Animation", sectionBox, cut.direction), offset: cut.offset, manipulator: false });
  } else if (sectionBox) {
    sectionBox = null;
    showSection();
  }
  if (state.current !== index) set({ current: index });
}

function tick(now: number): void {
  if (!state.playing) return;
  const { frame, ended } = playedFrame(((now - playStart) / 1000) * state.speed, state.study.fps, state.frames.length, state.loop);
  if (frame !== state.current) showFrame(frame);
  if (ended) return set({ playing: false });
  frameRequest = requestAnimationFrame(tick);
}

export function play(): void {
  if (state.phase !== "ready" || state.playing) return;
  const from = state.current >= state.frames.length - 1 && !state.loop ? 0 : state.current;
  showFrame(from);
  playStart = performance.now() - (from / state.study.fps / state.speed) * 1000;
  set({ playing: true });
  frameRequest = requestAnimationFrame(tick);
}

export function pause(): void {
  cancelAnimationFrame(frameRequest);
  if (state.playing) set({ playing: false });
}

export function seek(index: number): void {
  pause();
  showFrame(Math.min(Math.max(0, Math.round(index)), state.frames.length - 1));
}
export const step = (by: number) => seek(state.current + by);
export const setLoop = (loop: boolean) => set({ loop });
export function setSpeed(speed: number): void {
  const playing = state.playing;
  pause();
  set({ speed });
  if (playing) play();
}

/** Back to the model as it is: the frames stay computed until the study changes. */
export function leavePlayback(): void {
  pause();
  if (viewBefore) activeViewport()?.showView(viewBefore);
  viewBefore = null;
  if (sectionBox) showSection();
  sectionBox = null;
  if (!animationOverride.meshes && !animationOverride.matrices && !(state.phase === "ready" && !inAssembly())) return;
  Object.assign(animationOverride, { meshes: null, matrices: null, moves: null, translucency: null, colour: null, bodyMoves: null });
  if (!inAssembly()) activeViewport()?.setMesh(store.get().mesh, (store.get().names?.bodies ?? []).map((body) => drawnBody(body.name)));
  drawComponents();
}

/** The middle of the box of a body of a mesh, by its index, or nothing. */
function bodyCentre(mesh: Mesh, index: number): number[] {
  if (index < 0 || index * 4 >= mesh.bodyRanges.length) return [];
  const [first, count] = [mesh.bodyRanges[index * 4]!, mesh.bodyRanges[index * 4 + 1]!];
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < mesh.faceRanges.length; k += 3) {
    const face = mesh.faceRanges[k]!;
    if (face < first || face >= first + count) continue;
    for (let i = mesh.faceRanges[k + 1]!; i < mesh.faceRanges[k + 1]! + mesh.faceRanges[k + 2]!; i++) {
      for (let a = 0; a < 3; a++) {
        const value = mesh.positions[mesh.indices[i]! * 3 + a]!;
        low[a] = Math.min(low[a]!, value);
        high[a] = Math.max(high[a]!, value);
      }
    }
  }
  return low[0]! <= high[0]! ? low.map((value, a) => (value + high[a]!) / 2) : [];
}

/** Keeps the study with the document under its name. */
export async function saveStudy(): Promise<void> {
  const { doc } = store.get();
  if (doc === null) return;
  const name = state.study.name.trim();
  if (!name) return set({ problem: "Name the study" });
  try {
    leavePlayback();
    const valid = modelStamp() === computedStamp;
    ownRefresh = true;
    await engine.saveAnimation(doc, { ...state.study, name });
    await refresh();
    if (valid) computedStamp = modelStamp();
    chosenStudy = name;
    set({ kept: name });
    store.set({ status: `Animation ${name} saved with the part` });
  } catch (error) {
    set({ problem: error instanceof Error ? error.message : String(error) });
  } finally {
    ownRefresh = false;
  }
}

let movieCancelled = false;

/**
 * Animation Movie, Render tab: a study kept with the document, computed at the movie's frame rate, then
 * played frame by frame, each frame drawn off screen at the movie's size and encoded into a WebM movie.
 */
export async function exportAnimationMovie(name: string, options: AnimationMovieOptions, texts: Pick<MovieTexts, "width" | "height" | "samples" | "noise" | "ratio">): Promise<void> {
  const framed = readMovieFrame(options, texts);
  const read = "error" in framed ? framed : readMovieSamples(framed, texts);
  if ("error" in read) return void store.set({ alert: read.error });
  const viewport = activeViewport();
  const window = viewport?.windowSize();
  if (!viewport || !window) return void store.set({ alert: "There is no graphics window to capture" });
  const kept = store.get().document?.animations?.find((each) => each.name === read.study);
  if (!kept) return void store.set({ alert: `There is no animation named ${read.study}` });
  if (store.get().movieProgress || state.phase === "computing") return;
  movieCancelled = false;
  // The study is computed at the movie's rate, so that the movie keeps the times of its tracks.
  set({ ...INITIAL, study: { ...readStudy(kept), fps: read.frameRate }, loop: state.loop, speed: state.speed });
  await computeAnimation();
  if (state.phase !== "ready" || movieCancelled) {
    leavePlayback();
    return void store.set(state.problem ? { alert: state.problem } : { status: "Animation movie cancelled" });
  }
  const size = movieSize(window, read);
  const frames = state.frames.length;
  let encoder: MovieEncoder | null = null;
  try {
    encoder = await MovieEncoder.open(read.codec, size.width, size.height, read.frameRate);
    const opened = encoder;
    store.set({ movieProgress: { done: 0, total: frames } });
    const samples = read.samples;
    const frameOptions = { size, frames, background: read.background, datums: read.datums, samples, quality: read.quality, noise: read.noise, ratio: read.ratio };
    await inStudio(samples !== undefined, () =>
      viewport.renderFrames(frameOptions, showFrame, async (canvas, index) => {
        await opened.add(canvas, (index * 1e6) / read.frameRate);
        store.set({ movieProgress: { done: index + 1, total: frames } });
        await new Promise((resolve) => setTimeout(resolve, 0));
        return !movieCancelled;
      }, (done) => {
        if (samples !== undefined) store.set({ movieProgress: { done: store.get().movieProgress?.done ?? 0, total: frames, samples: { done, total: samples } } });
        return !movieCancelled;
      }),
    );
    if (movieCancelled) {
      encoder.abort();
      store.set({ movieProgress: null, status: "Animation movie cancelled" });
    } else {
      const file = movieFileName(name, store.get().fileName);
      download(file, await encoder.finish((frames * 1e6) / read.frameRate), MOVIE_MIME);
      store.set({ panel: null, movieProgress: null, status: `Movie exported as ${file}` });
    }
  } catch (error) {
    encoder?.abort();
    store.set({ movieProgress: null, alert: error instanceof Error ? error.message : String(error) });
  } finally {
    leavePlayback();
  }
}

/** Cancel of the Animation Movie dialog: stops the computing or the rendering, or closes the dialog. */
export function cancelAnimationMovie(): void {
  if (state.phase === "computing" || store.get().movieProgress) {
    movieCancelled = true;
    cancelled = true;
  } else store.set({ panel: null });
}

export const frameTotal = () => frameCount(state.study);
