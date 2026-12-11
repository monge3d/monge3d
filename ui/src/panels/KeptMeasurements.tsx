// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState, useSyncExternalStore } from "react";

import * as app from "../app/controller";
import * as kept from "../app/keptMeasurements";
import { store, useApp } from "../app/store";
import { useViewProjection } from "../viewport/viewScene";
import { t } from "../i18n/i18n";
import { Icon } from "./icons";

/** The measurements kept by Display Annotation, written in the graphics window with their lines. */
export function KeptMeasurementLabels() {
  useEffect(() => kept.followKeptMeasurements(), []);
  const { listed, keys } = kept.useKeptMeasurements();
  const document = useApp("document");
  const view = useViewProjection();
  const tick = useSyncExternalStore(
    (listener) => view.onViewChange(listener),
    () => app.viewStamp(),
  );
  void tick;
  const units = document?.units ?? "mm";
  const shown = listed.filter((each) => each.visible);
  if (shown.length === 0) return null;
  return (
    <>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible">
        {shown.flatMap((each) =>
          kept.segmentsOf(each.lines).map(([a, b], k) => {
            const [from, to] = [view.projectPoint(a), view.projectPoint(b)];
            if (!from || !to) return null;
            return <line key={`${each.name}-${k}`} data-kept-line={each.name} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke="var(--annotation, var(--accent))" strokeWidth={1.5} />;
          }),
        )}
      </svg>
      {shown.map((each) => {
        const at = view.projectPoint(each.at);
        if (!at) return null;
        const rowKeys = keys.get(each.name.toLowerCase()) ?? [];
        return (
          <div key={each.name} role="note" aria-label={each.name} data-kept-measurement={each.name} style={{ left: at[0] + 12, top: at[1] - 12 }} className="pointer-events-none absolute z-10 rounded-[var(--radius-field)] border border-[var(--text-dim)] bg-[var(--panel)] px-1.5 py-0.5 text-xs text-[var(--text)] shadow">
            {each.rows.map((row, k) => (
              <p key={k} title={row.error} className={row.error || each.error ? "text-[var(--text-dim)]" : undefined}>
                {row.label} = {kept.keptRowText(row, rowKeys[k], units)}
              </p>
            ))}
          </div>
        );
      })}
    </>
  );
}

/**
 * Measurements node of the Part Navigator: the measurements kept with the part. The check box shows
 * or hides one, the shortcut menu deletes it.
 */
export function MeasurementFolder() {
  const document = useApp("document");
  const [open, setOpen] = useState(true);
  const measurements = document?.measurements ?? [];
  if (measurements.length === 0) return null;
  return (
    <div aria-label="Measurements" className="shrink-0 border-t border-[var(--border)] text-[13px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-1 px-2 py-0.5 text-left font-medium hover:bg-[var(--hover)]">
        <span className="w-3 text-[10px]">{open ? "▾" : "▸"}</span>
        <Icon name="measure" size={13} />
        {t("Measurements")}
      </button>
      {open &&
        measurements.map((each) => (
          <div
            key={each.name}
            data-measurement={each.name}
            className="flex items-center gap-1 py-0.5 pr-2 pl-6 hover:bg-[var(--hover)]"
            onContextMenu={(event) => {
              event.preventDefault();
              const main = window.document.querySelector("main")!.getBoundingClientRect();
              store.set({
                menu: {
                  x: event.clientX - main.left,
                  y: event.clientY - main.top,
                  items: [
                    { label: each.visible ? "Hide" : "Show", action: () => void kept.setMeasurementVisible(each.name, !each.visible) },
                    { label: "Delete", icon: "delete", action: () => void kept.deleteMeasurement(each.name) },
                  ],
                },
              });
            }}
          >
            <input type="checkbox" aria-label={`Show ${each.name}`} checked={each.visible} onChange={(event) => void kept.setMeasurementVisible(each.name, event.target.checked)} />
            <span className="truncate">{each.name}</span>
            {!each.associative && <span className="truncate text-[var(--text-dim)]">{`(${t("Not associative")})`}</span>}
          </div>
        ))}
    </div>
  );
}
