// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { anchorOf } from "./markdown";
import type { HelpPage } from "./search";

/** Where the help panel stands: a page, at a heading or at its top, or the index searched for some words. */
export type HelpLocation = { page: string; anchor?: string } | { search: string; note?: string };

export const INDEX_PAGE = "index";

/** The id of a command, from the label of its button or the title of its dialog: `Edge Blend` is `edge-blend`. */
export const commandHelpId = (label: string): string => anchorOf(label);

/** The page that explains a command, by any of the ids its front matter lists. */
export function pageOfCommand(pages: readonly Pick<HelpPage, "id" | "commands">[], id: string): string | null {
  return pages.find((page) => page.commands.includes(id))?.id ?? null;
}

/**
 * The command a dialog title or a label names, its own id first: `Edit Parameters` is a command,
 * while `Edit Extrude` and `Create Sketch` are dialogs of `extrude` and `create-sketch`.
 */
function idsOfTitle(title: string): string[] {
  const whole = title.replace(/^Help:\s+/, "").replace(/\s*\(.*\)$/, "");
  const bare = whole.replace(/^Edit\s+/, "");
  return [...new Set([commandHelpId(whole), commandHelpId(bare), commandHelpId(bare.replace(/^Create\s+/, ""))])];
}

export interface HelpContext {
  /** The dialog that holds the focus, else the last one opened, and the group of it that holds the focus. */
  dialog?: { title: string; group?: string | null } | null;
  /** The label of the ribbon button or menu entry under the pointer. */
  hovered?: string | null;
  /** A sketch is edited, with no dialog of its own open. */
  sketch?: boolean;
  /** What a command with no page does, said in the search instead. */
  note?: (title: string) => string | undefined;
  /** The group's title as the pages read: a page in French heads its paragraph with the French label. */
  heading?: (group: string) => string;
}

/**
 * F1: the page of the active dialog at the group that has focus, else of the command under the
 * pointer, else of the sketch, else the index. A command without a page opens the index searched
 * for its name, never an empty page.
 */
export function helpRoute(context: HelpContext, pages: readonly Pick<HelpPage, "id" | "commands" | "blocks">[]): HelpLocation {
  const find = (label: string, sketchFirst = false): HelpLocation => {
    const ids = idsOfTitle(label);
    const candidates = sketchFirst ? [...ids.map((id) => `sketch-${id}`), ...ids] : ids;
    for (const id of candidates) {
      const page = pageOfCommand(pages, id);
      if (page) return { page };
    }
    const name = label.replace(/^(Edit|Create)\s+/, "");
    const note = context.note?.(label);
    return { search: name, ...(note ? { note } : {}) };
  };
  if (context.dialog) {
    const found = find(context.dialog.title);
    if (!("page" in found) || !context.dialog.group) return found;
    const group = context.dialog.group;
    const page = pages.find((other) => other.id === found.page);
    const anchor = [context.heading?.(group), group]
      .filter((text): text is string => !!text)
      .map(anchorOf)
      .find((each) => page?.blocks.some((block) => block.t === "heading" && block.anchor === each));
    return anchor ? { page: found.page, anchor } : found;
  }
  if (context.hovered) return find(context.hovered, context.sketch);
  if (context.sketch) {
    const page = pageOfCommand(pages, "sketch");
    if (page) return { page };
  }
  return { page: INDEX_PAGE };
}
