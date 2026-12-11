// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";

import { dropFiles } from "../app/fileDrop";
import { carriesFiles, dropLabel, type DropTarget } from "../app/fileDropModel";
import { store } from "../app/store";

interface Over {
  target: DropTarget;
  rect: { left: number; top: number; width: number; height: number };
}

function zoneOf(event: DragEvent): Over | null {
  const navigator = (event.target as Element | null)?.closest?.("[data-file-drop=components]");
  if (navigator && store.get().assembly !== null) {
    const box = navigator.getBoundingClientRect();
    return { target: "components", rect: { left: box.left, top: box.top, width: box.width, height: box.height } };
  }
  const box = document.querySelector("main")?.getBoundingClientRect();
  return box ? { target: "open", rect: { left: box.left, top: box.top, width: box.width, height: box.height } } : null;
}

/**
 * Files dragged from the system's file explorer: outlined over the zone they would go to, Open on the graphics
 * window and anywhere else, Add Component on the Assembly Navigator of an assembly. A drag of a tab or of a
 * navigator row carries no `Files` type and is left to its own handlers.
 */
export function FileDrop() {
  const [over, setOver] = useState<Over | null>(null);
  useEffect(() => {
    const onOver = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer?.types ?? [])) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      const next = zoneOf(event);
      setOver((now) => (now?.target === next?.target && now?.rect.width === next?.rect.width && now?.rect.left === next?.rect.left ? now : next));
    };
    const onLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setOver(null);
    };
    const onDrop = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer?.types ?? [])) return;
      event.preventDefault();
      setOver(null);
      const zone = zoneOf(event);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (zone && files.length > 0) void dropFiles(files, zone.target);
    };
    window.addEventListener("dragover", onOver, true);
    window.addEventListener("dragleave", onLeave, true);
    window.addEventListener("drop", onDrop, true);
    return () => {
      window.removeEventListener("dragover", onOver, true);
      window.removeEventListener("dragleave", onLeave, true);
      window.removeEventListener("drop", onDrop, true);
    };
  }, []);
  if (!over) return null;
  return (
    <div data-testid="file-drop" data-target={over.target} style={over.rect} className="pointer-events-none fixed z-50 flex items-start justify-center rounded-[var(--radius-group)] border-2 border-dashed border-[var(--copper)] bg-[var(--copper-soft)]">
      <span className="mt-3 rounded-[var(--radius-field)] bg-[var(--dialog)] px-3 py-1 text-[13px] font-semibold text-[var(--text)] shadow">{dropLabel(over.target)}</span>
    </div>
  );
}
