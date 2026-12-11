// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MenuItem } from "../app/store";

export interface FileState {
  /** A part is displayed. */
  displayed: boolean;
  /** Parts open in tabs. */
  parts: number;
  busy: boolean;
}

export interface SaveActions {
  saveAs(): void;
  saveWorkPartOnly(): void;
  saveAll(): void;
  saveParts(): void;
}

export interface CloseActions {
  closeAll(): void;
  saveAndClose(): void;
  saveAllAndClose(): void;
}

/** The drop-down of Save, whose button saves the displayed part: Save As first, as it also stands beside Save. */
export function saveMenu({ displayed, parts }: FileState, run: SaveActions): MenuItem[] {
  return [
    { label: "Save", heading: true },
    { label: "Save As…", icon: "save", shortcut: "Ctrl+Shift+A", disabled: !displayed, action: run.saveAs },
    { label: "Save Work Part Only", icon: "save", disabled: !displayed, action: run.saveWorkPartOnly },
    { label: "Save All", icon: "save", disabled: parts === 0, action: run.saveAll },
    { label: "Save Parts…", icon: "save", disabled: parts === 0, action: run.saveParts },
  ];
}

/** The drop-down of Close, whose button closes the displayed part: Close All first, as it also stands beside Close. */
export function closeMenu({ displayed, parts, busy }: FileState, run: CloseActions): MenuItem[] {
  return [
    { label: "Close", heading: true },
    { label: "Close All", icon: "cancel", disabled: busy || parts === 0, action: run.closeAll },
    { label: "Save and Close", icon: "save", disabled: busy || !displayed, action: run.saveAndClose },
    { label: "Save All and Close", icon: "save", disabled: busy || parts === 0, action: run.saveAllAndClose },
  ];
}
