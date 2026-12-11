// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** A part open in the session: the documents behind the windows. */
export interface OpenPart {
  doc: number;
  name: string;
  dirty: boolean;
  /** Keeps the Assemblies mode when the part is displayed: it holds components, was made by New Assembly, or was opened from an assembly. */
  assembly: boolean;
  /** The document holds components: what the tab icon shows, whatever mode the part was opened in. */
  components: boolean;
}

/** The icon of a part's tab: the content of the document, not the mode it was opened in. */
export const partIcon = (part: OpenPart | undefined, drawing = false): "drawing" | "assembly" | "part" => (drawing ? "drawing" : part?.components ? "assembly" : "part");

/** A tabbed window, document window: one part seen with its own camera and view layout; New Window gives a part a second one. */
export interface PartWindow {
  id: number;
  doc: number;
}

/** Tabbed group: windows behind one tab strip, `active` the one shown. */
export interface TabGroup {
  id: number;
  tabs: number[];
  active: number;
}

/** How the graphics area is shared between the groups: a group, or groups side by side (`row`) or one above the other (`column`), `sizes` their shares. */
export type Pane = { group: TabGroup } | { split: "row" | "column"; children: Pane[]; sizes: number[] };

/** The Window Layout presets; the arrangements of 3 Tabbed Groups are not described by the help. */
export type WindowPreset = "1" | "2-side" | "2-stacked" | "3-left" | "3-right" | "3-top" | "3-bottom" | "4" | "6";

/** Where a floating frame lies on the screens, in screen pixels. */
export interface FloatBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A floating frame, an operating system window of its own holding tabbed groups like the main frame. */
export interface FloatFrame {
  id: number;
  root: Pane;
  bounds?: FloatBounds;
}

export interface WindowLayout {
  windows: PartWindow[];
  /** The groups of the main frame; null when every window floats or none is open. */
  root: Pane | null;
  /** The floating frames, absent while there is none. */
  floats?: FloatFrame[];
  /** The window the commands act in: its part is the displayed part. */
  active: number | null;
  /** Maximize of the tab menu: the active window alone, without tab strips. */
  maximized: boolean;
  /** The preset last applied, while no tab has been moved since. */
  preset: WindowPreset | null;
}

export type DockSide = "left" | "right" | "top" | "bottom";

/** The smallest share a separator leaves to a pane. */
export const MIN_SHARE = 0.12;
/** The first id of a window that is not the first of its part: the first window of a part takes the document's number, so that ids stay unique. */
const EXTRA_WINDOW = 1_000_000;
export const NO_WINDOWS: WindowLayout = { windows: [], root: null, active: null, maximized: false, preset: "1" };

export const PRESETS: { preset: WindowPreset; label: string }[] = [
  { preset: "1", label: "1 Tabbed Group" },
  { preset: "2-side", label: "2 Tabbed Groups, Side by Side" },
  { preset: "2-stacked", label: "2 Tabbed Groups, Stacked" },
  { preset: "3-left", label: "3 Tabbed Groups, One Left" },
  { preset: "3-right", label: "3 Tabbed Groups, One Right" },
  { preset: "3-top", label: "3 Tabbed Groups, One Above" },
  { preset: "3-bottom", label: "3 Tabbed Groups, One Below" },
  { preset: "4", label: "4 Tabbed Groups" },
  { preset: "6", label: "6 Tabbed Groups" },
];

export function withPart(parts: readonly OpenPart[], part: OpenPart): OpenPart[] {
  return parts.some((each) => each.doc === part.doc) ? parts.map((each) => (each.doc === part.doc ? part : each)) : [...parts, part];
}

/** The open parts with the mark cleared for those a file now holds, as an assembly state says after saving the assembly. */
export function withPartsSaved(parts: readonly OpenPart[], saved: ReadonlySet<number>): OpenPart[] {
  return parts.some((each) => each.dirty && saved.has(each.doc)) ? parts.map((each) => (each.dirty && saved.has(each.doc) ? { ...each, dirty: false } : each)) : (parts as OpenPart[]);
}

/** The label of a tab: the name, and an asterisk when the part has changes no file holds. */
export const tabLabel = (part: OpenPart): string => `${part.name}${part.dirty ? "*" : ""}`;

// --- the tree of groups -----------------------------------------------------------------------

export function groupsOf(pane: Pane | null): TabGroup[] {
  if (!pane) return [];
  return "group" in pane ? [pane.group] : pane.children.flatMap(groupsOf);
}

/**
 * Every group passed through `change`; a group it removes or leaves empty disappears with its
 * share, a split left with one pane gives way to it, and a split inside a split of the same
 * direction joins its parent, so that the tree stays the smallest that draws the arrangement.
 */
export function mapGroups(pane: Pane | null, change: (group: TabGroup) => TabGroup | null): Pane | null {
  if (!pane) return null;
  if ("group" in pane) {
    const group = change(pane.group);
    return group && group.tabs.length > 0 ? { group } : null;
  }
  const kept: { pane: Pane; share: number }[] = [];
  pane.children.forEach((child, index) => {
    const made = mapGroups(child, change);
    if (made) kept.push({ pane: made, share: pane.sizes[index] ?? 1 / pane.children.length });
  });
  if (kept.length === 0) return null;
  if (kept.length === 1) return kept[0]!.pane;
  const total = kept.reduce((sum, each) => sum + each.share, 0) || 1;
  const children: Pane[] = [];
  const sizes: number[] = [];
  for (const { pane: child, share } of kept) {
    if ("split" in child && child.split === pane.split) {
      child.children.forEach((inner, index) => {
        children.push(inner);
        sizes.push(((child.sizes[index] ?? 0) * share) / total);
      });
    } else {
      children.push(child);
      sizes.push(share / total);
    }
  }
  return { split: pane.split, children, sizes };
}

export const floatsOf = (layout: WindowLayout): FloatFrame[] => layout.floats ?? [];

/** The groups of every frame, the main frame's first. */
export const allGroups = (layout: WindowLayout): TabGroup[] => [...groupsOf(layout.root), ...floatsOf(layout).flatMap((frame) => groupsOf(frame.root))];

/** `mapGroups` over every frame; a floating frame left without a group disappears. */
function mapFrames(layout: WindowLayout, change: (group: TabGroup) => TabGroup | null): Pick<WindowLayout, "root" | "floats"> {
  const floats = floatsOf(layout).flatMap((frame): FloatFrame[] => {
    const root = mapGroups(frame.root, change);
    return root ? [{ ...frame, root }] : [];
  });
  return { root: mapGroups(layout.root, change), floats };
}

/** The floating frame that holds the group, or null for the main frame (and for no group). */
export const frameOfGroup = (layout: WindowLayout, group: number): number | null => floatsOf(layout).find((frame) => groupsOf(frame.root).some((each) => each.id === group))?.id ?? null;

/** The floating frame that holds the window, or null for the main frame. */
export const frameOfWindow = (layout: WindowLayout, id: number): number | null => floatsOf(layout).find((frame) => groupsOf(frame.root).some((group) => group.tabs.includes(id)))?.id ?? null;

export const groupOfWindow = (layout: WindowLayout, id: number): TabGroup | undefined => allGroups(layout).find((group) => group.tabs.includes(id));
export const docOfWindow = (layout: WindowLayout, id: number | null): number | null => layout.windows.find((each) => each.id === id)?.doc ?? null;
export const windowsOfDoc = (layout: WindowLayout, doc: number): PartWindow[] => layout.windows.filter((each) => each.doc === doc);

/** A free id for a window of `doc`: the document's number for its first window. */
export function newWindowId(layout: WindowLayout, doc: number): number {
  if (!layout.windows.some((each) => each.id === doc)) return doc;
  return Math.max(EXTRA_WINDOW, ...layout.windows.map((each) => each.id + 1));
}

const nextGroupId = (layout: WindowLayout): number => Math.max(0, ...allGroups(layout).map((group) => group.id)) + 1;
const nextFloatId = (layout: WindowLayout): number => Math.max(0, ...floatsOf(layout).map((frame) => frame.id)) + 1;

/**
 * The windows drawn: the shown tab of each group, in the order of the panes, the main frame's
 * first; once maximized, the active window alone in the main frame, the floating frames unchanged.
 */
export function visibleWindows(layout: WindowLayout): number[] {
  const floating = floatsOf(layout).flatMap((frame) => groupsOf(frame.root).map((group) => group.active));
  if (layout.maximized && layout.active !== null && frameOfWindow(layout, layout.active) === null) return [layout.active, ...floating];
  return [...groupsOf(layout.root).map((group) => group.active), ...floating];
}

/** Windows whose scenes stay mounted while another tab of their group is shown: a page gets a few graphics contexts only. */
export const KEPT_WINDOWS = 6;

/** The windows last active, `active` first, those closed since left out, at most `cap`. */
export function recentWindows(recent: readonly number[], active: number | null, open: readonly number[], cap = KEPT_WINDOWS): number[] {
  const next = [...(active === null ? [] : [active]), ...recent.filter((id) => id !== active && open.includes(id))].slice(0, cap);
  return next.length === recent.length && next.every((id, k) => id === recent[k]) ? (recent as number[]) : next;
}

/** Every window in the order of the tabs, group after group, the main frame's first. */
export const tabOrder = (layout: WindowLayout): number[] => allGroups(layout).flatMap((group) => group.tabs);

/** The tab's text: the part's name, an index when the part has several windows (`casing: 2`, renumbered as windows close), the asterisk of a changed part. */
export function windowLabel(layout: WindowLayout, parts: readonly OpenPart[], id: number): string {
  const doc = docOfWindow(layout, id);
  const part = parts.find((each) => each.doc === doc);
  if (!part || doc === null) return "";
  const siblings = windowsOfDoc(layout, doc);
  const index = siblings.length > 1 ? `: ${siblings.findIndex((each) => each.id === id) + 1}` : "";
  return `${part.name}${index}${part.dirty ? "*" : ""}`;
}

// --- changes ------------------------------------------------------------------------------------

/** `id` made the active window, and the shown tab of its group. */
export function activated(layout: WindowLayout, id: number): WindowLayout {
  if (!layout.windows.some((each) => each.id === id)) return layout;
  return { ...layout, active: id, ...mapFrames(layout, (group) => (group.tabs.includes(id) ? { ...group, active: id } : group)) };
}

/** A window opened next to the active tab, in its group, and made active. */
export function opened(layout: WindowLayout, window: PartWindow): WindowLayout {
  const windows = [...layout.windows.filter((each) => each.id !== window.id), window];
  if (allGroups(layout).length === 0) return { ...layout, windows, active: window.id, root: { group: { id: 1, tabs: [window.id], active: window.id } }, floats: [] };
  const target = groupOfWindow(layout, layout.active ?? -1) ?? allGroups(layout)[0]!;
  const frames = mapFrames(layout, (group) => {
    if (group.id !== target.id) return group;
    const at = group.tabs.indexOf(layout.active ?? -1);
    const tabs = at < 0 ? [...group.tabs, window.id] : [...group.tabs.slice(0, at + 1), window.id, ...group.tabs.slice(at + 1)];
    return { ...group, tabs, active: window.id };
  });
  return { ...layout, windows, ...frames, active: window.id };
}

/** `id` taken out of its group; the group shows the tab to its right, else to its left, and disappears once empty. */
function detached(layout: WindowLayout, id: number): Pick<WindowLayout, "root" | "floats"> {
  return mapFrames(layout, (group) => {
    const at = group.tabs.indexOf(id);
    if (at < 0) return group;
    const tabs = group.tabs.filter((each) => each !== id);
    return { ...group, tabs, active: group.active === id ? (tabs[Math.min(at, tabs.length - 1)] ?? -1) : group.active };
  });
}

/** The window closed. The active window, once closed, gives way to the tab its group shows next, else to the first group's. */
export function closed(layout: WindowLayout, id: number): WindowLayout {
  const group = groupOfWindow(layout, id);
  const frames = detached(layout, id);
  const windows = layout.windows.filter((each) => each.id !== id);
  const left = allGroups({ ...layout, ...frames });
  const lost = left.length !== allGroups(layout).length;
  let active = layout.active;
  if (active === id) active = left.find((each) => each.id === group?.id)?.active ?? left[0]?.active ?? null;
  return { windows, ...frames, active, maximized: layout.maximized && windows.length > 0, preset: lost ? null : layout.preset };
}

/** A tab dropped on the strip of a group: before the tab `before`, or last. */
export function moved(layout: WindowLayout, id: number, target: number, before: number | null = null): WindowLayout {
  const source = groupOfWindow(layout, id);
  if (!source || !allGroups(layout).some((group) => group.id === target) || id === before) return layout;
  if (source.id === target && source.tabs.length === 1) return activated(layout, id);
  const count = allGroups(layout).length;
  // Within its own group, a tab dragged to the right takes the place of the tab it is dropped on, after it.
  const rightward = source.id === target && before !== null && source.tabs.indexOf(id) < source.tabs.indexOf(before);
  const frames = mapFrames({ ...layout, ...detached(layout, id) }, (group) => {
    if (group.id !== target) return group;
    const at = before === null ? -1 : group.tabs.indexOf(before) + (rightward ? 1 : 0);
    const tabs = at < 0 ? [...group.tabs, id] : [...group.tabs.slice(0, at), id, ...group.tabs.slice(at)];
    return { ...group, tabs, active: id };
  });
  // The group the tab left may be the target itself: detaching never empties it then, since the tab comes back.
  return { ...layout, ...frames, active: id, preset: allGroups({ ...layout, ...frames }).length === count ? layout.preset : null };
}

/** A tab dropped on an edge of a group, docking control: the group split, the tab alone in a new group on that side. */
export function docked(layout: WindowLayout, id: number, target: number, side: DockSide): WindowLayout {
  const source = groupOfWindow(layout, id);
  if (!source || (source.id === target && source.tabs.length === 1) || !allGroups(layout).some((group) => group.id === target)) return layout;
  const made: TabGroup = { id: nextGroupId(layout), tabs: [id], active: id };
  const split = (pane: Pane): Pane => {
    if ("group" in pane) {
      if (pane.group.id !== target) return pane;
      const children = side === "left" || side === "top" ? [{ group: made }, pane] : [pane, { group: made }];
      return { split: side === "left" || side === "right" ? "row" : "column", children, sizes: [0.5, 0.5] };
    }
    return { ...pane, children: pane.children.map(split) };
  };
  const rest = detached(layout, id);
  const root = mapGroups(rest.root ? split(rest.root) : null, (group) => group);
  const floats = (rest.floats ?? []).map((frame) => ({ ...frame, root: mapGroups(split(frame.root), (group) => group)! }));
  return { ...layout, root, floats, active: id, maximized: false, preset: null };
}

// --- floating frames ----------------------------------------------------------------------------

/** Float Tab: the window alone in a group of a new floating frame, active; a window already alone in its frame stays. */
export function floatedTab(layout: WindowLayout, id: number, bounds?: FloatBounds): WindowLayout {
  const own = floatsOf(layout).find((each) => each.id === frameOfWindow(layout, id));
  if (!groupOfWindow(layout, id) || (own && groupsOf(own.root).length === 1 && groupsOf(own.root)[0]!.tabs.length === 1)) return layout;
  const rest = detached(layout, id);
  const made: FloatFrame = { id: nextFloatId(layout), root: { group: { id: nextGroupId(layout), tabs: [id], active: id } }, ...(bounds ? { bounds } : {}) };
  return { ...layout, ...rest, floats: [...(rest.floats ?? []), made], active: id, maximized: false, preset: null };
}

/** Float Tabbed Group: the group whole in a new floating frame, its shown window active; a group alone in its frame stays. */
export function floatedGroup(layout: WindowLayout, group: number, bounds?: FloatBounds): WindowLayout {
  const moving = allGroups(layout).find((each) => each.id === group);
  const own = floatsOf(layout).find((each) => each.id === frameOfGroup(layout, group));
  if (!moving || (own && groupsOf(own.root).length === 1)) return layout;
  const rest = mapFrames(layout, (each) => (each.id === group ? null : each));
  const made: FloatFrame = { id: nextFloatId(layout), root: { group: moving }, ...(bounds ? { bounds } : {}) };
  return { ...layout, ...rest, floats: [...(rest.floats ?? []), made], active: moving.active, maximized: false, preset: null };
}

/** Float All: the groups of the main frame, as they are arranged, in one new floating frame. */
export function floatedAll(layout: WindowLayout, bounds?: FloatBounds): WindowLayout {
  if (!layout.root) return layout;
  const made: FloatFrame = { id: nextFloatId(layout), root: layout.root, ...(bounds ? { bounds } : {}) };
  return { ...layout, root: null, floats: [...floatsOf(layout), made], maximized: false };
}

/**
 * Dock to Main: the windows of a floating frame back in the main frame, as the frame arranged them
 * when the main frame is empty, else as tabs after those of its last group, the active window kept.
 */
export function dockedToMain(layout: WindowLayout, frame: number): WindowLayout {
  const docking = floatsOf(layout).find((each) => each.id === frame);
  if (!docking) return layout;
  const floats = floatsOf(layout).filter((each) => each !== docking);
  if (!layout.root) return { ...layout, root: docking.root, floats };
  const coming = groupsOf(docking.root).flatMap((group) => group.tabs);
  const last = groupsOf(layout.root).at(-1)!;
  const shown = coming.includes(layout.active ?? -1) ? layout.active! : last.active;
  const root = mapGroups(layout.root, (group) => (group.id === last.id ? { ...group, tabs: [...group.tabs, ...coming], active: shown } : group));
  return { ...layout, root, floats, preset: null };
}

/** Where a floating frame was moved or sized to, kept for when it opens again. */
export function withFloatBounds(layout: WindowLayout, frame: number, bounds: FloatBounds): WindowLayout {
  const same = (a: FloatBounds | undefined) => a !== undefined && a.x === bounds.x && a.y === bounds.y && a.width === bounds.width && a.height === bounds.height;
  if (!floatsOf(layout).some((each) => each.id === frame && !same(each.bounds))) return layout;
  return { ...layout, floats: floatsOf(layout).map((each) => (each.id === frame ? { ...each, bounds } : each)) };
}

/** Every floating frame docked, as Dock to Main of each in turn. */
export const dockedAll = (layout: WindowLayout): WindowLayout => floatsOf(layout).reduce((made, frame) => dockedToMain(made, frame.id), layout);

const leaf = (): Pane => ({ group: { id: 0, tabs: [], active: -1 } });
const row = (...children: Pane[]): Pane => ({ split: "row", children, sizes: children.map(() => 1 / children.length) });
const column = (...children: Pane[]): Pane => ({ split: "column", children, sizes: children.map(() => 1 / children.length) });

function shape(preset: WindowPreset): Pane {
  switch (preset) {
    case "1":
      return leaf();
    case "2-side":
      return row(leaf(), leaf());
    case "2-stacked":
      return column(leaf(), leaf());
    case "3-left":
      return row(leaf(), column(leaf(), leaf()));
    case "3-right":
      return row(column(leaf(), leaf()), leaf());
    case "3-top":
      return column(leaf(), row(leaf(), leaf()));
    case "3-bottom":
      return column(row(leaf(), leaf()), leaf());
    case "4":
      return column(row(leaf(), leaf()), row(leaf(), leaf()));
    case "6":
      return column(row(leaf(), leaf(), leaf()), row(leaf(), leaf(), leaf()));
  }
}

/**
 * Window Layout: the windows, in the order of their tabs, one per group of the preset and the rest
 * in its last group; groups left without a window are not made. Each group shows the active window
 * if it holds it, else a window that was shown before.
 */
export function withPreset(layout: WindowLayout, preset: WindowPreset): WindowLayout {
  // A preset arranges every window of the session, as Reset Layout does: the floating frames come back to the main frame.
  const order = tabOrder(layout);
  const shown = new Set(visibleWindows({ ...layout, maximized: false }));
  let next = 0;
  let id = 0;
  const count = groupsOf(shape(preset)).length;
  const root = mapGroups(shape(preset), () => {
    const index = id++;
    const tabs = index === count - 1 ? order.slice(next) : order.slice(next, next + 1);
    next += tabs.length;
    const active = tabs.find((each) => each === layout.active) ?? tabs.find((each) => shown.has(each)) ?? tabs[0] ?? -1;
    return { id: index + 1, tabs, active };
  });
  return { ...layout, root, floats: [], maximized: false, preset };
}

/** The separator after pane `index` of the split reached by `path` (indices of children from the root of `frame`, null the main frame), moved by `delta`. */
export function resizedPane(layout: WindowLayout, path: readonly number[], index: number, delta: number, frame: number | null = null): WindowLayout {
  const walk = (pane: Pane, depth: number): Pane => {
    if ("group" in pane) return pane;
    if (depth === path.length) return { ...pane, sizes: resized(pane.sizes, index, delta) };
    return { ...pane, children: pane.children.map((child, at) => (at === path[depth] ? walk(child, depth + 1) : child)) };
  };
  if (frame !== null) return { ...layout, floats: floatsOf(layout).map((each) => (each.id === frame ? { ...each, root: walk(each.root, 0) } : each)) };
  return layout.root ? { ...layout, root: walk(layout.root, 0) } : layout;
}

/** The separator after pane `index` moved by `delta` (a share of the split): only its two neighbours change. */
export function resized(sizes: readonly number[], index: number, delta: number, min = MIN_SHARE): number[] {
  const before = sizes[index];
  const after = sizes[index + 1];
  if (before === undefined || after === undefined) return [...sizes];
  const pair = before + after;
  const moved = Math.min(Math.max(before + delta, Math.min(min, pair / 2)), pair - Math.min(min, pair / 2));
  return sizes.map((share, at) => (at === index ? moved : at === index + 1 ? pair - moved : share));
}

/** The window of `doc` to show when the part is displayed: `preferred`, the active one, one shown, or its first. */
export function windowForDoc(layout: WindowLayout, doc: number, preferred: number | null = null): number | null {
  const own = windowsOfDoc(layout, doc).map((each) => each.id);
  if (preferred !== null && own.includes(preferred)) return preferred;
  if (layout.active !== null && own.includes(layout.active)) return layout.active;
  return visibleWindows(layout).find((id) => own.includes(id)) ?? own[0] ?? null;
}

/** The window Ctrl+Tab (step 1) or Ctrl+Shift+Tab (step -1) goes to, in the order of the tabs. */
export function cycledWindow(layout: WindowLayout, step: 1 | -1): number | null {
  const order = tabOrder(layout);
  if (order.length === 0) return null;
  const at = order.indexOf(layout.active ?? -1);
  if (at < 0) return order[0]!;
  return order[(at + step + order.length) % order.length]!;
}

/** Switch Window's Document Windows: the active one first, then the others in the order of the tabs. */
export const switchOrder = (layout: WindowLayout): number[] => {
  const order = tabOrder(layout);
  return layout.active !== null && order.includes(layout.active) ? [layout.active, ...order.filter((id) => id !== layout.active)] : order;
};

function wellFormed(layout: WindowLayout | undefined): layout is WindowLayout {
  if (!layout || !Array.isArray(layout.windows) || typeof layout.root !== "object") return false;
  if (layout.floats !== undefined && (!Array.isArray(layout.floats) || !layout.floats.every((frame) => typeof frame?.id === "number" && typeof frame.root === "object" && frame.root !== null))) return false;
  if (layout.root === null && floatsOf(layout).length === 0) return false;
  const ids = layout.windows.map((each) => each.id);
  const tabs = tabOrder(layout);
  const groups = allGroups(layout);
  const shares = (pane: Pane): boolean => "group" in pane || (Array.isArray(pane.children) && pane.children.length === pane.sizes?.length && pane.sizes.every((size) => size > 0) && pane.children.every(shares));
  return tabs.length === ids.length && new Set(tabs).size === tabs.length && tabs.every((id) => ids.includes(id)) && groups.every((group) => group.tabs.includes(group.active)) && (layout.root === null || shares(layout.root)) && floatsOf(layout).every((frame) => shares(frame.root));
}

/**
 * The windows brought back after a reload: those of the parts the engine still holds, in their
 * groups; a part that lost every window gets one; an arrangement not understood (an earlier version's)
 * gives one group of one window per part. Without `floating` (a browser), the floating frames dock.
 */
export function survivingLayout(layout: WindowLayout | undefined, alive: readonly number[], floating = false): WindowLayout {
  let made: WindowLayout = wellFormed(layout) ? { ...layout, maximized: Boolean(layout.maximized), preset: layout.preset ?? null } : NO_WINDOWS;
  if (!floating) made = dockedAll(made);
  for (const window of made.windows) if (!alive.includes(window.doc)) made = closed(made, window.id);
  for (const doc of alive) if (windowsOfDoc(made, doc).length === 0) made = opened(made, { id: newWindowId(made, doc), doc });
  if (made.active === null || !made.windows.some((each) => each.id === made.active)) made = { ...made, active: made.windows[0]?.id ?? null };
  return made;
}

// --- pictures -------------------------------------------------------------------------------------

/** What tells whether a part not displayed is still drawn as the engine holds it. */
export interface PictureRevisions {
  revision: number;
  assembly?: { parts: readonly { doc: number; revision: number }[] };
}

/**
 * Whether the picture of part `doc` is behind a revision `known` from the displayed part (its
 * components' revisions): the part itself changed, or one of its own components did. A revision
 * not known says nothing.
 */
export function pictureBehind(picture: { document: PictureRevisions }, doc: number, known: ReadonlyMap<number, number>): boolean {
  const differs = (part: number, revision: number) => known.has(part) && known.get(part) !== revision;
  return differs(doc, picture.document.revision) || (picture.document.assembly?.parts ?? []).some((part) => part.doc !== doc && differs(part.doc, part.revision));
}

/**
 * Whether the picture of part `doc` still shows `now`, the part as the engine gives it: the part and every component
 * at the revisions drawn. A part may change in the engine without the page seeing it, an interpart expression read
 * again or a link updated from another window, so a picture is checked against the engine before it is shown again.
 */
export function pictureCurrent(picture: { document: PictureRevisions }, doc: number, now: PictureRevisions): boolean {
  const known = new Map([[doc, now.revision], ...(now.assembly?.parts ?? []).map((part) => [part.doc, part.revision] as const)]);
  return !pictureBehind(picture, doc, known);
}

/**
 * Whether a kept picture is shown again as it is: no call that may change the engine was made since it was read
 * (`readAt`, `engine.changes()` then), so no revision moved there unseen. Otherwise the part's state is asked first.
 */
export function shownAsKept(readAt: number | undefined, changes: number): boolean {
  return readAt !== undefined && readAt === changes;
}

/**
 * The picture of an assembly left with a component as its work part, once the engine gave the assembly back its work
 * part: its bodies and names read with the component as the work part are still its own while its revision has not moved.
 */
export function pictureWithoutWork<P extends { document: { revision: number } }, D extends { revision: number }, W>(whole: P, document: D, wire: W): (Omit<P, "document" | "wire"> & { document: D; wire: W }) | null {
  return document.revision === whole.document.revision ? { ...whole, document, wire } : null;
}
