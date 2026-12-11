// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { desktop } from "../desktop";
import { EngineError } from "../engine/client";
import type { FamilyAvailable, FamilyCriteria, FamilyMade, FamilyTable } from "../engine/types";
import { closeAssemblyDialog, updateAddComponent, updateReplaceComponent } from "./assembly";
import { engine, refresh } from "./controller";
import { writeMemberFiles } from "./partFiles";
import { rootIdentity } from "./partFilesModel";
import { reportLines, type FamilyChooser } from "./partFamiliesModel";
import { store } from "./store";

function errorText(error: unknown): string {
  if (error instanceof EngineError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** The columns a family may change: the constant expressions and the features of the displayed part. */
export function familyColumns(doc: number): Promise<FamilyAvailable> {
  return engine.familyColumns(doc);
}

/** Save Family: the table kept in the template, one step of undo. The problem, empty when saved. */
export async function saveFamily(doc: number, family: FamilyTable | null): Promise<string> {
  try {
    await engine.setFamily(doc, family);
    await refresh();
    return "";
  } catch (error) {
    return errorText(error);
  }
}

/** Verify Part, per row: valid, or the feature that fails. */
export async function verifyFamily(doc: number, rows: readonly string[]): Promise<{ lines: string[]; problem: string }> {
  try {
    const verified = await engine.verifyFamily(doc, rows);
    return { lines: verified.map((row) => (row.valid ? `${row.name}: valid` : `${row.name}: fails, ${row.message}`)), problem: "" };
  } catch (error) {
    return { lines: [], problem: errorText(error) };
  }
}

function report(made: FamilyMade, verb: string): string[] {
  return made.members.map((member) => (member.valid ? `${member.name}: ${verb} ${member.file}` : `${member.name}: not made, ${member.message}`));
}

/** Create Parts: a read-only file per row chosen, written to the family save folder on the desktop. */
export async function createParts(doc: number, rows: readonly string[]): Promise<{ lines: string[]; problem: string }> {
  try {
    const made = await engine.createFamilyParts(doc, rows);
    const problem = await writeMemberFiles(made.files);
    // In the browser no folder is written: the members stay open and travel with the assemblies that show them.
    return { lines: report(made, desktop ? "written to" : "made, its file to be"), problem };
  } catch (error) {
    return { lines: [], problem: errorText(error) };
  }
}

/** Update Parts: the open members whose template or row changed made again, their files written again. */
export async function updateParts(doc: number): Promise<{ lines: string[]; problem: string }> {
  try {
    const made = await engine.updateFamilyParts(doc);
    const problem = await writeMemberFiles(made.files);
    await refresh();
    const lines = [...report(made, desktop ? "made again, written to" : "made again, its file to be"), ...made.current.map((name) => `${name}: up to date`), ...made.orphans.map((name) => `${name}: its row is gone from the table`)];
    return { lines: lines.length > 0 ? lines : ["No member of this family is open"], problem };
  } catch (error) {
    return { lines: [], problem: errorText(error) };
  }
}

/** The assembly displayed, whose expressions the criteria read; null on a part without components. */
function displayedAssembly(): number | null {
  const { doc, assembly } = store.get();
  return doc !== null && (assembly?.components.length ?? 0) > 0 ? doc : null;
}

/** Opens Choose Family Member when `doc` is a template with members; false when it is none. */
export async function offerFamilyMember(doc: number, target: FamilyChooser["target"], component: FamilyChooser["component"] = null, criteria: FamilyCriteria = {}): Promise<boolean> {
  const state = await engine.partDocumentState(doc).catch(() => null);
  if (!state?.family || !state.family.rows.some((row) => row.name !== "")) return false;
  const { columns, rows } = await engine.familyMembers(doc);
  const kept = Object.fromEntries(Object.entries(criteria).filter(([column]) => columns.includes(column)));
  store.set({ familyChooser: { template: doc, templateName: state.part.name, columns, rows, target, assembly: store.get().doc, component, criteria: kept, match: null, name: "", error: "" } });
  if (Object.keys(kept).length > 0) void matchCriteria();
  return true;
}

/** Replace Component of a member: the chooser opens on its template when the template is open, with the criteria the component keeps. */
export async function offerSiblings(memberDoc: number, component?: number, criteria: FamilyCriteria = {}): Promise<void> {
  const state = await engine.partDocumentState(memberDoc).catch(() => null);
  const template = state?.member?.template;
  if (!template) return;
  const { documents } = await engine.saveSession(false, false);
  const held = documents.find((each) => rootIdentity(each.content) === template);
  if (!held) {
    store.set({ status: `The template ${state.member?.templateName ?? ""} of this member is not open: open it to choose another member, or choose a part` });
    return;
  }
  await offerFamilyMember(held.doc, "replace", component !== undefined ? { id: component, doc: memberDoc } : null, criteria);
}

/** The members the criteria leave, as the engine reads them; the answer is dropped when the criteria changed meanwhile. */
async function matchCriteria(): Promise<void> {
  const chooser = store.get().familyChooser;
  if (!chooser) return;
  const asked = chooser.criteria;
  try {
    const match = await engine.matchFamily(chooser.template, asked, chooser.assembly);
    const now = store.get().familyChooser;
    if (now && now.criteria === asked) store.set({ familyChooser: { ...now, match } });
  } catch (error) {
    const now = store.get().familyChooser;
    if (now && now.criteria === asked) store.set({ familyChooser: { ...now, match: null, error: errorText(error) } });
  }
}

export function updateChooser(patch: Partial<FamilyChooser>): void {
  const chooser = store.get().familyChooser;
  if (!chooser) return;
  store.set({ familyChooser: { ...chooser, ...patch, ...(patch.criteria ? { match: null } : {}), error: "" } });
  if (patch.criteria) void matchCriteria();
}

export const closeChooser = (): void => store.set({ familyChooser: null });

/**
 * OK of Choose Family Member: the member of that name, made from its row when it is not open and current
 * ("a member that does not exist yet is created"), becomes the part of Add Component or Replace Component,
 * with the criteria, which the component keeps. Chosen again for its own component, only the criteria change.
 */
export async function chooseMember(name: string): Promise<void> {
  const chooser = store.get().familyChooser;
  if (!chooser) return;
  const row = chooser.rows.find((each) => each.name.toLowerCase() === name.trim().toLowerCase());
  if (!row) {
    updateChooser({ error: `The family of ${chooser.templateName} has no member named ${name.trim()}` });
    return;
  }
  const criteria = Object.fromEntries(Object.entries(chooser.criteria).filter(([, text]) => text.trim() !== ""));
  const kept = Object.keys(criteria).length > 0 ? { criteria } : {};
  try {
    const assembly = chooser.assembly;
    const own = chooser.target === "replace" && chooser.component !== null && row.doc === chooser.component.doc && assembly !== null;
    if (own && !row.current) {
      const made = await engine.createFamilyParts(chooser.template, [row.name]);
      const member = made.members[0];
      if (!member || !member.valid) {
        updateChooser({ error: member ? `${member.name} cannot be made: ${member.message}` : "Nothing was made" });
        return;
      }
      const problem = await writeMemberFiles(made.files);
      if (problem !== "") store.set({ alert: `The member was made but its file was not written. ${problem}` });
    }
    if (own && chooser.component && assembly !== null) {
      await engine.updateComponent(assembly, chooser.component.id, { criteria: Object.keys(criteria).length > 0 ? criteria : null });
      closeChooser();
      closeAssemblyDialog();
      await refresh();
      store.set({ status: `${row.name} is kept, with ${Object.keys(criteria).length > 0 ? "its criteria changed" : "no criteria"}` });
      return;
    }
    let doc = row.current ? row.doc : null;
    if (doc === null) {
      const made = await engine.createFamilyParts(chooser.template, [row.name]);
      const member = made.members[0];
      if (!member || !member.valid) {
        updateChooser({ error: member ? `${member.name} cannot be made: ${member.message}` : "Nothing was made" });
        return;
      }
      const problem = await writeMemberFiles(made.files);
      if (problem !== "") store.set({ alert: `The member was made but its file was not written. ${problem}` });
      doc = member.doc;
    }
    closeChooser();
    if (chooser.target === "add") updateAddComponent({ parts: [{ kind: "loaded", doc, name: row.name, named: true, ...kept }] });
    else updateReplaceComponent({ part: { doc, name: row.name, ...kept } });
    store.set({ status: `${row.name}, a member of ${chooser.templateName}, chosen` });
  } catch (error) {
    updateChooser({ error: errorText(error) });
  }
}

/** Family Report of the displayed assembly; with members to update, it offers Part Family Update. */
export async function familyReport(offerOnly = false): Promise<void> {
  const doc = displayedAssembly();
  if (doc === null) {
    if (!offerOnly) store.set({ alert: "Family Report reads an assembly: display one with components" });
    return;
  }
  let components: Awaited<ReturnType<typeof engine.familyReport>>;
  try {
    components = await engine.familyReport(doc);
  } catch (error) {
    if (!offerOnly) store.set({ alert: errorText(error) });
    return;
  }
  const due = components.filter((each) => each.update);
  if (offerOnly && due.length === 0) return;
  if (components.length === 0) return void store.set({ alert: "No component of this assembly shows a member of a family" });
  store.set({
    confirm: {
      title: "Family Report",
      message: due.length > 0 ? `${due.length} component${due.length === 1 ? "" : "s"} to update: Part Family Update makes stale members again and replaces those whose criteria choose another member.` : "Every member shown is up to date and meets its criteria.",
      lines: reportLines(components),
      accept: due.length > 0 ? "Part Family Update" : "Close",
      action: () => (due.length > 0 ? void partFamilyUpdate() : undefined),
    },
  });
}

/** Part Family Update: the components of the displayed assembly brought up to date with their templates and criteria, constraints kept. */
export async function partFamilyUpdate(): Promise<void> {
  const doc = displayedAssembly();
  if (doc === null) return void store.set({ alert: "Part Family Update works on an assembly: display one with components" });
  try {
    const updated = await engine.updateAssemblyFamilies(doc);
    const problem = await writeMemberFiles(updated.files);
    await refresh();
    const done = [...updated.regenerated.map((name) => `${name} made again`), ...updated.replaced.map((each) => `${each.name}: ${each.from} replaced by ${each.to}`)];
    store.set({ status: done.length > 0 ? `Part Family Update: ${done.join("; ")}` : "Part Family Update: nothing to update" });
    const problems = [...updated.problems, ...(problem ? [problem] : [])];
    if (problems.length > 0) store.set({ alert: `Part Family Update left: ${problems.join("; ")}` });
  } catch (error) {
    store.set({ alert: errorText(error) });
  }
}

/** Save As of a member: an independent part of that name, displayed in its place; the member stays as it is. */
export async function saveMemberAs(doc: number, name: string): Promise<number | null> {
  try {
    return (await engine.independentPart(doc, name)).doc;
  } catch (error) {
    store.set({ alert: errorText(error) });
    return null;
  }
}
