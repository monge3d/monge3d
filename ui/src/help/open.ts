// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import index from "virtual:monge3d-help";

import { dialogDocuments } from "../app/childDocument";
import { store } from "../app/store";
import { HELP } from "../commands/help";
import { language, t } from "../i18n/i18n";
import { commandHelpId, helpRoute, pageOfCommand, type HelpContext, type HelpLocation } from "./route";
import { localIndex, type HelpIndex } from "./search";

export const helpIndex = index;

/** The help in the language of the interface. */
export const shownHelp = (): HelpIndex => localIndex(index, language());

/** Says whether a command, by its label, has a page: its tooltip then tells F1. */
export function hasHelpPage(label: string): boolean {
  return pageOfCommand(index.pages, commandHelpId(label)) !== null;
}

const same = (a: HelpLocation | undefined, b: HelpLocation) => a !== undefined && JSON.stringify(a) === JSON.stringify(b);

/** Shows a place in the help panel, opening it; what was shown after the current place is forgotten, as a browser does. */
export function showHelp(location: HelpLocation): void {
  const help = store.get().help;
  if (help && same(help.history[help.at], location)) return;
  const history = [...(help ? help.history.slice(0, help.at + 1) : []), location];
  store.set({ help: { history, at: history.length - 1 } });
}

/** Back (-1) or forward (+1) in the places the panel showed. */
export function stepHelp(by: -1 | 1): void {
  const help = store.get().help;
  if (!help) return;
  const at = Math.min(help.history.length - 1, Math.max(0, help.at + by));
  if (at !== help.at) store.set({ help: { ...help, at } });
}

/** The short text a command without a page has had since its first version: `Datum Plane` is `datumPlane`. */
const noteOf = (title: string): string | undefined => {
  const key = title
    .replace(/^(Edit|Create)\s+/, "")
    .split(/\s+/)
    .map((word, position) => (position === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join("");
  return HELP[key];
};

const HELP_PANEL = '[aria-label="Help"][role="complementary"]';

/** The dialog holding the focus, else the last one opened, and the group of it holding the focus. */
function activeDialog(): { title: string; group: string | null } | null {
  const documents = dialogDocuments();
  // By shape, not `instanceof`: a dialog in a window of its own belongs to another realm.
  const active = (documents.find((each) => each.hasFocus()) ?? document).activeElement;
  const focused = active && "closest" in active ? (active as HTMLElement) : null;
  const own = focused?.closest<HTMLElement>('[role="dialog"]');
  const dialogs = documents.flatMap((each) => [...each.querySelectorAll<HTMLElement>('[role="dialog"][aria-label]')]).filter((dialog) => !dialog.closest(HELP_PANEL));
  const dialog = own && dialogs.includes(own) ? own : dialogs.at(-1);
  if (!dialog) return null;
  const group = dialog === own ? focused?.closest<HTMLElement>("[data-help-group]") : null;
  const label = dialog.getAttribute("aria-label")!;
  return { title: dialog.dataset.helpTitle ?? label, group: group?.dataset.helpGroup ?? lastGroups.get(label) ?? null };
}

/** The group each dialog last had focus in: the "?" button takes the focus, and F1 may come after a click on the graphics window. */
const lastGroups = new Map<string, string>();
export function rememberGroup(dialog: string, group: string | null): void {
  if (group) lastGroups.set(dialog, group);
}
export function forgetGroups(dialog: string): void {
  lastGroups.delete(dialog);
}

/** The label of the ribbon button or menu entry under the pointer. */
function hoveredCommand(): string | null {
  const hovered = [...document.querySelectorAll<HTMLElement>(":hover")].at(-1);
  const button = hovered?.closest<HTMLElement>('[data-ribbon] button[aria-label], [role="menu"] [role="menuitem"]');
  if (!button) return null;
  if (button.getAttribute("role") === "menuitem") return button.querySelector("span")?.textContent?.replace("✓", "").trim() || null;
  const label = button.getAttribute("aria-label");
  // The Help button itself opens the help of what is around it, not a search for "Help".
  return label === "Help" ? null : label;
}

/** F1. */
export function openContextHelp(): void {
  showHelp(routeShown({ dialog: activeDialog(), hovered: hoveredCommand(), sketch: store.get().sketch !== null, note: noteOf, heading: t }));
}

/**
 * The route in the pages as shown; a group whose label names no heading of a translated page is
 * looked for in the English page, the panel then showing the heading at the same place.
 */
function routeShown(context: HelpContext): HelpLocation {
  const found = helpRoute(context, shownHelp().pages);
  if (!("page" in found) || found.anchor || !context.dialog?.group) return found;
  return helpRoute(context, index.pages);
}

/** The "?" of a dialog's title bar. */
export function openDialogHelp(title: string, helpTitle?: string): void {
  showHelp(routeShown({ dialog: { title: helpTitle ?? title, group: lastGroups.get(title) ?? null }, note: noteOf, heading: t }));
}
