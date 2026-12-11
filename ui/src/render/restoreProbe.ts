// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { desktop } from "../desktop";
import { watchRedraw } from "../viewport/redraw";

/** Left half drawn by the page, right half a WebGL canvas cleared once: what `--gpu-report` minimizes and restores. */
export const RESTORE_PROBE_PAGE = [46, 125, 50] as const;
export const RESTORE_PROBE_CANVAS = [230, 26, 26] as const;

export interface RestoreProbeRecord {
  draws: number;
  visibility: string[];
  contextLost: number;
}

/** `redraw`: whether the canvas listens as the graphics window does, or is drawn once only. */
export function probeRestore(redraw: boolean): void {
  const record: RestoreProbeRecord = { draws: 0, visibility: [], contextLost: 0 };
  (window as { restoreProbe?: RestoreProbeRecord }).restoreProbe = record;
  document.body.style.margin = "0";
  const page = document.createElement("div");
  Object.assign(page.style, { position: "fixed", left: "0", top: "0", width: "50vw", height: "100vh", background: `rgb(${RESTORE_PROBE_PAGE.join(",")})` });
  const canvas = document.createElement("canvas");
  Object.assign(canvas.style, { position: "fixed", left: "50vw", top: "0", width: "50vw", height: "100vh" });
  document.body.append(page, canvas);
  canvas.width = Math.round((innerWidth / 2) * devicePixelRatio);
  canvas.height = Math.round(innerHeight * devicePixelRatio);
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  document.addEventListener("visibilitychange", () => record.visibility.push(document.visibilityState));
  canvas.addEventListener("webglcontextlost", (event) => (event.preventDefault(), record.contextLost++));
  const draw = () => {
    if (!gl || gl.isContextLost()) return;
    const [r, g, b] = RESTORE_PROBE_CANVAS;
    gl.clearColor(r / 255, g / 255, b / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    record.draws++;
  };
  if (redraw) {
    canvas.addEventListener("webglcontextrestored", draw);
    watchRedraw(window, draw, desktop?.onWindowShown);
  }
  // Not on an animation frame: a window Windows reports covered gets none while throttled.
  draw();
  setTimeout(() => desktop?.probeResult?.({ ready: Boolean(gl), visibility: document.visibilityState }), 100);
}
