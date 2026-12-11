// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useSyncExternalStore } from "react";

import { drawn, onSavedPicture, savedPicture } from "../app/facets";
import { ViewportScene, type ViewportCallbacks } from "./ViewportScene";

// Nothing is picked or edited on the saved picture: every callback does nothing.
const inert = new Proxy({}, { get: () => () => undefined }) as ViewportCallbacks;

/**
 * The saved facets of the part being opened, in a scene of their own, until a window shows it built: in
 * the empty graphics area, or `over` the windows already open.
 */
export function SavedPictureView({ over = false }: { over?: boolean }) {
  const picture = useSyncExternalStore(onSavedPicture, savedPicture);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!picture || !host.current) return;
    const scene = new ViewportScene(host.current, inert);
    scene.setComponents(picture.parts, picture.instances);
    scene.fit(false);
    drawn(picture, scene);
    return () => scene.dispose();
  }, [picture]);
  if (!picture) return null;
  return <section aria-label="Saved picture" ref={host} className={over ? "absolute inset-0 z-20" : "relative min-h-0 min-w-0 flex-1"} />;
}
