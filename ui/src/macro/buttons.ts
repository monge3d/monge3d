// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AppState } from "../app/store";
import { ICON_NAMES, type IconName } from "../panels/icons";

export type RibbonTab = AppState["tab"];

const TABS: readonly RibbonTab[] = ["file", "home", "sheetMetal", "assemblies", "pmi", "curve", "surface", "analysis", "view", "render", "tools", "application", "simulation", "simResults"];

export interface MacroButton {
  id: string;
  name: string;
  icon: IconName;
  /** The journal's file name: on the desktop read from the work folder at each click. */
  journal: string;
  /** In a browser, the journal's text as it was added: the page has no folder to read it from. */
  source?: string;
  ribbon: { tab: RibbonTab; group: string } | null;
  shortcutBar: boolean;
  menu: boolean;
}

export const DEFAULT_GROUP = "Macros";
const VERSION = 1;
const MAX_BUTTONS = 100;
const MAX_TEXT = 80;
/** A journal kept in browser storage, the whole saved list staying well under the storage's quota. */
export const MAX_SOURCE = 200_000;

const text = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= MAX_TEXT;

function buttonOf(value: unknown): MacroButton | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, name, icon, journal, source, ribbon, shortcutBar, menu } = value as Record<string, unknown>;
  if (!text(id) || !text(name) || !text(journal) || !ICON_NAMES.includes(icon as IconName)) return null;
  if (source !== undefined && (typeof source !== "string" || source.length > MAX_SOURCE)) return null;
  let place: MacroButton["ribbon"] = null;
  if (ribbon !== null && ribbon !== undefined) {
    const { tab, group } = ribbon as Record<string, unknown>;
    if (!TABS.includes(tab as RibbonTab) || !text(group)) return null;
    place = { tab: tab as RibbonTab, group: group.trim() };
  }
  return { id, name: name.trim(), icon: icon as IconName, journal, ...(source !== undefined ? { source } : {}), ribbon: place, shortcutBar: shortcutBar === true, menu: menu === true };
}

/** The buttons kept, read from their saved text; an entry that is not a whole button is dropped, nothing of it is run. */
export function readButtons(saved: string | null): MacroButton[] {
  if (!saved) return [];
  try {
    const value = JSON.parse(saved) as { version?: unknown; buttons?: unknown };
    if (value.version !== VERSION || !Array.isArray(value.buttons)) return [];
    const seen = new Set<string>();
    return value.buttons
      .slice(0, MAX_BUTTONS)
      .map(buttonOf)
      .filter((each): each is MacroButton => each !== null && !seen.has(each.id) && Boolean(seen.add(each.id)));
  } catch {
    return [];
  }
}

export const writeButtons = (buttons: readonly MacroButton[]): string => JSON.stringify({ version: VERSION, buttons });

export function newButton(journal: string, ids: readonly string[], source?: string): MacroButton {
  let index = 1;
  while (ids.includes(`macro-${index}`)) index++;
  const name = journal.replace(/\.js$/i, "").slice(0, MAX_TEXT) || "Macro";
  return { id: `macro-${index}`, name, icon: "record", journal, ...(source !== undefined ? { source } : {}), ribbon: { tab: "tools", group: DEFAULT_GROUP }, shortcutBar: false, menu: false };
}

/** The button moved one place up (-1) or down (+1) among all; at an end it stays. */
export function moved(buttons: readonly MacroButton[], id: string, by: -1 | 1): MacroButton[] {
  const at = buttons.findIndex((each) => each.id === id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= buttons.length) return [...buttons];
  const next = [...buttons];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}

/** The ribbon groups of a tab, in the order of their first button, each with its buttons in order. */
export function ribbonGroups(buttons: readonly MacroButton[], tab: RibbonTab): { group: string; buttons: MacroButton[] }[] {
  const groups = new Map<string, MacroButton[]>();
  for (const button of buttons) {
    if (button.ribbon?.tab !== tab) continue;
    const list = groups.get(button.ribbon.group) ?? [];
    list.push(button);
    groups.set(button.ribbon.group, list);
  }
  return [...groups].map(([group, list]) => ({ group, buttons: list }));
}
