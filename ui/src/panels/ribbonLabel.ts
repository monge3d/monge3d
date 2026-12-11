// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A label no longer than this stays on one line under a large button: about the 60 pixels its
 * narrowest width holds at 11 pixels. Characters stand for pixels so that the split needs no font.
 */
export const ONE_LINE = 10;

/**
 * The lines a ribbon label is drawn on, two at most: broken between words where the longer line is
 * shortest, the later break on a tie. A word is never cut; a line too wide for its button ends in an
 * ellipsis (`LABEL_LINE`), the whole name then in the tooltip (`tooltipNaming`).
 */
export function labelLines(text: string, oneLine = ONE_LINE): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length < 2 || text.trim().length <= oneLine) return [text.trim()];
  let lines = [text.trim()];
  let longest = Infinity;
  for (let at = 1; at < words.length; at += 1) {
    const first = words.slice(0, at).join(" ");
    const second = words.slice(at).join(" ");
    const longer = Math.max(first.length, second.length);
    if (longer <= longest) [lines, longest] = [[first, second], longer];
  }
  return lines;
}

/** Each line of a label: on one line, clipped by its button with an ellipsis. */
export const LABEL_LINE = "block max-w-full overflow-hidden text-ellipsis whitespace-nowrap";

/** The tooltip of a button whose label is clipped names the command in full when it does not already. */
export function tooltipNaming(tooltip: string, name: string, clipped: boolean): string {
  return clipped && !tooltip.includes(name) ? `${name}\n${tooltip}` : tooltip;
}
