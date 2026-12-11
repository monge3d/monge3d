// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { EngineError } from "../engine/client";
import type { LibraryStandard } from "../engine/types";
import type { Pick as ViewPick } from "../viewport/picking";
import { patternsOf } from "./componentPatterns";
import { assemblyRefOf, componentPathLabel, drawComponents, openAddComponent, updateAddComponent } from "./assembly";
import { componentAt } from "./assemblyModel";
import { samePath } from "./quickPickModel";
import { engine, refresh } from "./controller";
import { writeMemberFiles } from "./partFiles";
import { editedComponent, keptLength, keptSize, libraryEntryNamed, reusableMember, settledReusable, type FastenerDialog, type ReusableDialog } from "./reuseLibraryModel";
import { store } from "./store";

const NOT_A_HOLE = "Select the wall of a hole";

function errorText(error: unknown): string {
  return error instanceof EngineError || error instanceof Error ? error.message : String(error);
}

let catalog: Promise<LibraryStandard[]> | null = null;
let readCatalog: LibraryStandard[] | null = null;

/** The standards of the library, read once: the engine ships them fixed. */
export function libraryCatalog(): Promise<LibraryStandard[]> {
  catalog ??= engine.libraryCatalog().then(
    (standards) => (readCatalog = standards),
    (error: unknown) => {
      catalog = null;
      throw error;
    },
  );
  return catalog;
}

/**
 * Whether a part name designates a library member, as far as the catalog is read: a menu is built at once,
 * so the first call only starts reading it.
 */
export function isLibraryPart(name: string): boolean {
  if (readCatalog === null) {
    libraryCatalog().catch(() => undefined);
    return false;
  }
  return libraryEntryNamed(readCatalog, name) !== null;
}

/** The member opened, made when it has to be, then chosen in Add Component, which opens for it. */
export async function addLibraryMember(standard: string, name: string): Promise<void> {
  try {
    const member = await engine.libraryMember(standard, name);
    const problem = await writeMemberFiles(member.files, true);
    if (problem !== "") store.set({ alert: `The member was made but its file was not written. ${problem}` });
    if (store.get().assemblyDialog?.kind !== "addComponent") await openAddComponent();
    updateAddComponent({ parts: [{ kind: "loaded", doc: member.doc, name: member.name, named: true }] });
    store.set({ status: `${member.name} chosen` });
  } catch (error) {
    store.set({ status: errorText(error) });
  }
}

/** Insert Fastener on the hole wall selected in the displayed assembly. */
export async function openInsertFastener(screw?: string): Promise<void> {
  const { doc, assembly, selection } = store.get();
  const face = selection.findLast((target): target is ViewPick => target.kind === "face");
  const ref = face ? assemblyRefOf(face) : null;
  if (doc === null || !assembly || !ref) return void store.set({ status: NOT_A_HOLE });
  try {
    const fit = await engine.fitFastener(doc, ref, screw ? { screw } : {});
    store.set({ fastenerDialog: { doc, face: ref, fit, screw: screw ?? fit.screws[0] ?? "ISO 4762", size: fit.size, length: fit.length, washer: true, nut: true, reverse: false, error: "" } });
  } catch (error) {
    const text = errorText(error);
    store.set({ status: text.charAt(0).toUpperCase() + text.slice(1) });
  }
}

/** A change of Screw, Size, Washer or Nut reads the lengths again; Length and Reverse Direction are kept as chosen. */
export async function updateFastener(patch: Partial<Pick<FastenerDialog, "screw" | "size" | "length" | "washer" | "nut" | "reverse">>): Promise<void> {
  const dialog = store.get().fastenerDialog;
  if (!dialog) return;
  const next = { ...dialog, ...patch, error: "" };
  store.set({ fastenerDialog: next });
  if (patch.screw === undefined && patch.size === undefined && patch.washer === undefined && patch.nut === undefined && patch.reverse === undefined) return;
  try {
    const fit = await engine.fitFastener(next.doc, next.face, { screw: next.screw, size: next.size, washer: next.washer, nut: next.nut, reverse: next.reverse });
    const now = store.get().fastenerDialog;
    if (now !== next) return;
    store.set({ fastenerDialog: { ...now, fit, size: keptSize(fit.sizes, now.size, fit.size), length: keptLength(fit.lengths, now.length, fit.length) } });
  } catch (error) {
    const now = store.get().fastenerDialog;
    if (now === next) store.set({ fastenerDialog: { ...now, error: errorText(error) } });
  }
}

export const closeFastener = (): void => store.set({ fastenerDialog: null });

export async function insertFastener(): Promise<void> {
  const dialog = store.get().fastenerDialog;
  if (!dialog) return;
  try {
    const inserted = await engine.insertFastener(dialog.doc, dialog.face, { screw: dialog.screw, size: dialog.size, length: dialog.length, washer: dialog.washer, nut: dialog.nut, reverse: dialog.reverse });
    const problem = await writeMemberFiles(inserted.files, true);
    closeFastener();
    await refresh();
    store.set({ status: `${inserted.members[0] ?? dialog.screw} inserted` });
    if (problem !== "") store.set({ alert: `The fastener was inserted but a file was not written. ${problem}` });
  } catch (error) {
    const now = store.get().fastenerDialog;
    if (now) store.set({ fastenerDialog: { ...now, error: errorText(error) } });
  }
}

/**
 * Whether Edit Reusable Component is offered on the component at `path`: at the first level, when what it repeats
 * shows a member; below, when it shows one, its pattern read from its own assembly when opened.
 */
export function reusableTarget(path: readonly number[]): boolean {
  const state = store.get().assembly;
  const found = state ? componentAt(state.components, path) : null;
  if (!state || !found || !isLibraryPart(found.partName)) return false;
  return path.length > 1 || editedComponent(new Map(state.components.map((each) => [each.id, each.part])), patternsOf(state), path[0]!) !== null;
}

/** The path of the component that changes for the one clicked, through the pattern or mirror that repeats it. */
async function editedPath(path: readonly number[]): Promise<number[] | null> {
  const { assembly } = store.get();
  if (!assembly) return null;
  const parent = path.slice(0, -1);
  const owner = parent.length === 0 ? assembly : await engine.assemblyState(assembly.occurrences.find((each) => samePath(each.path, parent))?.doc ?? 0);
  const edited = editedComponent(new Map(owner.components.map((each) => [each.id, each.part])), patternsOf(owner), path.at(-1)!);
  return edited === null ? null : [...parent, edited];
}

/** Edit Reusable Component: the parameters of the member the component shows, the standards of its category offered. */
export async function openEditReusable(clicked: readonly number[]): Promise<void> {
  const { doc } = store.get();
  if (doc === null || !reusableTarget(clicked)) return;
  try {
    const path = await editedPath(clicked);
    const found = path ? componentAt(store.get().assembly?.components ?? [], path) : null;
    if (!path || !found) return void store.set({ status: `${componentPathLabel(clicked)}: its seed is in another assembly`, menu: null });
    const standards = await libraryCatalog();
    const entry = libraryEntryNamed(standards, found.partName);
    if (!entry) return void store.set({ status: `${found.partName} is no member of the library`, menu: null });
    const category = standards.find((each) => each.standard === entry.standard)?.category;
    store.set({
      reusableDialog: { doc, path, current: entry.member.name, standards: standards.filter((each) => each.category === category), standard: entry.standard, size: entry.member.size, length: entry.member.length, all: false, error: "" },
      menu: null,
      selection: [{ kind: "component", id: path.at(-1)!, path }],
    });
    drawComponents();
  } catch (error) {
    store.set({ status: errorText(error), menu: null });
  }
}

export function updateEditReusable(patch: Partial<Pick<ReusableDialog, "standard" | "size" | "length" | "all">>): void {
  const dialog = store.get().reusableDialog;
  if (dialog) store.set({ reusableDialog: settledReusable({ ...dialog, ...patch, error: "" }) });
}

export const closeEditReusable = (): void => store.set({ reusableDialog: null });

/**
 * OK: the component, what repeats it, and with `all` every other of its member in the displayed tree, show the
 * member named, in place, in the assembly that holds each, its constraints held again on the faces of the same name.
 */
export async function applyEditReusable(): Promise<void> {
  const dialog = store.get().reusableDialog;
  const member = dialog ? reusableMember(dialog) : null;
  if (!dialog || !member) return;
  if (member.name === dialog.current) return closeEditReusable();
  try {
    const made = await engine.libraryMember(dialog.standard, member.name);
    const problem = await writeMemberFiles(made.files, true);
    const result = await engine.replaceOccurrence(dialog.doc, dialog.path, made.doc, { maintainRelationships: true, all: dialog.all });
    closeEditReusable();
    await refresh();
    drawComponents();
    const lost = result.lost.length > 0 ? `, ${result.lost.length} constraint${result.lost.length === 1 ? "" : "s"} lost` : "";
    const count = result.replaced.length > 1 ? `${result.replaced.length} components: ` : "";
    store.set({ status: `${count}${dialog.current} replaced by ${member.name}${lost}` });
    if (problem !== "") store.set({ alert: `The member was made but its file was not written. ${problem}` });
  } catch (error) {
    const now = store.get().reusableDialog;
    if (now) store.set({ reusableDialog: { ...now, error: errorText(error) } });
  }
}
