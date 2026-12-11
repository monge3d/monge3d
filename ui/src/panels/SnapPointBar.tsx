// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as app from "../app/controller";
import { POINT_SNAP_LABELS, POINT_SNAP_TYPES } from "../app/snapPoints";
import { useApp } from "../app/store";
import { POINT_SNAP_ICONS } from "./commandIndex";
import { Icon, type IconName } from "./icons";
import { MENU_CARD } from "./Dialog";

/**
 * Selection scene bar while a step waits for a point: the Snap Point options float at the top
 * of the graphics window, and the glyph of the snap point under the cursor follows it.
 */
export function SnapPointBar() {
  useApp("command");
  useApp("sectionPicking");
  useApp("sectionOpen");
  useApp("measure");
  useApp("assemblyDialog");
  const settings = useApp("pointSnap");
  const hit = useApp("snapHit");
  if (!app.snapPointStep()) return null;
  const button = (label: string, icon: IconName, onClick: () => void, active?: boolean, disabled = false) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-6 w-6 items-center justify-center rounded-[var(--radius-button)] text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-40 ${active ? "bg-[var(--active)] ring-1 ring-[var(--accent)]" : "enabled:hover:bg-[var(--hover)]"}`}
    >
      <Icon name={icon} size={16} />
    </button>
  );
  return (
    <>
      {/* The View Section dialog opens at the left and would cover the bar at its usual place: for the section origin the bar keeps to the right edge. */}
      <div role="toolbar" aria-label="Snap Point" className={`pointer-events-auto absolute top-2 z-10 flex items-center ${app.sectionOriginStep() ? "right-2" : "left-1/2 -translate-x-1/2"} gap-0.5 px-1 py-0.5 ${MENU_CARD}`}>
        {button("Enable Snap Point", "snap", () => app.setPointSnap({ enabled: !settings.enabled }), settings.enabled)}
        {button("Clear Snap Point", "snapClear", app.clearPointSnap, undefined, !settings.enabled)}
        <span className="mx-0.5 h-4 w-px bg-[var(--border)]" />
        {POINT_SNAP_TYPES.map((type) => (
          <span key={type}>{button(POINT_SNAP_LABELS[type], POINT_SNAP_ICONS[type], () => app.setPointSnap({ types: { ...settings.types, [type]: !settings.types[type] } }), settings.types[type], !settings.enabled)}</span>
        ))}
      </div>
      {hit && (
        <>
          <span aria-hidden style={{ left: hit.x - 4, top: hit.y - 4, borderColor: "var(--g-snapGlyph)" }} className="pointer-events-none absolute h-2 w-2 border-2" />
          <span role="status" aria-label={`Snap: ${POINT_SNAP_LABELS[hit.type]}`} style={{ left: hit.x + 12, top: hit.y + 12, color: "var(--g-snapGlyph)" }} className="pointer-events-none absolute rounded-[var(--radius-field)] bg-[var(--field)]/80 p-0.5">
            <Icon name={POINT_SNAP_ICONS[hit.type]} size={16} />
          </span>
        </>
      )}
    </>
  );
}
