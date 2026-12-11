// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyState, ComponentPattern, ComponentPatternInput } from "../engine/types";
import { cancelCommand, engine, featureLabel, refresh } from "./controller";
import { componentLabel, drawComponents, gliding, runPositioning, topComponentIds, workPart } from "./assembly";
import type { AssemblyPickRef, ReferenceChoice } from "./assemblyModel";
import { carriedPattern, newPatternDialog, patternMembers, PATTERN_FEATURE_TYPES, patternDialogOf, patternInputOf, patternsHolding, removalLines, patternTitle, type ComponentPatternDialog, type PatternDirectionRow, type PatternStep, type ReferenceFeatureChoice } from "./componentPatternModel";
import { leaveExplodedView } from "./explosions";
import { store, type MenuItem } from "./store";

export const patternsOf = (state: AssemblyState | null = store.get().assembly): ComponentPattern[] => (state as (AssemblyState & { patterns?: ComponentPattern[] }) | null)?.patterns ?? [];

export const patternDialog = (): ComponentPatternDialog | null => (store.get().assemblyDialog?.kind === "componentPattern" ? (store.get().assemblyDialog as ComponentPatternDialog) : null);

export const patternLabel = (pattern: ComponentPattern): string => patternTitle(pattern, typeof pattern.seed === "number" ? componentLabel(pattern.seed) : "a component", patternsOf());

/** What the Repeat list of the dialog offers: the seed alone, or a pattern made before that it belongs to, carried whole. */
export function carryChoices(dialog: ComponentPatternDialog): { chosen: number | null; options: [string, string][] } {
  const all = patternsOf();
  const before = dialog.pattern === null ? all : all.filter((each) => each.id < dialog.pattern!);
  const holding = dialog.seed === null ? [] : patternsHolding(before, dialog.seed);
  return {
    chosen: carriedPattern(dialog, all),
    options: [["none", "This component only"], ...holding.map((pattern): [string, string] => [String(pattern.id), `All of ${patternLabel(pattern)}`])],
  };
}

export const setPatternCarry = (of: number | null) => updatePatternDialog({ of });

/** Patterns are made in the displayed assembly only: with a subassembly as the work part the ids of the dialog would be those of another assembly. */
function refusedInContext(): boolean {
  if (!workPart()) return false;
  store.set({ menu: null, status: "Pattern Component works on the displayed assembly: make it the work part first" });
  return true;
}

function show(dialog: ComponentPatternDialog): void {
  leaveExplodedView("Pattern Component");
  store.set({ assemblyDialog: dialog, measure: null, menu: null, selection: [] });
  drawComponents();
}

/**
 * The component to pattern comes from the argument or the selection, at the first level of the displayed
 * assembly. An instance of a pattern carries that pattern whole by default (`defaultCarry`).
 */
export async function openPatternComponent(ids?: number[]): Promise<void> {
  if (refusedInContext()) return;
  await cancelCommand();
  const chosen = ids ?? topComponentIds(store.get().selection);
  show(newPatternDialog(chosen[0] ?? null));
}

/** Edit: the dialog of a stored pattern, opened by a double-click on its node. */
export async function editComponentPattern(id: number): Promise<void> {
  const pattern = patternsOf().find((each) => each.id === id);
  if (!pattern || refusedInContext()) return;
  if (pattern.layout === "mirror") return store.set({ menu: null, status: "A mirror of components is not edited: delete it and mirror again" });
  await cancelCommand();
  const choices = pattern.reference ? await patternFeatureChoices() : [];
  // Undo or a deletion may have taken the pattern away during the awaits.
  const current = patternsOf().find((each) => each.id === id);
  if (!current) return;
  const dialog = patternDialogOf(current);
  const listed = dialog.reference && choices.find((each) => each.feature === dialog.reference!.feature && each.occurrence.join("/") === dialog.reference!.occurrence.join("/"));
  if (listed) dialog.reference = listed;
  show(dialog);
}

/** After a refresh: the dialog of a pattern that Undo or a deletion took away closes. */
export function closeStalePatternEdit(): void {
  const dialog = patternDialog();
  if (!dialog || dialog.pattern === null || patternsOf().some((each) => each.id === dialog.pattern)) return;
  store.set({ assemblyDialog: null, status: "The component pattern edited no longer exists: its dialog is closed" });
  drawComponents();
}

export function updatePatternDialog(patch: Partial<ComponentPatternDialog>, keepError = false): void {
  const dialog = patternDialog();
  if (!dialog) return;
  store.set({ assemblyDialog: { ...dialog, ...(keepError ? {} : { error: "" }), ...patch } });
  drawComponents();
}

export function updatePatternDirection(which: "direction1" | "direction2", patch: Partial<PatternDirectionRow>): void {
  const dialog = patternDialog();
  if (!dialog) return;
  // An axis chosen from the list replaces what was picked or stored.
  const chosen = patch.vector ? { ref: null, kept: null } : {};
  updatePatternDialog({ [which]: { ...dialog[which], ...chosen, ...patch } });
}

export function updatePatternAxis(patch: Partial<ComponentPatternDialog["axis"]>): void {
  const dialog = patternDialog();
  if (!dialog) return;
  // A point typed keeps a stored direction that the list does not hold; a vector of the list replaces it.
  const chosen = patch.vector ? { ref: null, kept: null, custom: null } : patch.point ? { ref: null, kept: null } : {};
  updatePatternDialog({ axis: { ...dialog.axis, ...chosen, ...patch } });
}

export const setPatternStep = (step: PatternStep) => updatePatternDialog({ step });

/** A face, an edge or a datum picked for the active step: the direction it gives, or the axis. */
export function designatePatternObject(object: AssemblyPickRef): void {
  const dialog = patternDialog();
  if (!dialog || dialog.step === "component") return;
  if (dialog.step === "axis") updatePatternDialog({ axis: { ...dialog.axis, ref: object, kept: null, custom: null } });
  else updatePatternDialog({ [dialog.step]: { ...dialog[dialog.step], ref: object, kept: null } });
}

/** A datum chosen from the list fills the active step, as a pick would. */
export function choosePatternReference(choice: ReferenceChoice): void {
  const dialog = patternDialog();
  if (!dialog) return;
  if (dialog.step === "component") return store.set({ assemblyDialog: { ...dialog, error: "A datum gives a direction or an axis: activate Specify Vector" } });
  designatePatternObject({ kind: "reference", id: 0, label: choice.label, ref: choice.ref });
}

/** The pattern features of the parts of the other components, which a Reference pattern follows. */
export async function patternFeatureChoices(): Promise<ReferenceFeatureChoice[]> {
  const { assembly } = store.get();
  const seed = patternDialog()?.seed ?? null;
  const listed: ReferenceFeatureChoice[] = [];
  for (const each of assembly?.components ?? []) {
    if (!each.loaded || each.suppressed || each.id === seed || (each as { pattern?: number }).pattern !== undefined) continue;
    const features = await engine.partDocumentState(each.doc, false).then((state) => state.features, () => []);
    for (const feature of features) {
      if (PATTERN_FEATURE_TYPES.includes(feature.type)) listed.push({ occurrence: [each.id], feature: feature.id, label: `${featureLabel(feature)} of ${componentLabel(each.id)}` });
    }
  }
  return listed;
}

export function componentPatternApply(close: boolean): void {
  const dialog = patternDialog();
  const { doc } = store.get();
  if (!dialog || doc === null) return;
  const input = patternInputOf(dialog, patternsOf());
  if (typeof input === "string") return store.set({ assemblyDialog: { ...dialog, error: input } });
  void runPositioning(async () => {
    let result: { id: number; components: number[] };
    try {
      if (dialog.pattern === null) {
        // Nulls clear the fields of other layouts in an edit; a new pattern has none to clear.
        const fresh = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null)) as unknown as ComponentPatternInput;
        result = await engine.addComponentPattern(doc, fresh);
      } else result = await engine.updateComponentPattern(doc, dialog.pattern, input as unknown as Partial<ComponentPatternInput>);
    } catch (error) {
      store.set({ assemblyDialog: { ...dialog, error: error instanceof Error ? error.message : String(error) } });
      return null;
    }
    store.set({ assemblyDialog: close ? null : { ...dialog, pattern: result.id, error: "" } });
    await gliding(async () => {
      await refresh();
      drawComponents();
    });
    const seed = componentLabel(dialog.seed!);
    const repeated = input.of === null ? 1 : patternMembers(patternsOf(), input.of).length;
    store.set({ status: `${dialog.pattern === null ? "Pattern of" : "Pattern edited:"} ${seed}, ${result.components.length + repeated} components` });
  });
}

/** Delete asks whether the instances go with the pattern or stay as ordinary components where they are. */
export function deleteComponentPattern(id: number): void {
  const pattern = patternsOf().find((each) => each.id === id);
  if (!pattern) return;
  const label = patternLabel(pattern);
  const { doc } = store.get();
  if (doc === null) return;
  const remove = (keepInstances: boolean) =>
    void runPositioning(() =>
      gliding(async () => {
        // The question was asked of this assembly: another displayed meanwhile is left alone.
        if (store.get().doc !== doc) return store.set({ status: `${label} is in an assembly no longer displayed: it was not deleted` });
        await engine.removeComponentPattern(doc, id, keepInstances);
        if (patternDialog()?.pattern === id) store.set({ assemblyDialog: null });
        await refresh();
        drawComponents();
        store.set({ status: `${label} deleted${keepInstances ? ": its instances stay as components" : " with its instances"}` });
      }),
    );
  const count = pattern.components.length;
  const mirror = pattern.layout === "mirror";
  const noun = mirror ? (count === 1 ? "copy" : "copies") : count === 1 ? "instance" : "instances";
  store.set({ menu: null });
  // The engine says what each choice takes: what repeats the pattern goes with it, and what was seeded on an instance stays when the instances are kept.
  void (async () => {
    let lines: string[];
    try {
      const [deleting, keeping] = await Promise.all([engine.componentPatternRemoval(doc, id, false), engine.componentPatternRemoval(doc, id, true)]);
      const all = patternsOf();
      lines = removalLines(id, deleting, keeping, (each) => {
        const found = all.find((one) => one.id === each);
        return found ? patternLabel(found) : `pattern ${each}`;
      });
    } catch (error) {
      return store.set({ status: `${label} cannot be deleted: ${error instanceof Error ? error.message : String(error)}` });
    }
    if (store.get().doc !== doc) return;
    store.set({
      confirm: {
        title: mirror ? "Delete Mirror" : "Delete Component Pattern",
        message: `${label} has ${count} ${noun}. Delete them with it, or keep them as ordinary components where they are?`,
        lines,
        accept: "Delete Instances",
        action: () => remove(false),
        other: { label: "Keep Instances", action: () => remove(true) },
      },
    });
  })();
}

export function patternMenu(id: number): MenuItem[] {
  const mirror = patternsOf().find((each) => each.id === id)?.layout === "mirror";
  return [
    ...(mirror ? [] : [{ label: "Edit…", primary: true, action: () => void editComponentPattern(id) }, { label: "", separator: true }]),
    { label: "Delete", ...(mirror ? { primary: true } : {}), action: () => deleteComponentPattern(id) },
  ];
}
