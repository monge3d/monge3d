// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";

import * as app from "../app/controller";
import { t } from "../i18n/i18n";
import { COMMANDS } from "./commandIndex";
import { CloseButton, Dialog, INPUT } from "./Dialog";

/** The keys of the modelling commands, as `key` in the controller reads them; the sketch commands carry theirs in the index. */
const MODEL_KEYS: Readonly<Record<string, string>> = {
  Fit: "Ctrl+F",
  Rotate: "F7",
  "Snap View": "F8",
  Trimetric: "Home",
  Isometric: "End",
  Top: "Ctrl+Alt+T",
  Front: "Ctrl+Alt+F",
  Right: "Ctrl+Alt+R",
  Left: "Ctrl+Alt+L",
  Hide: "Ctrl+B",
  "Show All": "Ctrl+Shift+U",
  "Show and Hide": "Ctrl+W",
  "Invert Shown and Hidden": "Ctrl+Shift+B",
  "Edit Section": "Ctrl+H",
  "Edit Object Display": "Ctrl+J",
  "Layer Settings": "Ctrl+L",
  Measure: "Ctrl+Shift+M",
  "Set Rotation Reference": "Ctrl+F2",
  "Save As": "Ctrl+Shift+A",
  Help: "F1",
};

/** Every command that has a key, with it: one row per command and key. */
export function shortcutRows(): { label: string; shortcut: string; group: string }[] {
  const seen = new Set<string>();
  const rows: { label: string; shortcut: string; group: string }[] = [];
  for (const entry of COMMANDS) {
    const shortcut = entry.shortcut ?? (entry.place === "sketch" ? undefined : MODEL_KEYS[entry.label]);
    if (!shortcut || seen.has(`${entry.label}/${shortcut}`)) continue;
    seen.add(`${entry.label}/${shortcut}`);
    rows.push({ label: entry.label, shortcut, group: entry.group });
  }
  return rows;
}

/** Shortcut Keys (Help group): the keys of the commands, filtered by a word of their name or the key. */
export function ShortcutKeys() {
  const [filter, setFilter] = useState("");
  const wanted = filter.trim().toLowerCase();
  const rows = shortcutRows().filter((row) => !wanted || t(row.label).toLowerCase().includes(wanted) || row.label.toLowerCase().includes(wanted) || row.shortcut.toLowerCase().includes(wanted));
  return (
    <Dialog title="Shortcut Keys" icon="help" width={380} onClose={app.closePanel} footer={<CloseButton onClose={app.closePanel} />}>
      <input aria-label="Filter shortcut keys" placeholder={t("Filter")} value={filter} onChange={(event) => setFilter(event.target.value)} className={`${INPUT} w-full`} />
      <table aria-label="Shortcut keys" className="w-full text-[12.5px]">
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.label}/${row.shortcut}`} className="border-b border-[var(--hairline)]">
              <td className="py-0.5 pr-2">
                {t(row.label)}
                <span className="text-[var(--dim)]">{` · ${t(row.group)}`}</span>
              </td>
              <td className="whitespace-nowrap py-0.5 text-right font-[family-name:var(--font-mono)] text-[var(--dim)]">{row.shortcut}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
