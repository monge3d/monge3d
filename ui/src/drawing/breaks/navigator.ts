// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MenuItem } from "../../app/store";
import type { DrawingView } from "../../engine/types";
import { changeBreak, openViewSettings, removeBreakOut, setPropagateBreaks, startBreakOut, startViewBreak } from "./commands";

/** What the right-click on a view adds for its settings, breaks and break-outs. */
export function breakMenuItems(view: DrawingView, open: () => void = () => {}): MenuItem[] {
  if (view.type === "detail") return [{ label: "Settings…", action: () => (open(), openViewSettings(view.id)) }];
  return [
    { label: "Settings…", action: () => (open(), openViewSettings(view.id)) },
    { label: "Add View Break", action: () => (open(), startViewBreak(view.id)) },
    ...(view.type === "base" || view.type === "projected" ? [{ label: "Break-Out Section", action: () => (open(), startBreakOut(view.id)) }] : []),
    { label: "Propagate View Break", checked: view.propagateBreaks !== false, action: () => setPropagateBreaks(view.id, view.propagateBreaks === false) },
  ];
}

/** The Part Navigator nodes under a view: its breaks and its break-outs, each with its menu. */
export function breakEntries(view: DrawingView): { key: string; label: string; menu: MenuItem[] }[] {
  const breaks = (view.breaks ?? []).map((one, k) => ({
    key: `break${k}`,
    label: `Break ${k + 1} (${one.direction === "horizontal" ? "Horizontal" : "Vertical"})`,
    menu: [
      { label: "Zigzag", checked: one.style === "zigzag", action: () => changeBreak(view.id, k, { style: "zigzag" }) },
      { label: "Freehand", checked: one.style === "freehand", action: () => changeBreak(view.id, k, { style: "freehand" }) },
      { label: "Delete", icon: "delete", action: () => changeBreak(view.id, k, null) },
    ] as MenuItem[],
  }));
  const breakOuts = (view.breakOuts ?? []).map((_, k) => ({
    key: `breakOut${k}`,
    label: `Break-Out ${k + 1}`,
    menu: [
      { label: "Edit…", primary: true, action: () => startBreakOut(view.id, k) },
      { label: "Delete", icon: "delete", action: () => removeBreakOut(view.id, k) },
    ] as MenuItem[],
  }));
  return [...breaks, ...breakOuts];
}
