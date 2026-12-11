// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { createContext, useContext } from "react";

import * as app from "../app/controller";
import type { Vec2, Vec3 } from "../engine/types";
import type { ViewportScene } from "./ViewportScene";

/**
 * The view what is written over the model is placed in. Null over the Work View, whose scene the
 * controller already projects with; a view of a layout that is not the Work View gives its own,
 * so that the annotations of the sketch, the constraint symbols and the measurement follow its
 * camera rather than the Work View's.
 */
export const ViewScene = createContext<ViewportScene | null>(null);

/** Projections and the change of view of the view this overlay is placed in. */
export function useViewProjection() {
  const scene = useContext(ViewScene);
  return {
    passive: scene !== null,
    sketchToScreen: (at: Vec2) => (scene ? app.sketchToScreen(at, scene) : app.sketchToScreen(at)),
    projectPoint: (at: Vec3) => (scene ? app.projectPoint(at, scene) : app.projectPoint(at)),
    onViewChange: (listener: () => void) => (scene ? app.onViewChange(listener, scene) : app.onViewChange(listener)),
  };
}
