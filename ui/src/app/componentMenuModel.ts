// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AssemblyComponent } from "../engine/types";
import { partsOfComponent, type Representation } from "./navigatorColumns";
import { actedOn } from "./menuTargets";
import type { MenuItem } from "./store";

type Path = readonly number[];

export interface ComponentMenuActions {
  makeWorkPart(path: Path): void;
  makeDisplayed(path: Path): void;
  /** Goes back `depth` + 1 levels of Display Parent. */
  displayParent(depth: number): void;
  makeUnique(id: number): void;
  replace(id: number): void;
  editReusable(path: readonly number[]): void;
  constraints(): void;
  move(id: number): void;
  pattern(id: number): void;
  editPattern(pattern: number): void;
  editExplosion(id: number): void;
  unexplode(id: number): void;
  setSuppressed(id: number, suppressed: boolean): void;
  /** Suppress or Unsuppress several first-level components as one step. */
  setSuppressedMany(ids: number[], suppressed: boolean): void;
  /** Hide or Show at the first level, which Ctrl+B also does. */
  setVisible(id: number, visible: boolean): void;
  /** Hide, Show and Show Only at any depth, as one step. */
  showOccurrences(changes: { path: number[]; visible: boolean }[], status: string): void;
  rename(id: number): void;
  cut(id: number): void;
  copy(id: number): void;
  /** Into the work part, wherever the menu was opened. */
  paste(): void;
  remove(id: number): void;
  removeMany(ids: number[]): void;
  selectAssembly(path: Path): void;
  freedoms(id: number, shown: boolean): void;
  properties(path: Path): void;
  /** Edit Object Display on the component, its display override in the displayed assembly. */
  objectDisplay(path: Path): void;
  /** Component Properties on its Deform tab. */
  deform(path: Path): void;
  /** Show Exact or Show Lightweight of the parts of the documents given. */
  setLoadState(docs: number[], state: "exact" | "lightweight", status: string): void;
}

export interface ComponentMenuContext {
  tree: readonly AssemblyComponent[];
  /** The assemblies Display Parent goes back to, the nearest first. */
  parents: readonly string[];
  freedomsShown: readonly number[];
  exploded: boolean;
  /** Open in Window. */
  windowItems: MenuItem[];
  /** Open > and Close >. */
  loadItems: MenuItem[];
  /** Replace Display Set and what else the reference sets and arrangements give a first-level component. */
  setItems: MenuItem[];
  /** What Paste would put in the work part, null when nothing was copied. */
  clipboard: string | null;
  actions: ComponentMenuActions;
  /** The components selected in the navigator: Hide, Suppress and Delete act on all of them when the menu's component is among several. */
  selected?: readonly AssemblyComponent[];
  /** The load state of a component, as the Load State column shows it. */
  representationOf(component: AssemblyComponent): Representation | null;
  /** When the component has identical siblings: whether its row stands for them all, and Pack or Unpack. */
  pack?: { packed: boolean; members: readonly AssemblyComponent[]; toggle(): void };
  /** The component shows a member of the reuse library. */
  reusable?: boolean;
}

const SEPARATOR: MenuItem = { label: "", separator: true };

export const componentName = (found: AssemblyComponent): string => found.name || found.partName || `Component ${found.id}`;

/**
 * Show Only: the component and every assembly above it shown, everything beside that chain hidden, at each
 * level; what lies under the component keeps its state. Only what changes is listed.
 */
export function showOnlyChanges(tree: readonly AssemblyComponent[], path: Path): { path: number[]; visible: boolean }[] {
  const changes: { path: number[]; visible: boolean }[] = [];
  let level = tree;
  for (let depth = 0; depth < path.length; depth++) {
    const kept = level.find((each) => each.id === path[depth]);
    if (!kept) return [];
    for (const each of level) {
      if (each === kept && !each.visible) changes.push({ path: [...each.path], visible: true });
      if (each !== kept && each.visible && !each.suppressed) changes.push({ path: [...each.path], visible: false });
    }
    level = kept.children;
  }
  return changes;
}

/** What the check box and Hide or Show of a packed row act on: the members that are not suppressed, shown when all of those are. */
export function memberVisibility(members: readonly AssemblyComponent[]): { shown: boolean; targets: AssemblyComponent[] } {
  const targets = members.filter((each) => !each.suppressed);
  return { shown: targets.length > 0 && targets.every((each) => each.visible), targets };
}

/** Show Only of a packed row: every component it stands for shown, what lies beside them hidden. */
export function showOnlyMembers(tree: readonly AssemblyComponent[], members: readonly AssemblyComponent[]): { path: number[]; visible: boolean }[] {
  const kept = new Set(members.map((each) => each.path.join("/")));
  return [
    ...showOnlyChanges(tree, members[0]!.path).filter((change) => !kept.has(change.path.join("/"))),
    ...members.filter((each, index) => index > 0 && !each.visible && !each.suppressed).map((each) => ({ path: [...each.path], visible: true })),
  ];
}

/** Every hidden component at any depth, as the changes that show them. */
export function showAllChanges(tree: readonly AssemblyComponent[]): { path: number[]; visible: boolean }[] {
  return tree.flatMap((each) => [...(each.visible ? [] : [{ path: [...each.path], visible: true }]), ...showAllChanges(each.children)]);
}

/**
 * The context menu of a component of any depth, in the order of the reference. A component below the first
 * level is hidden, shown, displayed, opened, closed and inspected from the displayed assembly; what edits its
 * parent assembly (moving, constraining, replacing, suppressing, renaming or deleting it) is made with that
 * parent displayed; its entry is disabled.
 */
export function componentMenuItems(found: AssemblyComponent, context: ComponentMenuContext): MenuItem[] {
  const { actions, tree } = context;
  const path = found.path;
  const nested = path.length > 1;
  const group = actedOn(found, context.selected ?? [], (a, b) => a.path.join("/") === b.path.join("/"));
  const packed = context.pack?.packed === true && context.pack.members.length > 1 ? context.pack.members : null;
  const packedKeys = new Set((packed ?? []).map((each) => each.path.join("/")));
  const several = group.length > 1 && !(packed !== null && group.every((each) => packedKeys.has(each.path.join("/"))));
  const inParent = nested || group.some((each) => each.path.length > 1);
  const onePacked = packed !== null;
  const one = (item: MenuItem): MenuItem => (onePacked ? { label: item.label, disabled: true } : item);
  const edit = (item: MenuItem): MenuItem => (inParent ? { label: item.label, disabled: true } : one(item));
  const id = found.id;
  const name = componentName(found);
  const pattern = (found as { pattern?: number }).pattern;
  const freedomsOn = !nested && context.freedomsShown.includes(id);
  const { shown, targets } = packed ? memberVisibility(packed) : { shown: found.visible, targets: [] };
  const hideOrShow: MenuItem = several
    ? { label: found.visible ? "Hide" : "Show", shortcut: found.visible ? "Ctrl+B" : undefined, action: () => actions.showOccurrences(group.filter((each) => each.visible === found.visible).map((each) => ({ path: [...each.path], visible: !found.visible })), `${group.length} ${group.every((each) => componentName(each) === name) ? name : "components"} ${found.visible ? "hidden" : "shown"}`) }
    : packed
    ? { label: shown ? "Hide" : "Show", shortcut: shown ? "Ctrl+B" : undefined, action: () => actions.showOccurrences(targets.filter((each) => each.visible !== !shown).map((each) => ({ path: [...each.path], visible: !shown })), `${targets.length} ${name} ${shown ? "hidden" : "shown"}`) }
    : nested
      ? { label: found.visible ? "Hide" : "Show", shortcut: found.visible ? "Ctrl+B" : undefined, action: () => actions.showOccurrences([{ path: [...path], visible: !found.visible }], `${name} ${found.visible ? "hidden" : "shown"}`) }
      : { label: found.visible ? "Hide" : "Show", shortcut: found.visible ? "Ctrl+B" : undefined, action: () => actions.setVisible(id, !found.visible) };
  const showOnly = () => (packed ? showOnlyMembers(tree, packed) : showOnlyChanges(tree, path));
  return [
    { label: "Make Work Part", primary: true, disabled: !found.loaded || found.suppressed, action: () => actions.makeWorkPart(path) },
    { label: "Make Displayed Part", disabled: !found.loaded, action: () => actions.makeDisplayed(path) },
    ...context.windowItems,
    context.parents.length === 0
      ? { label: "Display Parent", disabled: true }
      : { label: "Display Parent", children: context.parents.map((label, depth) => ({ label, action: () => actions.displayParent(depth) })) },
    ...context.loadItems,
    ...(nested
      ? [
          edit({ label: "Replace Display Set" }),
          edit({ label: "Individually Positioned" }),
          ...(found.children.length > 0 ? [edit({ label: "Used Arrangement" })] : []),
          SEPARATOR,
        ]
      : context.setItems.map((item) => (item.separator ? item : one(item)))),
    edit({ label: "Make Unique…", disabled: !found.loaded, action: () => actions.makeUnique(id) }),
    edit({ label: "Replace Component…", action: () => actions.replace(id) }),
    ...(context.reusable ? [one({ label: "Edit Reusable Component…", action: () => actions.editReusable(path) })] : []),
    ...(found.criteria ? [edit({ label: "Edit Criteria…", action: () => actions.replace(id) })] : []),
    edit({ label: "Deform Component…", disabled: !found.loaded, action: () => actions.deform(path) }),
    edit({ label: "Assembly Constraints…", action: actions.constraints }),
    edit({ label: "Move…", action: () => actions.move(id) }),
    edit(pattern === undefined ? { label: "Pattern Component…", action: () => actions.pattern(id) } : { label: "Edit Component Pattern…", action: () => actions.editPattern(pattern) }),
    ...(context.exploded ? [edit({ label: "Edit Explosion…", action: () => actions.editExplosion(id) }), edit({ label: "Unexplode", action: () => actions.unexplode(id) })] : []),
    edit({ label: found.suppressed ? "Unsuppress" : "Suppress", action: () => (several ? actions.setSuppressedMany(group.filter((each) => each.suppressed === found.suppressed).map((each) => each.id), !found.suppressed) : actions.setSuppressed(id, !found.suppressed)) }),
    hideOrShow,
    { label: "Show Only", disabled: found.suppressed, action: () => actions.showOccurrences(showOnly(), `Only ${name} shown`) },
    ...loadStateItems(found, context, name),
    SEPARATOR,
    edit({ label: "Cut", shortcut: "Ctrl+X", action: () => actions.cut(id) }),
    nested
      ? { label: "Copy", disabled: true }
      : { label: "Copy", shortcut: "Ctrl+C", action: () => actions.copy(id) },
    context.clipboard === null
      ? { label: "Paste", disabled: true }
      : { label: "Paste", shortcut: "Ctrl+V", action: actions.paste },
    edit({ label: "Delete", action: () => (several ? actions.removeMany(group.map((each) => each.id)) : actions.remove(id)) }),
    ...(context.pack ? [{ label: context.pack.packed ? "Unpack" : "Pack", action: context.pack.toggle }] : []),
    edit({ label: "Rename", action: () => actions.rename(id) }),
    nested ? { label: "Select Assembly", action: () => actions.selectAssembly(path.slice(0, -1)) } : { label: "Select Assembly", disabled: true },
    nested
      ? { label: "Show Degrees of Freedom", disabled: true }
      : one({ label: freedomsOn ? "Hide Degrees of Freedom" : "Show Degrees of Freedom", disabled: found.suppressed, action: () => actions.freedoms(id, freedomsOn) }),
    SEPARATOR,
    { label: "Edit Display", shortcut: "Ctrl+J", action: () => actions.objectDisplay(path) },
    { label: "Properties", action: () => actions.properties(path) },
  ];
}

/**
 * Show Exact while a part the component shows is lightweight, Show Lightweight while one is exact: both for a
 * mixed subassembly. Both act on the part, so on every component that shows it.
 */
function loadStateItems(found: AssemblyComponent, context: ComponentMenuContext, name: string): MenuItem[] {
  const state = context.representationOf(found);
  const docs = partsOfComponent(found);
  if (state === null || docs.length === 0) return [{ label: "Show Lightweight", disabled: true }];
  const exact: MenuItem = { label: "Show Exact", action: () => context.actions.setLoadState(docs, "exact", `${name} shown exact`) };
  const lightweight: MenuItem = { label: "Show Lightweight", action: () => context.actions.setLoadState(docs, "lightweight", `${name} shown lightweight`) };
  return state === "lightweight" ? [exact] : state === "exact" ? [lightweight] : [exact, lightweight];
}
