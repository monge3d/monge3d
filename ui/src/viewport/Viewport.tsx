// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type ReactNode } from "react";

import { constraintsDrag } from "../app/assembly";
import * as app from "../app/controller";
import { registerWindow, unregisterWindow, viewPopup } from "../app/partWindows";
import { clickPmi, contextMenuPmi, doubleClickPmi, dragPmi, hoverPmi } from "../app/pmi";
import { clickSimulation, hoverSimulation, sectionHandleDrag } from "../app/simulation";
import { store } from "../app/store";
import { ViewScene } from "./viewScene";
import { ViewportScene } from "./ViewportScene";

/**
 * The graphics window of one open part, or one view of its layout. The scene is driven by the
 * controller, not by React: fully while its part is the displayed one, and only for the solid and
 * the components while another part is. `annotations`, what is written over a view that is not
 * the Work View, project with this view's own scene once it exists.
 */
export function Viewport({ doc, window: id = doc, active, kept = false, view = 0, annotations }: { doc: number; window?: number; active: boolean; kept?: boolean; view?: number; annotations?: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [made, setMade] = useState<ViewportScene | null>(null);

  useEffect(() => {
    const live = () => store.get().doc === doc && store.get().windowLayout.active === id;
    const scene = new ViewportScene(hostRef.current!, {
      // A PMI in the graphics window stands in front of the model: under the cursor it takes the hover, the click and the menu.
      // Over the results of a study, the cursor reads the field and selects nothing but the handles of a section.
      onHover: (pick, pointer) => live() && app.hover(pick?.kind !== "handle" && (hoverSimulation(pointer) || hoverPmi(pointer)) ? null : app.selectablePick(pick), pointer),
      onClick: (pick, pointer) => {
        const chosen = app.selectablePick(pick);
        if (!live() || clickSimulation(pointer, chosen)) return;
        if (!clickPmi(chosen, pointer)) return app.click(chosen, pointer);
        if (store.get().menu) store.set({ menu: null });
      },
      onDoubleClick: (pick, pointer) => live() && !doubleClickPmi(pointer) && app.doubleClick(app.selectablePick(pick), pointer),
      onMiddleClick: () => live() && app.middleClick(),
      onContextMenu: (pick, pointer) => {
        if (!live() || contextMenuPmi(pointer, hostRef.current ?? undefined)) return;
        const chosen = app.selectablePick(pick);
        if (!chosen && viewPopup(id, view, hostRef.current!, pointer.x, pointer.y)) return;
        app.contextMenu(chosen, pointer, hostRef.current ?? undefined);
      },
      onSketchPointer: (...args) => (live() ? app.sketchPointer(...args) : undefined) as ReturnType<typeof app.sketchPointer>,
      onArrowDrag: (...args) => live() && (sectionHandleDrag(...args) || app.arrowDrag(...args)),
      onHandleValue: (...args) => live() && app.handleValue(...args),
      onPmiDrag: (...args) => live() && dragPmi(...args),
      onComponentDrag: (...args) => live() && constraintsDrag(...args),
      onRectangle: (...args) => live() && app.rectangle(...args),
      onRadial: (event, pointer) => live() && app.radial("pick" in event ? { ...event, pick: app.selectablePick(event.pick) } : event, pointer),
      onRayTracePreferences: () => app.openPanel("rayTracePreferences"),
      onRayTraceSaveImage: () => void app.saveRayTracedImage(),
      onRayTraceProgress: (status) => app.rayTraceProgress(status),
    }, { powerPreference: store.get().preferences.highPerformanceGpu ? "high-performance" : "default" });
    // For automation: where the eye is (the view direction reversed) and the scale, so that each view of a layout can be checked.
    const host = hostRef.current!;
    const stamp = () => {
      const { orientation, half, centre } = scene.saveView();
      const { x, y, z, w } = orientation;
      host.dataset.scale = half.toFixed(3);
      host.dataset.centre = centre.toArray().map((value) => value.toFixed(2)).join(",");
      host.dataset.eye = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)].map((value) => value.toFixed(2)).join(",");
    };
    scene.onViewChange(stamp);
    registerWindow(id, scene, view);
    stamp();
    setMade(scene);
    return () => {
      setMade(null);
      unregisterWindow(id, scene, view);
      scene.dispose();
    };
  }, [doc, id, view]);

  return (
    <>
      <div ref={hostRef} data-testid={active ? "viewport" : kept ? "viewport-kept" : "viewport-window"} data-doc={doc} data-window={id} data-view={view} className="h-full w-full" />
      {made && annotations && (
        <div aria-hidden data-annotations={view} className="pointer-events-none absolute inset-0 [&_*]:!pointer-events-none">
          <ViewScene.Provider value={made}>{annotations}</ViewScene.Provider>
        </div>
      )}
    </>
  );
}
