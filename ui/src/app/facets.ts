// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineClient } from "../engine/client";
import { readFacets } from "../engine/facets";
import { startsWithMarker } from "../engine/markers";
import type { Mesh } from "../engine/types";
import { ViewportScene, type ComponentInstance } from "../viewport/ViewportScene";
import { shownMesh } from "./arrangements";

interface Picture {
  parts: { part: string; model: string; facets: string }[];
  /** Part rank, column-major matrix, and the bodies shown when not all. */
  occurrences: [number, number[], number[] | null][];
}

interface FacetsReply {
  parts: Record<string, { model: string; facets: string | null }>;
  picture: string | Picture | null;
  texts: Record<string, string>;
  engine: string;
}

/**
 * For the bench and the scenarios: when the saved picture was drawn and when the built part replaced it
 * on screen, on the page clock.
 */
export const pictureLog: { facets: { at: number; occurrences: number; parts: number } | null; exact: { at: number; by: "drawn" | "timeout" } | null; skipped: string } = { facets: null, exact: null, skipped: "" };

const skip = (why: string): false => {
  pictureLog.skipped = why;
  return false;
};

/** Ids the drawn picture gives its parts, far from any document id. */
const FIRST_PICTURE_ID = 1_000_000_000;

/**
 * Draws what a saved part or assembly holds of facets before the engine builds it: every occurrence of a
 * part whose facets are those of its content now, placed as it was saved. The engine only reads the file
 * (`doc.facets`); stale or damaged facets are left out, never drawn. False when nothing could be drawn.
 * `replied` is told once the engine has answered, so that the build can be asked while the page decodes.
 */
export async function drawSavedPicture(engine: EngineClient, content: string, contents?: Map<string, string>, replied?: () => void): Promise<boolean> {
  const drawing = ++generation;
  decoded.clear();
  const reply = await engine.savedFacets<FacetsReply>(content).finally(replied);
  const given = new Map([...(contents ?? []), ...Object.entries(reply.texts)]);
  let picture: Picture | null;
  if (typeof reply.picture === "string") {
    const text = (await engine.textsOf([reply.picture], given)).get(reply.picture)!;
    if (!startsWithMarker(text, "picture 1\n")) return skip("a picture of another format");
    picture = JSON.parse(text.slice(text.indexOf("\n") + 1)) as Picture;
  } else picture = reply.picture;
  if (!picture) return skip("no picture saved");
  const current = picture.parts.map((part) => reply.parts[part.part]?.facets === part.facets && reply.parts[part.part]?.model === part.model);
  const texts = await engine.textsOf(picture.parts.filter((_, rank) => current[rank]).map((part) => part.facets), given);
  const parts = new Map<number, Mesh>();
  picture.parts.forEach((part, rank) => {
    const read = current[rank] ? readFacets(texts.get(part.facets)!) : null;
    if (read && read.model === part.model && read.engine === reply.engine) {
      parts.set(FIRST_PICTURE_ID + rank, read.mesh);
      decoded.set(part.part, read.mesh);
    }
  });
  const instances: ComponentInstance[] = [];
  for (const [rank, matrix, bodies] of picture.occurrences) {
    if (!parts.has(FIRST_PICTURE_ID + rank)) continue;
    instances.push({ doc: shownMesh({ doc: FIRST_PICTURE_ID + rank, ...(bodies ? { bodies } : {}) }, parts), matrix, faceBase: 0, edgeBase: 0, state: "normal" });
  }
  if (instances.length === 0) return skip("no occurrence has current facets");
  if (drawing !== generation) return skip("the part was built first");
  // Never in the scene of a window: that would move its camera, mix with its bodies and answer its picks.
  waiting = { parts, instances };
  for (const listener of listeners) listener();
  return true;
}

/**
 * The meshes the saved picture decoded, by part identity: a part the engine opened lightweight is drawn from
 * them, not sent again. A lightweight part is built from nothing else than the content these facets were made
 * of, and a change that does not replay it leaves its bodies as they were. They belong to one opening: the
 * next picture, a failed opening or the first drawing of the components lets them go.
 */
const decoded = new Map<string, Mesh>();

/** The mesh decoded for `part`, taken once: the page then keeps it as the part's mesh. */
export function takeDecodedFacets(part: string): Mesh | undefined {
  const mesh = decoded.get(part);
  decoded.delete(part);
  return mesh;
}

export interface SavedPicture {
  parts: ReadonlyMap<number, Mesh>;
  instances: readonly ComponentInstance[];
}

let waiting: SavedPicture | null = null;
/** Raised when the picture goes: one still being decoded then is never drawn. */
let generation = 0;
const listeners = new Set<() => void>();

/** The picture `SavedPictureView` draws, in its own scene, over the graphics area. */
export const savedPicture = (): SavedPicture | null => waiting;

export function onSavedPicture(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

let pictureScene: ViewportScene | null = null;

/** Said by `SavedPictureView` once the picture is on screen in `scene`. */
export function drawn(picture: SavedPicture, scene: ViewportScene): void {
  pictureScene = scene;
  pictureLog.facets = { at: performance.now(), occurrences: picture.instances.length, parts: picture.parts.size };
}

let stopWaiting: (() => void) | null = null;

/** The picture goes at once, as when the part could not be opened: nothing will take what it decoded. */
export function dropSavedPicture(): void {
  decoded.clear();
  letPictureGo();
}

function letPictureGo(): void {
  generation++;
  stopWaiting?.();
  stopWaiting = null;
  if (!waiting) return;
  waiting = null;
  pictureScene = null;
  for (const listener of listeners) listener();
}

/**
 * The part is built: the picture stays until a new window draws its bodies or components, so that the
 * graphics area is never empty between the two. A part that draws nothing would keep it: it goes after
 * `PICTURE_HELD_MS` all the same.
 */
export function dropSavedPictureOnceDrawn(shown?: () => void): void {
  if (!waiting) return letPictureGo();
  stopWaiting?.();
  const release = (by: "drawn" | "timeout") => {
    pictureLog.exact = { at: performance.now(), by };
    // Drawn, the components have taken their meshes; after a timeout they may not have been asked yet.
    if (by === "drawn") decoded.clear();
    letPictureGo();
    // The window was laid out under the picture: a lightweight assembly is drawn before it has its size.
    if (by === "drawn") requestAnimationFrame(() => shown?.());
  };
  // Only a window made from now on shows the built part: one already open redrawing its own part does not.
  const before = ViewportScene.madeSoFar();
  const unsubscribe = ViewportScene.onContentDrawn((scene) => {
    if (scene !== pictureScene && scene.serial > before) release("drawn");
  });
  const timer = setTimeout(() => release("timeout"), PICTURE_HELD_MS);
  stopWaiting = () => {
    unsubscribe();
    clearTimeout(timer);
  };
}

const PICTURE_HELD_MS = 30_000;
