// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyState, Explosion, ExplosionSummary } from "../engine/types";
import { closeStaleExplosionEdit, componentPathLabel, drawComponents, openMoveComponent, runPositioning, workPart } from "./assembly";
import { axisVector } from "./assemblyModel";
import { engine, refresh, run } from "./controller";
import { autoDistance, explodedMatrices, explosionDeleteProblem, explosionNameProblem, nextExplosionName, NO_EXPLOSION, pathKey, shownExplosionId, type ExplosionDialog } from "./explosionModel";
import { store } from "./store";

export const explosionsOf = (state: AssemblyState | null = store.get().assembly): ExplosionSummary[] => (state as (AssemblyState & { explosions?: ExplosionSummary[] }) | null)?.explosions ?? [];

/** The explosion the graphics window shows, or null for the assembly as it is. */
export function shownExplosion(): number | null {
  const { doc, workViewExplosion } = store.get();
  return doc === null ? null : shownExplosionId(explosionsOf(), workViewExplosion[doc]);
}

/** Where the explosion chosen for `doc` draws the occurrences of `state`, read again since anything may have moved them. */
export async function explodedViewOf(doc: number, state: AssemblyState | null): Promise<Explosion | null> {
  const remembered = store.get().workViewExplosion[doc];
  const id = shownExplosionId(explosionsOf(state), remembered);
  // An explosion taken away by Undo is not shown again by Redo: the view stays on the assembly as it is.
  if (id === null && remembered !== undefined) forget(doc);
  if (id === null) return null;
  try {
    return await engine.explosionState(doc, id);
  } catch {
    return null;
  }
}

let matrices: { of: Explosion; byPath: Map<string, number[]> } | null = null;

/** The matrix an occurrence is drawn with in the explosion shown; undefined where it is drawn as it is. */
export function explodedMatrix(path: readonly number[]): number[] | undefined {
  const view = store.get().explodedView;
  if (!view) return undefined;
  if (matrices?.of !== view) matrices = { of: view, byPath: explodedMatrices(view) };
  return matrices.byPath.get(pathKey(path));
}

function forget(doc: number): void {
  const chosen = { ...store.get().workViewExplosion };
  delete chosen[doc];
  store.set({ workViewExplosion: chosen });
}

/**
 * Commands that place components or designate their geometry work where the components are, and the
 * work part is modelled where its component is: the view leaves the explosion rather than mix the two.
 */
export function leaveExplodedView(command: string): void {
  const { doc } = store.get();
  if (doc === null || shownExplosion() === null) return;
  forget(doc);
  store.set({ explodedView: null, explosionDialog: null, status: `${command} works where the components are: the view shows ${NO_EXPLOSION}` });
  drawComponents();
}

export function chooseWorkViewExplosion(id: number | null): void {
  const { doc } = store.get();
  if (doc === null) return;
  if (id !== null && workPart() !== null) return store.set({ status: "An explosion is shown with the displayed assembly as the work part" });
  void run(async () => {
    const chosen = { ...store.get().workViewExplosion };
    if (id === null) delete chosen[doc];
    else chosen[doc] = id;
    store.set({ workViewExplosion: chosen });
    closeStaleExplosionEdit();
    const view = await explodedViewOf(doc, store.get().assembly);
    // Another choice, or another document, may have come while the engine answered.
    if (store.get().doc !== doc || store.get().workViewExplosion[doc] !== (id ?? undefined)) return;
    store.set({ explodedView: view });
    drawComponents();
    store.set({ status: id === null ? `The view shows ${NO_EXPLOSION}` : `The view shows ${explosionsOf().find((each) => each.id === id)?.name ?? "the explosion"}` });
  });
}

const dialogOf = <K extends ExplosionDialog["kind"]>(kind: K) => {
  const open = store.get().explosionDialog;
  return open?.kind === kind ? (open as Extract<ExplosionDialog, { kind: K }>) : null;
};

export const closeExplosionDialog = () => store.set({ explosionDialog: null });

export function updateExplosionDialog(patch: Partial<ExplosionDialog>): void {
  const open = store.get().explosionDialog;
  if (open) store.set({ explosionDialog: { ...open, ...patch, error: "" } as ExplosionDialog });
}

function open(dialog: ExplosionDialog): void {
  store.set({ explosionDialog: dialog, assemblyDialog: null, setsDialog: null, menu: null });
}

export const openNewExplosion = () => open({ kind: "newExplosion", name: nextExplosionName(explosionsOf()), error: "" });
export const openAutoExplode = () => open({ kind: "autoExplode", distance: "50", direction: "middle", error: "" });
export const openUnexplode = () => open({ kind: "unexplode", error: "" });
export const openDeleteExplosion = () => open({ kind: "deleteExplosion", selected: explosionsOf().find((each) => each.id !== shownExplosion())?.id ?? null, error: "" });

/** Edit Explosion: Move Component acting on where the components of the explosion shown are drawn. */
export function openEditExplosion(ids?: number[]): void {
  const id = shownExplosion();
  if (id === null) return store.set({ status: `Edit Explosion: choose an explosion to show first, not ${NO_EXPLOSION}`, menu: null });
  store.set({ explosionDialog: null });
  void openMoveComponent(ids, id);
}

/** The components selected in the graphics window or in the Assembly Navigator, at any depth. */
export const selectedComponentPaths = (): number[][] => store.get().selection.flatMap((target) => (target.kind === "component" ? [[...target.path]] : []));

function change(failed: (message: string) => void, action: (doc: number, explosion: number) => Promise<string>, after?: () => void): void {
  const { doc } = store.get();
  const explosion = shownExplosion();
  if (doc === null || explosion === null) return failed(`Choose an explosion to show first, not ${NO_EXPLOSION}`);
  void runPositioning(async () => {
    let status: string;
    try {
      status = await action(doc, explosion);
    } catch (error) {
      failed(error instanceof Error ? error.message : String(error));
      return;
    }
    await refresh();
    drawComponents();
    after?.();
    store.set({ status });
  });
}

export function newExplosionApply(): void {
  const dialog = dialogOf("newExplosion");
  const { doc } = store.get();
  if (!dialog || doc === null) return;
  const problem = explosionNameProblem(explosionsOf(), dialog.name);
  if (problem) return store.set({ explosionDialog: { ...dialog, error: problem } });
  const name = dialog.name.trim();
  void runPositioning(async () => {
    const id = await engine.createExplosion(doc, name);
    store.set({ workViewExplosion: { ...store.get().workViewExplosion, [doc]: id }, explosionDialog: null });
    await refresh();
    drawComponents();
    store.set({ status: `${name} created: the view shows it` });
  });
}

export function autoExplodeApply(close: boolean): void {
  const dialog = dialogOf("autoExplode");
  if (!dialog) return;
  const distance = autoDistance(dialog.distance);
  if (typeof distance === "string") return store.set({ explosionDialog: { ...dialog, error: distance } });
  const components = selectedComponentPaths();
  const failed = (error: string) => store.set({ explosionDialog: { ...dialog, error } });
  change(failed, async (doc, explosion) => {
    await engine.autoExplode(doc, explosion, distance, { ...(components.length > 0 ? { components } : {}), ...(dialog.direction === "middle" ? {} : { direction: axisVector(dialog.direction) }) });
    if (close) store.set({ explosionDialog: null });
    return components.length > 0 ? `${components.map(componentPathLabel).join(", ")} exploded` : "Every component exploded";
  });
}

export function unexplodeComponents(components: number[][], afterwards?: () => void): void {
  const failed = (error: string) => {
    const dialog = dialogOf("unexplode");
    if (dialog) store.set({ explosionDialog: { ...dialog, error } });
    else store.set({ alert: error });
  };
  if (components.length === 0) return failed("Select the components to draw where they are");
  change(
    failed,
    async (doc, explosion) => {
      await engine.unexplode(doc, explosion, components);
      return `${components.map(componentPathLabel).join(", ")} drawn where they are`;
    },
    afterwards,
  );
}

export const unexplodeApply = (close: boolean) => unexplodeComponents(selectedComponentPaths(), close ? closeExplosionDialog : undefined);

export function deleteExplosionApply(): void {
  const dialog = dialogOf("deleteExplosion");
  const { doc } = store.get();
  if (!dialog || doc === null) return;
  const problem = explosionDeleteProblem(dialog.selected, shownExplosion());
  if (problem) return store.set({ explosionDialog: { ...dialog, error: problem } });
  const id = dialog.selected!;
  const name = explosionsOf().find((each) => each.id === id)?.name ?? "The explosion";
  void runPositioning(async () => {
    await engine.removeExplosion(doc, id);
    await refresh();
    const left = explosionsOf().filter((each) => each.id !== shownExplosion());
    store.set({ explosionDialog: left.length > 0 ? { ...dialog, selected: left[0]!.id, error: "" } : null, status: `${name} deleted` });
  });
}
