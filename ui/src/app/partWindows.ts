// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { leaveApplications, newPartWorkbench } from "./workbench";
import { readLights } from "../viewport/lights";
import type { Mesh, PartDocumentState } from "../engine/types";
import type { StandardView } from "../viewport/views";
import { followed, syncGroup, synchronizedWith } from "../viewport/viewSync";
import type { ComponentInstance, SavedView, ViewMove, ViewportScene } from "../viewport/ViewportScene";
import { shownMesh } from "./arrangements";
import { placedComponentDatums, workPart } from "./assembly";
import * as app from "./controller";
import { askBeforeClosing, openRoots, saveBeforeClosing } from "./saveParts";
import { closeRefusal, windowSwitch } from "./consultation";
import { expandedLayout, findSavedLayout, freshReplacement, newLayout, replaced, replacementIn, resizedLayout, splits, storedLayout, withLockToggled, withSynchronized, withWork, LAYOUTS, type LayoutCamera, type LayoutName, type Replacement, type SavedLayout, type ViewLayout } from "./layouts";
import { store, type AppState, type MenuItem } from "./store";
import { canFloat } from "./floating";
import { SELECTION_DEFAULTS, type PartSelection } from "./typeFilters";
import {
  activated,
  allGroups,
  closed,
  cycledWindow,
  docked,
  dockedToMain,
  floatedAll,
  floatedGroup,
  floatedTab,
  floatsOf,
  frameOfWindow,
  groupOfWindow,
  groupsOf,
  withFloatBounds,
  type FloatBounds,
  docOfWindow,
  moved,
  newWindowId,
  opened,
  partIcon,
  pictureBehind,
  pictureCurrent,
  pictureWithoutWork,
  shownAsKept,
  PRESETS,
  resizedPane,
  survivingLayout,
  recentWindows,
  tabOrder,
  visibleWindows,
  switchOrder,
  windowForDoc,
  windowLabel,
  windowsOfDoc,
  withPart,
  withPreset,
  NO_WINDOWS,
  type DockSide,
  type OpenPart,
  type WindowLayout,
  type WindowPreset,
} from "./windows";

/** What each part keeps of the interface while another one is displayed. */
interface Kept {
  displayStack: number[];
  navigatorTab: AppState["navigatorTab"];
  tab: AppState["tab"];
  pmiApplication: boolean;
  sheetMetalApplication: boolean;
  clipSection: AppState["clipSection"];
  sectionClipped: boolean;
  selection: PartSelection;
}

const kept = new Map<number, Kept>();
/** The camera of each window while it is not drawn (a tab behind another, a window moved to another group). */
const keptViews = new Map<number, SavedView>();
/** The scenes of the views of each window, by the index of the view in its layout. */
const views = new Map<number, (ViewportScene | undefined)[]>();
const groups = new Map<number, ViewportScene>();
const waiting = new Map<number, (scene: ViewportScene) => void>();
/** Scenes of windows drawn while not active that have not been framed on their part yet. */
const unfitted = new WeakSet<ViewportScene>();
/**
 * Scenes of an active window not given their camera yet: their default view is never kept as the
 * window's, or a window mounted twice (React in development, a remount during a switch) would come
 * back with it.
 */
const unplaced = new WeakSet<ViewportScene>();
/** While a part becomes the displayed one, the state still speaks of the previous one. */
let switching = false;
/** The identity of the part each document held, to tell after a reload that a document is still the same part. */
const partIds = new Map<number, string>();

store.subscribe(() => {
  if (switching) return;
  const state = store.get();
  const part = state.openParts.find((each) => each.doc === state.doc);
  if (!part) return;
  const id = (state.document as Partial<PartDocumentState> | null)?.part?.id;
  if (id && state.doc !== null) partIds.set(state.doc, id);
  const components = state.assembly !== null;
  const assembly = part.assembly || components;
  if (part.dirty !== state.dirty || part.name !== state.fileName || part.assembly !== assembly || part.components !== components) store.set({ openParts: withPart(state.openParts, { ...part, dirty: state.dirty, name: state.fileName, assembly, components }) });
});

let recent: number[] = [];
store.subscribe(() => {
  const layout = store.get().windowLayout;
  recent = recentWindows(recent, layout.active, tabOrder(layout));
});
/** The windows last active, whose scenes stay mounted behind the tab shown: going back to one draws nothing anew. */
export const keptWindows = (): readonly number[] => recent;

const layoutNow = (): WindowLayout => store.get().windowLayout;
/** The window the commands act in. */
export const activeWindow = (): number | null => layoutNow().active;
const docOf = (id: number): number | null => docOfWindow(layoutNow(), id);
/** The active window, once its part is the displayed one: the controller draws in it. */
const isShownWindow = (id: number): boolean => activeWindow() === id && store.get().doc !== null && docOf(id) === store.get().doc;

// --- the views of a window ------------------------------------------------------------

const liveViews = (id: number): ViewportScene[] => (views.get(id) ?? []).filter((scene): scene is ViewportScene => scene !== undefined);

function workScene(id: number): ViewportScene | undefined {
  const list = views.get(id) ?? [];
  const layout = store.get().viewLayouts[id];
  return (splits(layout) ? list[layout.work] : undefined) ?? list.find((scene) => scene !== undefined);
}

/** Camera calls that go to the Work View alone; every other setter and listener goes to every view. */
const WORK_ONLY = new Set(["setInset", "setStandardView"]);
type Callable = Record<PropertyKey, (...args: unknown[]) => unknown>;

/**
 * What the controller draws in for a window: its views seen as one scene. What is shown (meshes,
 * highlights, previews, styles) goes to every view; the camera and every question about the
 * screen (picking, projection, scale) go to the Work View, so that the commands act in the view
 * last clicked.
 */
function groupOf(id: number): ViewportScene {
  const held = groups.get(id);
  if (held) return held;
  const group = new Proxy({} as ViewportScene, {
    get: (_, key) => {
      const work = workScene(id) as unknown as Callable | undefined;
      // A window gone (a layout changed, React mounting twice) leaves a group that draws nowhere, as a detached scene would.
      if (!work) return key === "then" || typeof key === "symbol" ? undefined : () => undefined;
      const value = work[key];
      if (typeof value !== "function") return value;
      const name = String(key);
      const broadcast = (name.startsWith("set") && !WORK_ONLY.has(name)) || name.startsWith("on") || name === "refreshTheme";
      if (!broadcast) return value.bind(work);
      return (...args: unknown[]) => {
        const results = liveViews(id).map((scene) => ({ scene, result: (scene as unknown as Callable)[key]!(...args) }));
        if (name.startsWith("on")) return () => results.forEach(({ result }) => typeof result === "function" && (result as () => void)());
        return results.find(({ scene }) => scene === (work as unknown))?.result;
      };
    },
  });
  groups.set(id, group);
  return group;
}

const unfollow = new WeakMap<ViewportScene, () => void>();
let following = false;

/** Synchronize Views: a move the user made in view `index` is made in the other views of its group, when that group is tied (decision 128). */
function syncFrom(id: number, index: number, move: ViewMove): void {
  const layout = store.get().viewLayouts[id];
  if (following || !splits(layout) || layout.expanded !== undefined) return;
  const group = syncGroup(layout.views[index]);
  if (layout.synchronized !== group) return;
  following = true;
  try {
    for (const at of synchronizedWith(layout.views, index)) {
      const rotate = layout.locked?.includes(at) !== true;
      views.get(id)?.[at]?.follow((view) => followed(move, view, rotate, group === "orthogonal"), move.start);
    }
  } finally {
    following = false;
  }
}

let lockedFrom: AppState["viewLayouts"] | null = null;
store.subscribe(() => {
  const layouts = store.get().viewLayouts;
  if (layouts === lockedFrom) return;
  lockedFrom = layouts;
  for (const [key, list] of views) list.forEach((scene, at) => scene?.lockRotation(layouts[key]?.locked?.includes(at) === true));
});

/** A view of window `id` drawn. A window made again (React mounts effects twice in development, a tab moved to another group) takes over from the one that went away. */
export function registerWindow(id: number, scene: ViewportScene, view = 0): void {
  const list = views.get(id) ?? [];
  list[view] = scene;
  views.set(id, list);
  const group = groupOf(id);
  const saved = keptViews.get(id);
  const shown = isShownWindow(id);
  // Before the first frame: a window made active is drawn from where it was left, not from the default view.
  if (view === 0 && saved) scene.restoreView(saved, false);
  else if (view === 0 && shown) unplaced.add(scene);
  else if (view === 0) unfitted.add(scene);
  if (shown && !waiting.has(id)) {
    app.detachViewport(group);
    app.attachViewport(group);
  } else if (!shown) scheduleInactive(true);
  const layout = store.get().viewLayouts[id];
  scene.lockRotation(layout?.locked?.includes(view) === true);
  unfollow.get(scene)?.();
  unfollow.set(scene, scene.onNavigate((move) => syncFrom(id, view, move)));
  if (view > 0 && splits(layout)) {
    scene.setStandardView(layout.views[view] ?? "trimetric", false);
    scene.fit(false);
  }
  waiting.get(id)?.(group);
  waiting.delete(id);
}

export function unregisterWindow(id: number, scene: ViewportScene, view = 0): void {
  unfollow.get(scene)?.();
  unfollow.delete(scene);
  const list = views.get(id);
  if (list?.[view] !== scene) return;
  if (view === 0 && !unfitted.has(scene) && !unplaced.has(scene)) keptViews.set(id, scene.saveView());
  list[view] = undefined;
  drawnInactive.delete(scene);
  if (list.some((each) => each !== undefined)) return;
  views.delete(id);
  app.detachViewport(groupOf(id));
}

function sceneOf(id: number): Promise<ViewportScene> {
  if (views.has(id)) return Promise.resolve(groupOf(id));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The graphics window of the part did not open")), 10_000);
    waiting.set(id, (made) => {
      clearTimeout(timer);
      resolve(made);
    });
  });
}

/** Whether window `id` needs its camera set once shown: not drawn before, drawn but never framed, or shown but not placed yet. */
const needsCamera = (id: number): boolean => {
  const scene = views.get(id)?.[0];
  return scene === undefined || unfitted.has(scene) || unplaced.has(scene);
};
/** The active window has not been framed yet: an assembly opening in it frames it on its first parts. */
export function activeNeedsCamera(): boolean {
  const id = store.get().windowLayout.active;
  return id !== null && needsCamera(id);
}

/**
 * The scenes an assembly opening framed on its first parts drawn: the rest comes into that view instead of the view
 * jumping. Kept by scene, so that an opening whose window is never placed leaves nothing for another window.
 */
const framedOnOpening = new WeakSet<ViewportScene>();

/** The active window was framed by an opening on its first parts. */
export function noteFramedWhileOpening(): void {
  const id = store.get().windowLayout.active;
  const scene = id === null ? undefined : views.get(id)?.[0];
  if (scene) framedOnOpening.add(scene);
}

/** The camera of a window just shown: where it was left, else the trimetric view fitted. */
function placeCamera(id: number): void {
  const scene = views.get(id)?.[0];
  if (!scene) return;
  unfitted.delete(scene);
  unplaced.delete(scene);
  if (framedOnOpening.delete(scene)) return;
  const saved = keptViews.get(id);
  if (saved) return scene.restoreView(saved, false);
  const group = groupOf(id);
  group.setStandardView("trimetric", false);
  group.fit(false);
}

function keepCamera(id: number | null): void {
  const scene = id === null ? undefined : views.get(id)?.[0];
  if (id !== null && scene && !unfitted.has(scene) && !unplaced.has(scene)) keptViews.set(id, scene.saveView());
}

function keep(doc: number, picture = app.displayedPicture(), changes = app.displayedChanges()): void {
  const state = store.get();
  // With a component as the work part, the document held is the work part's.
  const revision = workPart() ? undefined : (state.document as Partial<PartDocumentState> | null)?.revision;
  if (revision !== undefined) seenRevisions.set(doc, revision);
  for (const part of state.assembly?.parts ?? []) seenRevisions.set(part.doc, part.revision);
  hold(doc, picture, changes);
  keepCamera(activeWindow());
  kept.set(doc, {
    pmiApplication: state.pmiApplication,
    sheetMetalApplication: state.sheetMetalApplication,
    clipSection: state.clipSection,
    sectionClipped: state.sectionClipped,
    displayStack: state.displayStack.filter((each) => each !== doc),
    navigatorTab: state.navigatorTab,
    tab: state.tab,
    selection: app.leavePartSelection(),
  });
}

// --- windows that are not active ------------------------------------------------------

/**
 * What the window of each part not displayed is drawn from. Taken from the state when the part
 * stops being displayed, asked of the engine only once the part may have changed since: the
 * windows beside the displayed part do not query the engine at each change of it.
 */
const pictures = new Map<number, app.PartPicture>();
/**
 * The last revision of each part seen displayed, or as a component of the part displayed: a picture older than a
 * change made through another window is told behind, even with a third window displayed in between.
 */
const seenRevisions = new Map<number, number>();
/** `engine.changes()` before each picture was read: while it stands, the picture is what the engine holds. */
const pictureChanges = new Map<number, number>();

function hold(doc: number, picture: app.PartPicture | null, changes: number | null): void {
  if (picture) pictures.set(doc, picture);
  else pictures.delete(doc);
  if (picture && changes !== null) pictureChanges.set(doc, changes);
  else pictureChanges.delete(doc);
}

/** Parts whose picture may be behind the engine: assemblies that hold the part being changed. */
const stalePictures = new Set<number>();
/** What an inactive window was last drawn from: its part's picture, and the revisions and placements of its components. */
const drawnInactive = new WeakMap<ViewportScene, { picture: app.PartPicture; components: string }>();
const styled = new WeakMap<ViewportScene, unknown>();
const partMeshes = new Map<number, { revision: number; mesh: Mesh | null }>();
let inactiveTimer: ReturnType<typeof setTimeout> | undefined;
let inactiveRunning = false;
let inactiveAgain = false;
let watched: unknown[] = [];

/** The displayed part's picture is made again at each look: two are the same when they hold the same things. */
const samePicture = (a: app.PartPicture | undefined, b: app.PartPicture): boolean =>
  a !== undefined && a.document === b.document && a.mesh === b.mesh && a.wire === b.wire && a.names === b.names;

async function meshOf(doc: number, revision: number, bodies: number): Promise<Mesh | null> {
  const held = partMeshes.get(doc);
  if (held?.revision === revision) return held.mesh;
  const mesh = bodies > 0 ? await app.engine.tessellate(doc, app.LINEAR_DEFLECTION) : null;
  partMeshes.set(doc, { revision, mesh });
  return mesh;
}

/** The picture of a part not displayed, asked of the engine again when it may be behind: the part, or one of its components, changed in the window displayed. */
async function pictureOf(doc: number, known: ReadonlyMap<number, number>): Promise<app.PartPicture | null> {
  const held = pictures.get(doc);
  if (held && !stalePictures.has(doc) && !pictureBehind(held, doc, known)) return held;
  const changes = app.engine.changes();
  const document = await app.engine.partDocumentState(doc).catch(() => null);
  if (!document) return null;
  stalePictures.delete(doc);
  if (held && held.document.revision === document.revision) {
    const picture = { ...held, document };
    hold(doc, picture, changes);
    return picture;
  }
  const [mesh, names] = document.hasSolid ? await Promise.all([app.engine.tessellate(doc, app.LINEAR_DEFLECTION), app.engine.entityNames(doc)]) : [null, null];
  const wire = await app.engine.tessellateWireframe(doc, app.LINEAR_DEFLECTION).catch(() => null);
  const picture: app.PartPicture = { document, mesh, names, wire };
  hold(doc, picture, changes);
  return picture;
}

/**
 * Draws again the windows that are not active: each shows its part as it would be shown
 * displayed, by the code that draws the displayed part, without selection; a part changed in one
 * window shows changed in the assembly beside it, and in a second window of the same part.
 */
async function refreshInactive(): Promise<void> {
  if (inactiveRunning) return void (inactiveAgain = true);
  inactiveRunning = true;
  try {
    const { doc: active, renderStyle, perspective, background, studioScene, assembly: shownAssembly } = store.get();
    const activeId = activeWindow();
    // The revisions the displayed part gives without a request: those of its components.
    const known = new Map((shownAssembly?.parts ?? []).map((part) => [part.doc, part.revision]));
    // A scene kept behind the tab shown is drawn again from the state once its window is active.
    const visible = new Set(visibleWindows(layoutNow()));
    for (const [id] of views) {
      if (!visible.has(id)) continue;
      const doc = docOf(id);
      // The window of a held sketch keeps the sketch drawn as it was left.
      if (doc === null || id === activeId || store.get().doc !== active || id === store.get().consultation?.window) continue;
      const sameDoc = doc === active;
      const scenes = liveViews(id);
      for (const scene of scenes) {
        if (styled.get(scene) === renderStyle) continue;
        styled.set(scene, renderStyle);
        scene.setRenderStyle(renderStyle);
      }
      for (const scene of scenes) {
        scene.setPerspective(perspective);
        scene.setBackgroundSettings(background);
        scene.setStudioScene(studioScene);
      }
      // A second window of the displayed part draws what the state holds; none while a component is the work part.
      const picture = sameDoc ? app.displayedPicture() : await pictureOf(doc, known);
      if (!picture) continue;
      for (const scene of scenes) scene.setSceneLights(readLights(picture.document.lights));
      const assembly = picture.document.assembly && picture.document.assembly.components.length > 0 ? picture.document.assembly : null;
      const revisionOf = (part: { doc: number; revision: number }) => known.get(part.doc) ?? part.revision;
      const components = `${(assembly?.parts ?? []).map((part) => `${part.doc}:${revisionOf(part)}`).join(",")}|${JSON.stringify(assembly?.occurrences.map((each) => [each.matrix, each.visible]) ?? [])}`;
      if (scenes.every((scene) => samePicture(drawnInactive.get(scene)?.picture, picture) && drawnInactive.get(scene)?.components === components && !unfitted.has(scene))) continue;
      const parts = new Map<number, Mesh>();
      for (const part of assembly?.parts ?? []) {
        if (part.doc === doc) continue;
        const made = await meshOf(part.doc, revisionOf(part), part.bodies);
        if (made) parts.set(part.doc, made);
      }
      const datums = assembly ? await placedComponentDatums(assembly, doc, revisionOf) : { objects: [], systems: [] };
      if (activeWindow() === id || (sameDoc ? store.get().doc !== doc : store.get().doc === doc || pictures.get(doc) !== picture)) continue;
      const instances: ComponentInstance[] = (assembly?.occurrences ?? []).flatMap((occurrence) => (occurrence.path.length > 0 && occurrence.visible ? [{ doc: shownMesh(occurrence, parts), matrix: occurrence.matrix, faceBase: occurrence.faceBase, edgeBase: occurrence.edgeBase, state: "normal" as const }] : []));
      for (const scene of liveViews(id)) {
        app.drawPicture(scene, picture);
        scene.setComponents(parts, instances);
        scene.setComponentDatums(datums.objects, datums.systems);
        drawnInactive.set(scene, { picture, components });
        if (unfitted.has(scene)) {
          unfitted.delete(scene);
          scene.setStandardView("trimetric", false);
          scene.fit(false);
        }
      }
    }
  } finally {
    inactiveRunning = false;
    if (inactiveAgain) {
      inactiveAgain = false;
      scheduleInactive();
    }
  }
}

function scheduleInactive(soon = false): void {
  clearTimeout(inactiveTimer);
  inactiveTimer = setTimeout(() => void refreshInactive().catch(() => {}), soon ? 0 : 120);
}

store.subscribe(() => {
  const { document, renderStyle, perspective, background, doc, windowLayout, mesh, wire } = store.get();
  const now = [document, renderStyle, perspective, background, doc, windowLayout, mesh, wire];
  if (now.every((value, index) => value === watched[index])) return;
  // The displayed part changed: an assembly not displayed that holds it is asked for again.
  if (document !== watched[0] && doc === watched[4] && doc !== null && !switching) for (const [other, picture] of pictures) if (other !== doc && picture.document.assembly?.parts.some((part) => part.doc === doc)) stalePictures.add(other);
  watched = now;
  if (views.size > 1) scheduleInactive();
});

/** For the bench: what the last switch to another part spent in each step, in milliseconds of the page clock. */
export const windowSwitchTimes: Record<string, number> = {};

function switchLaps(): (step: string) => void {
  for (const key of Object.keys(windowSwitchTimes)) delete windowSwitchTimes[key];
  const start = performance.now();
  let at = start;
  return (step) => {
    const now = performance.now();
    windowSwitchTimes[step] = now - at;
    windowSwitchTimes.total = now - start;
    at = now;
  };
}

if (import.meta.env.DEV && typeof window !== "undefined") Object.assign(window, { __monge3dSwitch: () => ({ ...windowSwitchTimes }) });

// --- parts and their windows ------------------------------------------------------------------

/** The first name `model<n>` no open part has. */
export function freeName(prefix = "model"): string {
  const taken = new Set(store.get().openParts.map((each) => each.name));
  let count = 1;
  while (taken.has(`${prefix}${count}`)) count++;
  return `${prefix}${count}`;
}

export interface DisplayOptions {
  /** For a part that has no tab yet. */
  name?: string;
  dirty?: boolean;
  assembly?: boolean;
  displayStack?: number[];
  /** Which of the part's windows becomes active; by default the one shown, else its first. */
  window?: number;
}

/**
 * Makes a part the displayed one, in a window of its own if it has none: the ribbon, the navigators
 * and every command then speak of it. Refused while a sketch is being edited.
 */
export async function displayPart(doc: number, options: DisplayOptions = {}): Promise<boolean> {
  const lap = switchLaps();
  const state = store.get();
  const existing = state.openParts.find((each) => each.doc === doc);
  if (state.doc === doc && existing) {
    const target = windowForDoc(state.windowLayout, doc, options.window ?? null);
    return target === null || target === state.windowLayout.active ? true : focusWindow(target);
  }
  if (!leaveFor(windowForDoc(state.windowLayout, doc, options.window ?? null), "Finish or exit the sketch before displaying another part")) return false;
  const part: OpenPart = existing ?? { doc, name: options.name ?? freeName(), dirty: options.dirty ?? false, assembly: options.assembly ?? state.assemblies, components: false };
  await app.cancelCommand();
  app.select(null);
  app.dropRotationReference();
  switching = true;
  try {
    const previous = store.get().doc;
    // Taken before the work part is given back to the part, while the state still holds what its window shows.
    const picture = app.displayedPicture();
    const changes = app.displayedChanges();
    const whole = app.displayedWhole();
    // Displaying another part makes it the work part: the assembly left keeps no component as its work part.
    if (previous !== null && workPart()) {
      await app.engine.setWorkPart(previous, []).catch(() => undefined);
      store.set({ status: "" });
    }
    if (previous !== null) keep(previous, picture, changes);
    if (previous !== null && whole) leftWithWorkPart = { doc: previous, picture: { ...whole, wire: null } };
    lap("leave");
    const was = kept.get(doc);
    const now = store.get();
    const target = windowForDoc(now.windowLayout, doc, options.window ?? null);
    const windowLayout = target !== null ? activated(now.windowLayout, target) : opened(now.windowLayout, { id: newWindowId(now.windowLayout, doc), doc });
    const id = windowLayout.active!;
    const fresh = needsCamera(id);
    const displayStack = options.displayStack ?? was?.displayStack ?? now.displayStack.filter((each) => each !== doc);
    // The Assemblies tab and the Assembly Navigator follow the part displayed: an assembly, or a part opened from one.
    const assemblies = part.assembly || displayStack.length > 0;
    const opening = was ? { tab: was.tab, pmiApplication: was.pmiApplication, sheetMetalApplication: was.sheetMetalApplication } : newPartWorkbench(now);
    const tab = opening.tab;
    // The window shows the part at once: drawn from what it showed when left, or empty while the engine is first asked.
    const shown = currentPicture(doc, now);
    if (previous !== null && now.windowLayout.active !== null && now.windowLayout.active !== id) app.detachViewport(groupOf(now.windowLayout.active));
    store.set({
      doc,
      ...shownFrom(shown),
      partLoading: shown ? null : doc,
      openParts: withPart(now.openParts, part),
      windowLayout,
      command: null,
      assemblyDialog: null,
      setsDialog: null,
      explosionDialog: null,
      measure: null,
      panel: null,
      menu: null,
      renaming: null,
      renamingComponent: null,
      renamingConstraint: null,
      selection: [],
      // The view section belongs to the part: another part shows its own, or none.
      clipSection: was?.clipSection ?? null,
      sectionClipped: was?.sectionClipped ?? false,
      // One part, one context: the selection filter of a part does not follow into another.
      ...(was?.selection ?? SELECTION_DEFAULTS),
      sectionOpen: false,
      sectionPicking: null,
      rotationPicking: false,
      displayStack,
      navigatorTab: part.assembly ? (was?.navigatorTab ?? "assembly") : "part",
      assemblies,
      tab: tab === "assemblies" && !assemblies ? "home" : tab,
      pmiApplication: opening.pmiApplication,
      sheetMetalApplication: opening.sheetMetalApplication,
    });
    lap("state");
    await sceneOf(id);
    lap("scene");
    app.attachViewport(groupOf(id));
    app.dropRotationReference();
    app.showSection();
    lap("attach");
    await (shown ? showAgain(doc, shown) : app.refresh());
    lap("refresh");
    // A drawing starts on its own navigator: its components are one tab away.
    const drawing = Boolean((store.get().document as { drawing?: unknown } | null)?.drawing);
    if (store.get().assembly !== null && !store.get().assemblies) store.set({ assemblies: true, navigatorTab: drawing ? "part" : "assembly" });
    else if (drawing && !was?.navigatorTab && store.get().navigatorTab !== "part") store.set({ navigatorTab: "part" });
    // The Constraint Navigator is a tab of a displayed assembly only.
    if (store.get().navigatorTab === "constraints" && (drawing || store.get().assembly === null)) store.set({ navigatorTab: "part" });
    app.markSaved(!part.dirty, part.name);
    if (fresh) placeCamera(id);
  } finally {
    switching = false;
    if (store.get().partLoading !== null) store.set({ partLoading: null });
  }
  store.set({ openParts: withPart(store.get().openParts, { ...part, assembly: part.assembly || store.get().assembly !== null, components: store.get().assembly !== null }) });
  resumeIfBack();
  lap("end");
  const left = leftWithWorkPart;
  leftWithWorkPart = null;
  if (left) void pictureWithoutWorkPart(left.doc, left.picture);
  return true;
}

let leftWithWorkPart: { doc: number; picture: app.PartPicture } | null = null;

/**
 * An assembly left with a component as its work part: its picture read once the switch is done, its bodies and names
 * kept when its revision has not moved, so that going back to it needs no round trip either.
 */
async function pictureWithoutWorkPart(doc: number, whole: app.PartPicture): Promise<void> {
  const changes = app.engine.changes();
  const [document, wire] = await Promise.all([app.engine.partDocumentState(doc), app.engine.tessellateWireframe(doc, app.LINEAR_DEFLECTION)]).catch(() => [null, null] as const);
  const picture = document ? pictureWithoutWork(whole, document, wire) : null;
  if (!picture || store.get().doc === doc || pictures.has(doc) || !store.get().openParts.some((part) => part.doc === doc)) return;
  seenRevisions.set(doc, picture.document.revision);
  for (const part of picture.document.assembly?.parts ?? []) seenRevisions.set(part.doc, part.revision);
  hold(doc, picture, changes);
}

/**
 * A kept picture still current is shown again without meshing anything; one the engine moved past is not, and must not
 * be: drawing its components reads the datums of the parts it holds exact, which builds a part opened lightweight since.
 */
async function showAgain(doc: number, picture: app.PartPicture): Promise<void> {
  const changes = app.engine.changes();
  if (shownAsKept(pictureChanges.get(doc), changes)) return app.revisit(picture, changes);
  const document = await app.engine.partDocumentState(doc).catch(() => null);
  if (document && pictureCurrent(picture, doc, document)) await app.revisit({ ...picture, document }, changes);
  else await app.refresh();
}

/** Documents replaced by a file opened keep their ids but start their revisions again: nothing kept of them is current. */
export function forgetReplacedPictures(docs: readonly number[]): void {
  for (const doc of docs) {
    hold(doc, null, null);
    seenRevisions.delete(doc);
    partMeshes.delete(doc);
  }
  for (const [other, picture] of pictures) if (picture.document.assembly?.parts.some((part) => docs.includes(part.doc))) stalePictures.add(other);
}

/** The picture kept for `doc` when it is not behind the engine: a part changed elsewhere since is asked for again. */
function currentPicture(doc: number, state: AppState): app.PartPicture | null {
  const held = pictures.get(doc);
  const known = new Map([...seenRevisions, ...(state.assembly?.parts ?? []).map((part) => [part.doc, part.revision] as const)]);
  return held && !stalePictures.has(doc) && !pictureBehind(held, doc, known) ? held : null;
}

/** What the state holds of the part being displayed until the engine answers: never what the part left showed. */
function shownFrom(picture: app.PartPicture | null): Partial<AppState> {
  const assembly = picture?.document.assembly;
  return {
    document: picture?.document ?? null,
    mesh: picture?.mesh ?? null,
    names: picture?.names ?? null,
    wire: picture?.wire ?? null,
    wirePreview: null,
    preview: null,
    hover: null,
    bodyDisplay: app.displayFromDocument(picture?.document ?? null),
    assembly: assembly && assembly.components.length > 0 ? assembly : null,
    explodedView: null,
  };
}

/**
 * Before window `target` (null: a window not made yet) becomes active: a sketch edited in the
 * active window is held, and the windows are consulted until it is returned to. False when the
 * sketch cannot be held.
 */
function leaveFor(target: number | null, refusal: string): boolean {
  const { consultation, doc, openParts } = store.get();
  if (windowSwitch(consultation, app.sketchEditing(), target ?? -1) !== "consult") return true;
  const from = activeWindow();
  if (!app.sketchCanBeHeld() || from === null || doc === null) {
    store.set({ status: refusal });
    return false;
  }
  return app.holdSketch({ doc, window: from, part: openParts.find((each) => each.doc === doc)?.name ?? "the sketch's part" });
}

/** The window of the held sketch active again: the sketch resumes as it was left. */
function resumeIfBack(): void {
  const { consultation, doc } = store.get();
  if (consultation && activeWindow() === consultation.window && doc === consultation.doc) app.resumeHeldSketch();
}

/** Return to Sketch: the window of the held sketch made active. */
export function returnToSketch(): void {
  const consultation = store.get().consultation;
  if (consultation) chooseWindow(consultation.window);
}

/** Another window of the displayed part made active: the controller draws in it from then on, the window left shows the part without selection. */
async function focusWindow(id: number): Promise<boolean> {
  if (!leaveFor(id, "Finish or exit the sketch before going to another window")) return false;
  await app.cancelCommand();
  app.select(null);
  const previous = activeWindow();
  keepCamera(previous);
  if (previous !== null) app.detachViewport(groupOf(previous));
  const fresh = needsCamera(id);
  store.set({ windowLayout: activated(layoutNow(), id), menu: null, selection: [] });
  await sceneOf(id);
  app.attachViewport(groupOf(id));
  if (fresh) placeCamera(id);
  scheduleInactive(true);
  resumeIfBack();
  return true;
}

/** Window `id` made the active one, its part displayed. */
function showWindow(id: number): Promise<boolean> {
  const doc = docOf(id);
  if (doc === null) return Promise.resolve(false);
  if (doc !== store.get().doc) return displayPart(doc, { window: id });
  return id === activeWindow() ? Promise.resolve(true) : focusWindow(id);
}

/** After the engine lost its session and a part was reopened alone: it is the only tab. */
export async function onlyPart(doc: number, name: string): Promise<void> {
  kept.clear();
  keptViews.clear();
  pictures.clear();
  seenRevisions.clear();
  store.set({ doc: null, openParts: [], windowLayout: NO_WINDOWS, viewLayouts: {} });
  await displayPart(doc, { name, dirty: true });
}

/** Ctrl+Tab and Ctrl+Shift+Tab: the next window in the order of the tabs. */
export function cyclePart(step: 1 | -1): void {
  const { windowLayout, busy } = store.get();
  if (busy) return;
  const next = cycledWindow(windowLayout, step);
  if (next !== null && next !== windowLayout.active) chooseWindow(next);
}

export function choosePart(doc: number): void {
  if (doc !== store.get().doc) void app.run(async () => void (await displayPart(doc)));
}

/** A click on a tab or in a window. */
export function chooseWindow(id: number): void {
  if (id !== activeWindow() || docOf(id) !== store.get().doc) void app.run(async () => void (await showWindow(id)));
}

/**
 * The cross of a tab. A window of a part shown in another window closes alone; the last window of
 * a part closes the part, once the user agrees when it has changes no file holds.
 */
export function requestClose(id: number): void {
  const layout = layoutNow();
  const doc = docOf(id);
  const part = store.get().openParts.find((each) => each.doc === doc);
  if (!part || doc === null) return;
  const shared = windowsOfDoc(layout, doc).length > 1;
  const refusal = closeRefusal(store.get().consultation, { windows: [id], doc: shared ? null : doc });
  if (refusal) return store.set({ status: refusal });
  if (shared) return void app.run(() => closeWindow(id));
  askBeforeClosing("Close", [doc], () => closeTab(doc));
}

/** The last window closing: the graphics area shows the start state, and a reload of the page opens no part. */
async function showNoPart(): Promise<boolean> {
  if (app.sketchInProgress()) {
    store.set({ status: "Finish or exit the sketch before closing the part" });
    return false;
  }
  await app.cancelCommand();
  app.select(null);
  app.dropRotationReference();
  const id = activeWindow();
  if (id !== null) app.detachViewport(groupOf(id));
  leaveApplications();
  app.showNoPart();
  try {
    localStorage.setItem(WINDOWS_KEY, JSON.stringify({ tabs: [], layout: NO_WINDOWS, viewLayouts: {} } satisfies SavedWindows));
  } catch {
    // Without storage the next visit starts as a first one.
  }
  return true;
}

/** File > Close: the displayed part and all its windows, once the user agrees when it has changes no file holds. */
export function requestCloseDisplayed(): void {
  const doc = closableDisplayed();
  if (doc !== null) askBeforeClosing("Close", [doc], () => closeTab(doc));
}

/** Close > Save and Close: the files with changes of the displayed part written without a question, then it closes. */
export function requestSaveAndClose(): void {
  const doc = closableDisplayed();
  if (doc !== null) saveBeforeClosing("Save and Close", [doc], () => closePart(doc));
}

function closableDisplayed(): number | null {
  const { doc, openParts } = store.get();
  if (doc === null || !openParts.some((each) => each.doc === doc)) return null;
  const refusal = closeRefusal(store.get().consultation, { windows: [], doc });
  if (refusal) return store.set({ status: refusal }), null;
  return doc;
}

/**
 * Every part closed: the displayed one last so that no other is displayed on the way, and
 * assemblies before the parts they hold so that those leave the session.
 */
async function closeEveryPart(): Promise<void> {
  const { openParts, doc } = store.get();
  const order = [...openParts.filter((each) => each.doc !== doc && each.assembly), ...openParts.filter((each) => each.doc !== doc && !each.assembly), ...openParts.filter((each) => each.doc === doc)];
  for (const part of order) await closePart(part.doc);
}

/** Close All, and Save All and Close: none while a sketch is edited. */
function closingAll(): boolean {
  if (store.get().openParts.length === 0) return false;
  if (app.sketchInProgress()) return store.set({ status: "Finish or exit the sketch before closing the parts" }), false;
  return true;
}

/** Close All: one question for the files with changes, those checked written first, then every part closed. */
export function requestCloseAll(): void {
  if (closingAll()) askBeforeClosing("Close All Parts", openRoots(), closeEveryPart);
}

/** Close > Save All and Close: every file with changes written without a question, then every part closed. */
export function requestSaveAllAndClose(): void {
  if (closingAll()) saveBeforeClosing("Save All and Close", openRoots(), closeEveryPart);
}

/** Close All Others of the menu of a tab: one question for all the parts with changes no file holds. */
export function requestCloseOthers(id: number): void {
  const layout = layoutNow();
  const doc = docOf(id);
  const others = store.get().openParts.filter((each) => each.doc !== doc);
  const siblings = layout.windows.filter((each) => each.doc === doc && each.id !== id).map((each) => each.id);
  if (doc === null || (others.length === 0 && siblings.length === 0)) return;
  const consultation = store.get().consultation;
  const refusal = closeRefusal(consultation, { windows: siblings, doc: others.some((each) => each.doc === consultation?.doc) ? (consultation?.doc ?? null) : null });
  if (refusal) return store.set({ status: refusal, menu: null });
  const proceed = async () => {
    if (!(await showWindow(id))) return;
    for (const other of siblings) await closeWindow(other);
    for (const other of others) await closePart(other.doc);
  };
  if (others.length === 0) return void app.run(proceed);
  askBeforeClosing("Close All Others", others.map((each) => each.doc), proceed);
}

/** The menu of a tab: Activate, Layout, Close, Close All, Maximize or Restore; and Close All Others and Save, kept from the earlier menu. */
export function tabMenuItems(id: number): MenuItem[] {
  const layout = layoutNow();
  const doc = docOf(id);
  const { openParts, doc: displayed } = store.get();
  const active = id === layout.active && doc === displayed;
  const frame = frameOfWindow(layout, id);
  const own = floatsOf(layout).find((each) => each.id === frame);
  const group = groupOfWindow(layout, id);
  const alone = own !== undefined && groupsOf(own.root).length === 1;
  const floating: MenuItem[] = canFloat()
    ? [
        { label: "Float Tab", disabled: alone && group?.tabs.length === 1, action: () => floatTab(id) },
        { label: "Float Tabbed Group", disabled: alone || !group, action: () => group && floatGroup(group.id) },
      ]
    : [];
  // Float All and Maximize belong to the main frame, Dock to Main to a floating one.
  const frameItems: MenuItem[] =
    frame === null
      ? [...(canFloat() ? [{ label: "Float All", action: floatAll }] : []), layout.maximized ? { label: "Restore", action: restoreMaximized } : { label: "Maximize", action: () => maximizeWindow(id) }]
      : [{ label: "Dock to Main", action: () => dockToMain(frame) }];
  return [
    { label: "Activate", disabled: active, action: () => chooseWindow(id) },
    ...floating,
    { label: "Layout", children: windowLayoutItems() },
    { label: "", separator: true },
    { label: "Close", action: () => requestClose(id) },
    { label: "Close All", action: requestCloseAll },
    { label: "Close All Others", disabled: openParts.length < 2 && layout.windows.length < 2, action: () => requestCloseOthers(id) },
    { label: "Save", shortcut: active ? "Ctrl+S" : undefined, action: () => void (doc === displayed ? app.savePart() : app.run(async () => void (await showWindow(id))).then(() => app.savePart())) },
    { label: "", separator: true },
    ...frameItems,
  ];
}

// --- floating frames ----------------------------------------------------------------------------

/** Where each window last floated, for the session: floated again, it opens there. */
const floatedAt = new Map<number, FloatBounds>();
const FLOAT_SIZE = { width: 960, height: 680 };

/** A place for a new floating frame: where its window last floated, else down and right of the main window, each new frame further. */
function placeFor(id: number | undefined): FloatBounds {
  const known = id === undefined ? undefined : floatedAt.get(id);
  if (known) return known;
  const offset = 48 + 32 * floatsOf(layoutNow()).length;
  return { x: Math.round(window.screenX + offset), y: Math.round(window.screenY + offset), ...FLOAT_SIZE };
}

/** Float Tab: the window alone in an operating system window of its own, made active. */
export function floatTab(id: number, bounds?: FloatBounds): void {
  const layout = layoutNow();
  store.set({ windowLayout: { ...floatedTab(layout, id, bounds ?? placeFor(id)), active: layout.active }, menu: null, draggingWindow: null });
  chooseWindow(id);
}

/** Float Tabbed Group: the group with every tab in an operating system window of its own. */
export function floatGroup(group: number): void {
  const layout = layoutNow();
  const shown = allGroups(layout).find((each) => each.id === group)?.active;
  store.set({ windowLayout: { ...floatedGroup(layout, group, placeFor(shown)), active: layout.active }, menu: null });
  if (shown !== undefined) chooseWindow(shown);
}

/** Float All: every group of the main frame, as arranged, in one operating system window. */
export function floatAll(): void {
  store.set({ windowLayout: floatedAll(layoutNow(), placeFor(undefined)), menu: null });
}

/** Dock to Main, and the close button of a floating frame: its windows back in the main frame. */
export function dockToMain(frame: number): void {
  const layout = layoutNow();
  const docking = floatsOf(layout).find((each) => each.id === frame);
  if (!docking) return;
  if (docking.bounds) for (const group of groupsOf(docking.root)) for (const id of group.tabs) floatedAt.set(id, docking.bounds);
  store.set({ windowLayout: dockedToMain(layout, frame), menu: null });
}

/** The frame was moved or sized on the screens. */
export function noteFloatBounds(frame: number, bounds: FloatBounds): void {
  const layout = layoutNow();
  const next = withFloatBounds(layout, frame, bounds);
  if (next !== layout) store.set({ windowLayout: next });
}

/** The Window Layout presets, the one in force checked, then Reset Layout. */
export function windowLayoutItems(): MenuItem[] {
  const { preset } = layoutNow();
  return [...PRESETS.map(({ preset: each, label }): MenuItem => ({ label, checked: preset === each, action: () => applyWindowLayout(each) })), { label: "", separator: true }, { label: "Reset Layout", action: resetLayout }];
}

/** A tab dropped on the strip of a group, before the tab `before` or last: the window shows there, active. */
export function moveTab(id: number, group: number, before: number | null = null): void {
  const layout = layoutNow();
  store.set({ windowLayout: { ...moved(layout, id, group, before), active: layout.active }, draggingWindow: null });
  chooseWindow(id);
}

/** A tab dropped on an edge of a group: the group split, as docking control does. */
export function dockTab(id: number, group: number, side: DockSide): void {
  const layout = layoutNow();
  store.set({ windowLayout: { ...docked(layout, id, group, side), active: layout.active }, draggingWindow: null });
  chooseWindow(id);
}

export function dragTab(id: number | null): void {
  if (store.get().draggingWindow !== id) store.set({ draggingWindow: id });
}

export async function usedElsewhere(doc: number): Promise<boolean> {
  return (await assembliesUsing(doc)).length > 0;
}

/** The names of the open assemblies that hold the part. */
async function assembliesUsing(doc: number): Promise<string[]> {
  const users: string[] = [];
  for (const other of store.get().openParts) {
    if (other.doc === doc || !other.assembly) continue;
    const state = await app.engine.partDocumentState(other.doc).catch(() => null);
    if (state?.assembly?.parts.some((part) => part.doc === doc)) users.push(other.name);
  }
  return users;
}

/** Close of a part's tab: a part that an open assembly holds stays loaded as its component, which the status says. */
async function closeTab(doc: number): Promise<void> {
  const name = store.get().openParts.find((each) => each.doc === doc)?.name;
  const users = await assembliesUsing(doc);
  await closePart(doc);
  if (name && users.length > 0 && !store.get().openParts.some((each) => each.doc === doc)) store.set({ status: `${name} closed: it stays loaded as a component of ${users.join(", ")}` });
}

/** Closes one window of a part shown in another window too. */
async function closeWindow(id: number): Promise<void> {
  const refusal = closeRefusal(store.get().consultation, { windows: [id], doc: null });
  if (refusal) return void store.set({ status: refusal });
  const layout = layoutNow();
  if (layout.active === id) {
    const next = closed(layout, id).active;
    if (next !== null && !(await showWindow(next))) return;
  }
  keptViews.delete(id);
  store.set({ windowLayout: closed(layoutNow(), id), viewLayouts: withoutLayout(id) });
}

/**
 * Closes every window of a part; the part leaves the session unless an open assembly shows it, or
 * `inEngine` is false when the engine closed it already. After the last window no part is displayed.
 */
export async function closePart(doc: number, inEngine = true): Promise<void> {
  const state = store.get();
  const own = windowsOfDoc(state.windowLayout, doc).map((each) => each.id);
  const refusal = closeRefusal(state.consultation, { windows: own, doc });
  if (refusal) return void store.set({ status: refusal });
  if (state.doc === doc) {
    const next = own.reduce(closed, state.windowLayout).active;
    const shown = next === null ? await showNoPart() : await showWindow(next);
    if (!shown) return;
  }
  // Not awaited: the engine answers in order, so a later request finds the part closed, and the window does not wait while it is freed.
  if (inEngine && !(await usedElsewhere(doc))) void app.engine.closeDocument(doc).catch(() => {});
  kept.delete(doc);
  for (const [other, each] of kept) if (each.displayStack.includes(doc)) kept.set(other, { ...each, displayStack: each.displayStack.filter((one) => one !== doc) });
  hold(doc, null, null);
  stalePictures.delete(doc);
  partMeshes.delete(doc);
  own.forEach((id) => keptViews.delete(id));
  const viewLayouts = Object.fromEntries(Object.entries(store.get().viewLayouts).filter(([key]) => !own.includes(Number(key))));
  store.set({ openParts: store.get().openParts.filter((each) => each.doc !== doc), windowLayout: own.reduce(closed, store.get().windowLayout), displayStack: store.get().displayStack.filter((each) => each !== doc), viewLayouts });
}

// --- arranging windows --------------------------------------------------------------------------

/** Window Layout: the windows distributed into the groups of a preset. */
export function applyWindowLayout(preset: WindowPreset): void {
  store.set({ windowLayout: withPreset(layoutNow(), preset), menu: null, status: `Window Layout: ${PRESETS.find((each) => each.preset === preset)?.label ?? preset}` });
}

/** Reset Layout: every window back in one tabbed group. */
export function resetLayout(): void {
  store.set({ windowLayout: withPreset(layoutNow(), "1"), menu: null, status: "Every window is back in one tabbed group" });
}

/** Maximize of the tab menu: the window alone fills the graphics area, the other windows and the tab strips hidden. */
export function maximizeWindow(id: number): void {
  void app.run(async () => {
    if (await showWindow(id)) store.set({ windowLayout: { ...layoutNow(), maximized: true } });
  });
}

/** Restore: the windows and their groups back as they were. */
export function restoreMaximized(): void {
  store.set({ windowLayout: { ...layoutNow(), maximized: false } });
}

/** New Window: the displayed part in a second window next to the active tab, seen from where the active window looks. */
export function newWindow(): void {
  void app.run(async () => {
    const layout = layoutNow();
    const doc = store.get().doc;
    if (doc === null || layout.active === null) return;
    const id = newWindowId(layout, doc);
    const camera = views.get(layout.active)?.[0]?.saveView();
    if (camera) keptViews.set(id, camera);
    store.set({ windowLayout: { ...opened(layout, { id, doc }), active: layout.active } });
    if (await focusWindow(id)) store.set({ status: `${windowLabel(layoutNow(), store.get().openParts, id)} opened in a new window` });
  });
}

/** Switch Window: the Document Windows, the active one first, then the Tool Windows. */
export function switchWindowItems(): MenuItem[] {
  const layout = layoutNow();
  const { openParts, assemblies, navigatorTab } = store.get();
  return [
    { label: "Document Windows", heading: true },
    ...switchOrder(layout).map((id): MenuItem => ({ label: windowLabel(layout, openParts, id), icon: partIcon(openParts.find((part) => part.doc === docOf(id))), checked: id === layout.active, action: () => chooseWindow(id) })),
    { label: "Tool Windows", heading: true },
    { label: "Part Navigator", checked: navigatorTab === "part", action: () => store.set({ navigatorTab: "part" }) },
    ...(assemblies ? [{ label: "Assembly Navigator", checked: navigatorTab === "assembly", action: () => store.set({ navigatorTab: "assembly" as const }) }] : []),
    ...(assemblies && store.get().assembly && !(store.get().document as { drawing?: unknown } | null)?.drawing ? [{ label: "Constraint Navigator", checked: navigatorTab === "constraints", action: () => store.set({ navigatorTab: "constraints" as const }) }] : []),
  ];
}

/** The separator after pane `index` of the split at `path` moved by `delta`, a share of that split. */
export function resizeWindows(path: readonly number[], index: number, delta: number, frame: number | null = null): void {
  store.set({ windowLayout: resizedPane(layoutNow(), path, index, delta, frame) });
}

// --- view layouts ---------------------------------------------------------------------------

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function withoutLayout(id: number): Record<number, ViewLayout> {
  return Object.fromEntries(Object.entries(store.get().viewLayouts).filter(([key]) => Number(key) !== id));
}

function setViewLayout(id: number, layout: ViewLayout | null): void {
  const rest = withoutLayout(id);
  store.set({ viewLayouts: layout && splits(layout) ? { ...rest, [id]: layout } : rest });
}

/** View > Layout > New Layout: the active window split into views in their default orientations, each fitted. */
export function newViewLayout(name: LayoutName): void {
  void app.run(async () => {
    const id = activeWindow();
    if (id === null) return;
    const layout = newLayout(name);
    setViewLayout(id, layout);
    for (let frame = 0; frame < 60 && liveViews(id).length < layout.views.length; frame++) await nextFrame();
    await nextFrame();
    liveViews(id).forEach((scene, index) => scene.setStandardView(layout.views[index] ?? "trimetric", false));
    for (const scene of liveViews(id)) scene.fit(false);
    store.set({ status: `Layout ${LAYOUTS[name].label}` });
  });
}

// --- layouts saved under a name -------------------------------------------------------------

/** The layouts saved with the displayed part. */
export const savedLayouts = (): SavedLayout[] => store.get().savedLayouts;

/** The layout of the active window as it stands, a single view counting as L1. */
function currentLayout(id: number): ViewLayout {
  return store.get().viewLayouts[id] ?? newLayout("L1");
}

/** Default name of a new layout, Lay1, Lay2 and so on, the first not given yet. */
function freeLayoutName(): string {
  let n = 1;
  while (findSavedLayout(savedLayouts(), `Lay${n}`)) n++;
  return `Lay${n}`;
}

export const openSaveLayout = (open = store.get().savingLayout === null) => {
  const id = activeWindow();
  const title = id === null ? undefined : store.get().viewLayouts[id]?.title;
  store.set({ savingLayout: open ? (title ?? freeLayoutName()) : null });
};

/** Save Layout As, or Save under the name the layout was opened with: its views, separators, Work View and the camera of each view. */
export async function saveLayout(name: string): Promise<boolean> {
  const clean = name.trim();
  const id = activeWindow();
  if (id === null) return false;
  if (!clean) return store.set({ status: "Type a name for the layout" }), false;
  if (clean.toUpperCase() in LAYOUTS) return store.set({ status: `${clean.toUpperCase()} is a standard layout and cannot be replaced` }), false;
  const layout = { ...currentLayout(id), title: clean };
  const scenes = splits(store.get().viewLayouts[id]) ? liveViews(id) : liveViews(id).slice(0, 1);
  if (scenes.length !== layout.views.length) return store.set({ status: "The views of the layout are not drawn yet" }), false;
  const cameras = scenes.map((scene): LayoutCamera => {
    const { orientation: q, centre, half } = scene.saveView();
    return { orientation: [q.x, q.y, q.z, q.w], centre: centre.toArray() as LayoutCamera["centre"], half };
  });
  const replacing = findSavedLayout(savedLayouts(), clean) !== undefined;
  const done = await app.changeViews((part) => app.engine.saveLayout(part, storedLayout({ name: clean, layout, cameras })), replacing ? `Layout ${clean} replaced` : `Layout saved as ${clean}`, { savingLayout: null });
  if (done) setViewLayout(id, layout);
  return done;
}

/** Open Layout: the views of a saved layout, each where it looked from when it was saved. */
export function openLayout(name: string): void {
  void app.run(async () => {
    const id = activeWindow();
    const saved = findSavedLayout(savedLayouts(), name);
    if (id === null || !saved) return;
    setViewLayout(id, saved.layout);
    const count = saved.layout.views.length;
    for (let frame = 0; frame < 60 && liveViews(id).length < count; frame++) await nextFrame();
    await nextFrame();
    liveViews(id).forEach((scene, index) => {
      const camera = saved.cameras[index];
      if (camera) lookFrom(scene, camera);
    });
    store.set({ status: `Layout ${saved.name}` });
  });
}

export async function deleteLayout(name: string): Promise<boolean> {
  const id = activeWindow();
  const saved = findSavedLayout(savedLayouts(), name);
  if (id === null || !saved) return false;
  const done = await app.changeViews((part) => app.engine.deleteLayout(part, saved.name), `Layout ${saved.name} deleted`, {});
  const layout = store.get().viewLayouts[id];
  if (done && layout?.title && findSavedLayout([saved], layout.title)) setViewLayout(id, { ...layout, title: undefined });
  return done;
}

/** Fit All Views: every view of the layout frames the part, each in its own orientation. */
export function fitAllViews(): void {
  const id = activeWindow();
  if (id === null) return;
  for (const scene of liveViews(id)) {
    scene.setInset(0);
    scene.fit();
  }
}

/**
 * Replace View: view `index` of the layout, the Work View by default, turned to a standard view or
 * to a view saved with the part, and fitted when `fit` is set, as the Fit View check box.
 */
export function replaceView(by: Replacement, index?: number, fit = true): boolean {
  const id = activeWindow();
  if (id === null) return false;
  const layout = store.get().viewLayouts[id];
  const split = splits(layout);
  const target = split ? (index ?? layout.work) : 0;
  const saved = "saved" in by ? app.namedViews().find((each) => each.name === by.saved) : undefined;
  const scene = split ? views.get(id)?.[target] : workScene(id);
  if (!scene || ("saved" in by && !saved)) return false;
  if (split) setViewLayout(id, replaced(layout, by, target));
  if ("view" in by) scene.setStandardView(by.view, false);
  else if (saved) lookFrom(scene, saved);
  if (fit) scene.fit(false);
  return true;
}

function lookFrom(scene: ViewportScene, camera: LayoutCamera): void {
  const current = scene.saveView();
  scene.restoreView({ orientation: current.orientation.clone().set(...camera.orientation), centre: current.centre.clone().set(...camera.centre), half: camera.half }, false);
}

/** The Replace View dialog: the view to replace, the Work View at first, and what replaces it, as `view:<standard>` or `saved:<name>`. */
export function openReplaceView(open = store.get().replacingView === null): void {
  const id = activeWindow();
  store.set({ replacingView: open && id !== null ? freshReplacement(id, store.get().viewLayouts[id]) : null });
}

store.subscribe(() => {
  const state = store.get().replacingView;
  const id = activeWindow();
  if (!state) return;
  if (id === null) return store.set({ replacingView: null });
  const kept = replacementIn(state, id, store.get().viewLayouts[id]);
  if (kept !== state) store.set({ replacingView: kept });
});

/** OK or Apply of Replace View. */
export function confirmReplaceView(keepOpen = false): void {
  const state = store.get().replacingView;
  if (!state) return;
  const [kind, ...rest] = state.by.split(":");
  const value = rest.join(":");
  const done = replaceView(kind === "saved" ? { saved: value } : { view: value as StandardView }, state.target, state.fit);
  if (!done) return store.set({ status: "That view cannot replace a view of this window" });
  if (!keepOpen) store.set({ replacingView: null });
}

/** A click in a view of the layout makes it the Work View; it is also the view Replace View replaces while its dialog is open. */
export function chooseWorkView(id: number, index: number): void {
  const layout = store.get().viewLayouts[id];
  if (splits(layout) && layout.work !== index) setViewLayout(id, withWork(layout, index));
  const replacing = store.get().replacingView;
  if (replacing && splits(layout) && (replacing.window !== id || replacing.target !== index)) store.set({ replacingView: { ...replacing, window: id, layout: layout.name, target: index } });
}

/** Expand, from the view's popup: the view fills the window and becomes the Work View; again (Unexpand), the layout comes back. */
export function expandView(id: number, index: number): void {
  const layout = store.get().viewLayouts[id];
  if (splits(layout)) setViewLayout(id, expandedLayout(layout, index));
}

/**
 * Whether MB3 in a view that is not the Work View opens that view's own popup. Not while a
 * command, a sketch or a measurement runs: their popups and what they pick follow the Work View,
 * so MB3 then makes the view clicked the Work View first, as MB1 does.
 */
export function viewPopupApplies(): boolean {
  const state = store.get();
  return !state.command && !state.sketch && !state.measure && !state.assemblyDialog;
}

/** The entries the popup of the Work View begins with while the active window is split. */
export function workViewItems(): MenuItem[] {
  const id = activeWindow();
  const layout = id === null ? undefined : store.get().viewLayouts[id];
  return id !== null && splits(layout) ? layoutViewItems(id, layout.work) : [];
}

/** What view popup adds in a view of a layout: Work View, and Expand or Unexpand. */
export function layoutViewItems(id: number, index: number): MenuItem[] {
  const layout = store.get().viewLayouts[id];
  if (!splits(layout)) return [];
  return [
    { label: "Work View", checked: layout.work === index, disabled: layout.work === index, action: () => chooseWorkView(id, index) },
    { label: layout.expanded === index ? "Unexpand" : "Expand", action: () => expandView(id, index) },
    { label: "Synchronize Views", checked: layout.synchronized === syncGroup(layout.views[index]), action: () => setViewLayout(id, withSynchronized(store.get().viewLayouts[id]!, index)) },
    { label: "Lock Rotations", checked: layout.locked?.includes(index) === true, action: () => setViewLayout(id, withLockToggled(store.get().viewLayouts[id]!, index)) },
  ];
}

/**
 * MB3 on the background of a view of the layout that is not the Work View: its popup, at the
 * pointer, with Work View, Expand and Fit for that view. False where the ordinary popup applies.
 * MB3 does not make a view the Work View, so that Work View in this popup means something.
 */
export function viewPopup(id: number, index: number, host: Element, x: number, y: number): boolean {
  const state = store.get();
  const layout = state.viewLayouts[id];
  if (!isShownWindow(id) || !splits(layout) || layout.work === index || !viewPopupApplies()) return false;
  const at = host.getBoundingClientRect();
  const main = document.querySelector("main")?.getBoundingClientRect();
  const fit: MenuItem = { label: "Fit", action: () => views.get(id)?.[index]?.fit() };
  store.set({ menu: { x: x + at.left - (main?.left ?? 0), y: y + at.top - (main?.top ?? 0), items: [...layoutViewItems(id, index), { label: "", separator: true }, fit] } });
  return true;
}

export function resizeViews(id: number, axis: "columns" | "rows", index: number, delta: number): void {
  const layout = store.get().viewLayouts[id];
  if (splits(layout)) setViewLayout(id, resizedLayout(layout, axis, index, delta));
}

// --- the tabs of the previous visit --------------------------------------------------------

const WINDOWS_KEY = "monge3d.windows";

interface SavedWindows {
  tabs: (OpenPart & { part: string })[];
  /** The groups, their tabs, the active window, the separators; an earlier version kept another arrangement here. */
  layout: WindowLayout;
  viewLayouts: Record<number, ViewLayout>;
}

let saving = false;
let lastSaved: unknown[] = [];
store.subscribe(() => {
  if (!saving || switching) return;
  const { openParts, windowLayout, viewLayouts, consultation } = store.get();
  const now = [openParts, windowLayout, viewLayouts, partIds.size, consultation];
  if (now.every((value, index) => value === lastSaved[index])) return;
  lastSaved = now;
  const tabs = openParts.flatMap((part) => (partIds.has(part.doc) ? [{ ...part, part: partIds.get(part.doc)! }] : []));
  if (tabs.length === 0) return;
  // A reload comes back to the sketch it keeps, in its own window.
  const saved: SavedWindows = { tabs, layout: consultation ? activated(windowLayout, consultation.window) : windowLayout, viewLayouts };
  try {
    localStorage.setItem(WINDOWS_KEY, JSON.stringify(saved));
  } catch {
    // A browser without storage only loses the tabs at the next reload.
  }
});

/** The previous visit ended with every part closed. */
export const noPartsLeft = (): boolean => readSaved()?.tabs.length === 0;

function readSaved(): SavedWindows | null {
  try {
    const saved = JSON.parse(localStorage.getItem(WINDOWS_KEY) ?? "null") as SavedWindows | null;
    return Array.isArray(saved?.tabs) ? saved : null;
  } catch {
    return null;
  }
}

/**
 * At start: the windows of the previous visit whose documents the engine still holds, as the same
 * parts, come back in their groups, with the active window; false when none does. From then on the
 * windows are remembered.
 */
export async function restoreWindows(restore = true): Promise<boolean> {
  const saved = readSaved();
  saving = true;
  if (!restore || !saved || saved.tabs.length === 0) return false;
  const alive: SavedWindows["tabs"] = [];
  const holding = new Set<number>();
  for (const tab of saved.tabs) {
    const state = await app.engine.partDocumentState(tab.doc).catch(() => null);
    if (state?.part.id === tab.part) alive.push(tab);
    if (state?.assembly?.components.length) holding.add(tab.doc);
  }
  if (alive.length === 0) return false;
  for (const tab of alive) partIds.set(tab.doc, tab.part);
  const docs = alive.map((tab) => tab.doc);
  const layout = survivingLayout(saved.layout, docs, canFloat());
  const ids = layout.windows.map((each) => each.id);
  const viewLayouts = Object.fromEntries(Object.entries(saved.viewLayouts ?? {}).filter(([id]) => ids.includes(Number(id))));
  store.set({ openParts: alive.map(({ doc, name, dirty, assembly }) => ({ doc, name, dirty, assembly, components: holding.has(doc) })), windowLayout: layout, viewLayouts });
  const active = layout.active ?? ids[0]!;
  // Each part shown beside is displayed once, which gives the engine its name back for the lists of loaded parts.
  for (const id of visibleWindows(layout)) if (id !== active && docOfWindow(layout, id) !== docOfWindow(layout, active)) await displayPart(docOfWindow(layout, id)!, { window: id });
  await displayPart(docOfWindow(layout, active) ?? docs[0]!, { window: active });
  return true;
}

/** Open in Window: the part of a component in a tab of its own, Display Parent coming back to the assembly. */
export function openInWindow(doc: number, name: string): void {
  const assembly = store.get().doc;
  if (assembly === null) return;
  void app.run(async () => void (await displayPart(doc, { name, displayStack: [...store.get().displayStack, assembly] })));
}

export function componentWindowItems(found: { doc: number; loaded: boolean; partName: string; name: string }): MenuItem[] {
  return [
    { label: "Open in Window", disabled: !found.loaded, action: () => openInWindow(found.doc, found.partName || found.name) },
  ];
}
