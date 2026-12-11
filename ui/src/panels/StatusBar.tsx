// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { workPartLabel } from "../app/assembly";
import { build, buildLabel } from "../build";
import * as app from "../app/controller";
import { progressText } from "../app/engineBusy";
import type { MeasureWhat } from "../app/measureItems";
import { restartApplication } from "../app/restart";
import { useApp } from "../app/store";
import type { ViewMode } from "../viewport/viewtools";
import { Spinner } from "./Spinner";
import { t, tm } from "../i18n/i18n";

const VIEW_MODE_CUES: Record<ViewMode, string> = {
  rotate: "Drag with MB1 to rotate the view; MB2 or Esc to finish",
  pan: "Drag with MB1 to pan the view; MB2 or Esc to finish",
  zoom: "Drag with MB1 up or down to zoom in or out; MB2 or Esc to finish",
  zoomRectangle: "Drag a rectangle with MB1 to zoom to it; MB2 or Esc to finish",
};

/** The Cue line, which asks for the next action, and the Status line, which reports. */
/** What the status line asks for while Measure takes items, by what the next click takes. */
const MEASURE_CUES: Record<MeasureWhat, string> = {
  object: "Select one or two objects to measure",
  point: "Specify a point to measure, alone or against another object or point",
  vector: "Select an edge, a face or a datum for the projection vector",
  vectorPoints: "Specify two points for the projection vector",
  objectSet: "Select objects to add to the set; New Set starts another",
  pointSet: "Specify points to add to the set; New Set starts another",
};

export function StatusBar() {
  const command = useApp("command");
  const sketch = useApp("sketch");
  const status = useApp("status");
  const restartPending = useApp("restartPending");
  const busy = useApp("busy");
  const viewMode = useApp("viewMode");
  const quickPick = useApp("quickPick");
  const info = useApp("info");
  const measure = useApp("measure");
  useApp("assembly");
  const work = workPartLabel();
  // Read so that the cue follows the part and the selection intent.
  useApp("names");
  useApp("intent");
  const none = useApp("doc") === null && info !== null;
  let cue = "Select objects and use MB3, or double-click an object";
  if (none) cue = "Create a part with New, or open a part file";
  else if (viewMode) cue = VIEW_MODE_CUES[viewMode];
  // A dialog keeps the cue of its step: the cursor already tells that several objects are here.
  else if (quickPick && !quickPick.open && !sketch && !measure && !command) cue = "Several objects are here: click to choose from the Pick List";
  else if (sketch) cue = sketch.editing !== null ? "Enter the value of the dimension" : sketch.cue;
  else if (measure) cue = measure.kind === "body" ? "Select a body to measure" : MEASURE_CUES[measure.what];
  else if (command) cue = app.commandState(command).cue;
  return (
    <footer className="flex h-6 shrink-0 items-baseline gap-4 border-t border-[var(--hairline)] bg-[var(--dialog-footer)] px-2 pt-[3px] font-[family-name:var(--font-ui)] text-xs text-[var(--text)]">
      <span aria-label="Cue" className="min-w-0 flex-1 truncate font-semibold before:mr-2 before:inline-block before:size-1.5 before:rounded-full before:bg-[var(--copper)] before:align-middle">
        {tm(cue)}
        {/* A step's instruction stays read while the pointer rests where several objects are. */}
        {quickPick && !quickPick.open && cue !== "Several objects are here: click to choose from the Pick List" && <span className="ml-2 font-normal text-[var(--muted)]">{t("Several objects are here: click to choose from the Pick List")}</span>}
      </span>
      <span aria-label="Status" role="status" className="flex min-w-0 max-w-[50%] items-center justify-end gap-1.5 text-right text-[var(--muted)]">
        {busy && <Spinner />}
        <span className="truncate">{busy ? t("Working…") : tm(status)}</span>
        {restartPending && !busy && (
          <button type="button" onClick={restartApplication} className="shrink-0 rounded-[var(--radius-button)] bg-[var(--chip)] px-2 font-semibold text-[var(--text)] hover:bg-[var(--copper)]">
            {t("Restart")}
          </button>
        )}
      </span>
      {work && (
        <span aria-label="Work Part" className="shrink-0 rounded-[var(--radius-button)] bg-[var(--chip)] px-2 font-semibold">
          {t("Work Part:")} {work}
        </span>
      )}
      <span
        aria-label="Build"
        className="shrink-0 font-[family-name:var(--font-mono)] text-[11px] text-[var(--dim)]"
        title={[build && `commit ${build.commit}`, info && `engine ${info.engineVersion}`].filter(Boolean).join(", ")}
      >
        {t("Monge3D")} {buildLabel()}
      </span>
    </footer>
  );
}

/**
 * Over the graphics window while the engine works for the user past a moment: what it is doing and, when it reports
 * one, the stage reached with a bar. Only its Stop button takes a click, so that the view can still be moved under it.
 */
export function BusyIndicator() {
  const shown = useApp("busyShown");
  const label = useApp("busyLabel");
  const engineProgress = useApp("engineProgress");
  const pageProgress = useApp("pageProgress");
  const stopping = useApp("stopping");
  const stoppable = useApp("busyStoppable");
  const progress = pageProgress ?? engineProgress;
  if (!shown) return null;
  const text = progress ? progressText(progress, app.bodyLabel) : null;
  const percent = text?.percent ?? null;
  return (
    <section
      aria-label="Engine Busy"
      aria-live="polite"
      data-testid="engine-busy"
      className="pointer-events-none absolute left-1/2 top-3 z-50 w-[300px] -translate-x-1/2 rounded-[var(--radius-field)] border border-[var(--hairline)] bg-[var(--dialog-footer)] px-3 py-2 font-[family-name:var(--font-ui)] text-xs text-[var(--text)] shadow-lg"
    >
      <div className="flex items-center gap-2">
        <Spinner />
        <span className="min-w-0 flex-1 truncate font-semibold">{label || t("Working")}</span>
        {percent !== null && <span className="shrink-0 font-[family-name:var(--font-mono)] text-[11px]">{percent}%</span>}
        {stoppable && (
        <button
          type="button"
          data-busy-stop=""
          disabled={stopping}
          title={t("Stop the work and leave the part as it was (Esc)")}
          onClick={() => app.stopWork()}
          className="pointer-events-auto shrink-0 rounded-[var(--radius-field)] border border-[var(--hairline)] bg-[var(--chip)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text)] hover:border-[var(--copper)] disabled:opacity-60"
        >
          {stopping ? t("Stopping") : t("Stop")}
        </button>
        )}
      </div>
      {text && (
        <>
          <div
            role="progressbar"
            aria-label="Progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            aria-valuetext={text.stage ? tm(text.stage) : text.stage}
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--chip)]"
          >
            <div className={`h-full rounded-full bg-[var(--copper)] ${percent === null ? "busy-sweep w-1/3" : ""}`} style={percent === null ? undefined : { width: `${percent}%` }} />
          </div>
          <div aria-label="Stage" className="mt-1 truncate text-[11px] text-[var(--muted)]">
            {tm(text.stage)}
          </div>
        </>
      )}
    </section>
  );
}
