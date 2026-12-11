// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent } from "../engine/types";
import { closeAssemblyDialog, componentLabel, drawComponents, gliding, runPositioning, topComponentIds } from "./assembly";
import { componentAt } from "./assemblyModel";
import { componentNameProblem, deformExpressions, propertiesChanges, propertiesDialogOf, reloadedDialog, type ComponentPropertiesDialog, type ComponentWeight, type DeformExpression, type PropertiesTab } from "./componentPropertiesModel";
import { cancelCommand, engine, refresh } from "./controller";
import { store } from "./store";
import { attributesOf, textRows } from "./userAttributes";

export const propertiesDialog = (): ComponentPropertiesDialog | null => (store.get().assemblyDialog?.kind === "componentProperties" ? (store.get().assemblyDialog as ComponentPropertiesDialog) : null);

const componentNow = (id: number, path: readonly number[] = [id]): AssemblyComponent | null => componentAt(store.get().assembly?.components ?? [], path) ?? null;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Component Properties of a component of the displayed assembly, given or the first selected; one below the first level is shown read-only. */
export async function openComponentProperties(id?: number, path?: readonly number[], tab?: PropertiesTab): Promise<void> {
  const chosen = id ?? topComponentIds(store.get().selection)[0];
  if (chosen === undefined || !componentNow(chosen, path)) {
    store.set({ menu: null, status: "Component Properties: select a component at the first level of the displayed assembly" });
    return;
  }
  await cancelCommand();
  const found = componentNow(chosen, path);
  if (!found) return;
  store.set({ assemblyDialog: propertiesDialogOf(found, tab), measure: null, menu: null });
  drawComponents();
  void weigh(found.path);
  void readExpressions(found);
}

const sameComponent = (dialog: ComponentPropertiesDialog, component: AssemblyComponent): boolean =>
  dialog.component === component.id && (dialog.path ?? [dialog.component]).join("/") === component.path.join("/");

/** The Deform tab: the expressions of the part, read from the part itself. */
async function readExpressions(component: AssemblyComponent): Promise<void> {
  let expressions: DeformExpression[] | string;
  if (!component.loaded) expressions = "Its part is not loaded";
  else {
    try {
      const listed = deformExpressions(await engine.expressions(component.doc));
      expressions = listed.length > 0 ? listed : "Its part has no expressions: give it some to deform it";
    } catch (error) {
      expressions = message(error);
    }
  }
  const now = propertiesDialog();
  if (now && sameComponent(now, component)) store.set({ assemblyDialog: { ...now, expressions } });
}

/** The Weight tab: Measure Body of every body under the component. */
async function weigh(path: readonly number[]): Promise<void> {
  const { doc } = store.get();
  const found = componentNow(path[0]!, path);
  if (!found || doc === null) return;
  let weight: ComponentWeight | string;
  if (found.suppressed) weight = "A suppressed component is left out of the assembly: it has no weight there";
  else if (!found.loaded) weight = "Its part is not loaded";
  else {
    try {
      const measured = await engine.measureComponents(doc, [...path]);
      weight = { mass: measured.mass, volume: measured.volume, area: measured.area, centroid: measured.centroid, density: measured.density, bodies: measured.bodies };
    } catch (error) {
      weight = message(error);
    }
  }
  const now = propertiesDialog();
  if (now && now.component === found.id && (now.path ?? [now.component]).join("/") === path.join("/")) store.set({ assemblyDialog: { ...now, weight } });
}

/** After a refresh: the dialog follows what is stored now, and closes when its component is gone. */
export function syncComponentProperties(): void {
  const dialog = propertiesDialog();
  if (!dialog) return;
  const found = componentNow(dialog.component, dialog.path);
  if (!found) {
    store.set({ assemblyDialog: null, status: "Component Properties closed: its component is no longer in the displayed assembly" });
    return;
  }
  const next = reloadedDialog(dialog, found);
  if (next === dialog) return;
  const weighAgain = next.loaded.suppressed !== dialog.loaded.suppressed;
  store.set({ assemblyDialog: weighAgain ? { ...next, weight: null } : next });
  if (weighAgain) void weigh(found.path);
}

export function updateComponentProperties(patch: Partial<ComponentPropertiesDialog>): void {
  const dialog = propertiesDialog();
  if (dialog) store.set({ assemblyDialog: { ...dialog, ...patch, error: "" } });
}

/** OK and Apply: what changed is stored as one step of undo. */
export function componentPropertiesApply(close: boolean): void {
  const dialog = propertiesDialog();
  const { doc } = store.get();
  if (!dialog || doc === null) return;
  if (dialog.path) {
    if (close) closeAssemblyDialog();
    return;
  }
  const found = componentNow(dialog.component);
  if (!found) return store.set({ assemblyDialog: { ...dialog, error: "The component is no longer in the displayed assembly" } });
  const read = attributesOf(textRows(dialog.attributes));
  const problem = componentNameProblem(dialog.name, found, store.get().assembly?.components ?? []) ?? ("problem" in read ? read.problem : null);
  if (problem) return store.set({ assemblyDialog: { ...dialog, error: problem } });
  const changes = propertiesChanges(dialog, found);
  if (Object.keys(changes).length === 0) {
    if (close) closeAssemblyDialog();
    return;
  }
  void runPositioning(async () => {
    try {
      await engine.updateComponent(doc, found.id, changes);
    } catch (error) {
      const now = propertiesDialog();
      if (now) store.set({ assemblyDialog: { ...now, error: message(error) } });
      return null;
    }
    if (close && propertiesDialog()) closeAssemblyDialog();
    // The refresh reloads the dialog through `syncComponentProperties`, keeping what was typed meanwhile.
    await gliding(async () => {
      await refresh();
      drawComponents();
    });
    store.set({ status: `Properties of ${componentLabel(found.id)} changed` });
  });
}
