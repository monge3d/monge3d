// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useReducer } from "react";

import * as app from "../app/controller";
import { useApp } from "../app/store";
import { t } from "../i18n/i18n";

const COLOURS = { X: "var(--g-axisX)", Y: "var(--g-axisY)", Z: "var(--g-axisZ)" } as const;

/**
 * The orientation of the absolute coordinate system, at the bottom left of the graphics window. A click
 * on an axis locks rotation about it, shown by a larger cone; a click on the origin frees it.
 */
export function ViewTriad() {
  const locked = useApp("rotationLock");
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  // The scene may be attached after this mounts: follow the attachment, then re-subscribe to its changes.
  useEffect(() => {
    let off = app.onViewChange(redraw);
    const detach = app.onViewportAttached(() => {
      off();
      off = app.onViewChange(redraw);
      redraw();
    });
    return () => {
      detach();
      off();
    };
  }, []);
  // Axes pointing away are drawn first so that the nearer ones cover them.
  const axes = [...app.viewAxes()].sort((a, b) => a.z - b.z);
  const reach = 26;
  return (
    <svg aria-label="View triad" width="84" height="84" viewBox="-42 -42 84 84" className="pointer-events-none absolute bottom-2 left-2">
      <rect role="button" aria-label="Unlock Rotation" x="-5" y="-5" width="10" height="10" fill="rgb(150 150 150 / 0.5)" stroke="rgb(90 90 90 / 0.6)" className="pointer-events-auto cursor-pointer" onPointerDown={(event) => (event.stopPropagation(), app.lockRotation(null))}>
        <title>{t("Unlock Rotation")}</title>
      </rect>
      {axes.map((axis) => {
        const [x, y] = [axis.x * reach, -axis.y * reach];
        const colour = COLOURS[axis.label as keyof typeof COLOURS];
        const length = Math.hypot(x, y) || 1;
        const [ux, uy] = [x / length, y / length];
        const name = axis.label as "X" | "Y" | "Z";
        const cone = locked === name ? 2 : 1;
        return (
          <g key={axis.label} role="button" aria-label={`Lock Rotation ${name}`} aria-pressed={locked === name} stroke={colour} fill={colour} className="pointer-events-auto cursor-pointer" onPointerDown={(event) => (event.stopPropagation(), app.lockRotation(locked === name ? null : name))}>
            <title>{`${t("Lock rotation about")} ${name}`}</title>
            <line x1={0} y1={0} x2={x + ux * 8} y2={y + uy * 8} strokeWidth={10} stroke="transparent" />
            <line x1={0} y1={0} x2={x} y2={y} strokeWidth={2} />
            {length > 3 && <polygon points={`${x + ux * 6 * cone},${y + uy * 6 * cone} ${x - uy * 3 * cone},${y + ux * 3 * cone} ${x + uy * 3 * cone},${y - ux * 3 * cone}`} stroke="none" />}
            <text x={x + ux * 13} y={y + uy * 13} fontSize={11} fontWeight={600} stroke="none" textAnchor="middle" dominantBaseline="central">
              {axis.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
