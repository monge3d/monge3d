// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IconName } from "../panels/icons";
import { RENDER_STYLES } from "../viewport/rendering";
import type { RenderStyle, StandardView } from "../viewport/ViewportScene";
import { STANDARD_VIEWS } from "../viewport/views";
import type { MenuItem } from "./store";

/** A press that closed a menu belongs to the click that follows it: that click only closes the menu. */
export const MENU_PRESS_WINDOW_MS = 1500;

export interface BackgroundClickState {
  /** An object under the cursor. */
  hit: boolean;
  selected: number;
  /** A dialog, a measure or a pick waiting for an object, or a sketch. */
  waiting: boolean;
  /** Milliseconds since a left press closed a menu, null when none did. */
  sincePress: number | null;
}

/** A still left click in empty space with nothing selected and nothing waiting for a pick. */
export function opensBackgroundMenu(state: BackgroundClickState): boolean {
  if (state.hit || state.selected > 0 || state.waiting) return false;
  return state.sincePress === null || state.sincePress > MENU_PRESS_WINDOW_MS;
}

export interface BackgroundClickActions {
  fit: () => void;
  orient: (view: StandardView) => void;
  style: (style: RenderStyle) => void;
  measure: () => void;
  repeat: () => void;
  undo: () => void;
  redo: () => void;
}

export interface BackgroundClickContext {
  /** The name of the command F4 starts, or null when none was started yet. */
  repeatName: string | null;
  canUndo: boolean;
  canRedo: boolean;
  busy: boolean;
  renderStyle: RenderStyle;
  actions: BackgroundClickActions;
}

export const STYLE_ICONS: Record<RenderStyle, IconName> = { shadedEdges: "shadedEdges", shaded: "shaded", wireframe: "dimWireframe", hiddenWireframe: "hiddenWireframe", staticWireframe: "staticWireframe", studio: "studio" };

/** The rows of the view toolbox of the empty space: Measure and Repeat first, then Fit and the orientations, the rendering styles, Undo and Redo. */
export function backgroundClickRows(context: BackgroundClickContext): MenuItem[][] {
  const { actions } = context;
  const separator: MenuItem = { label: "", separator: true };
  return [
    [
      { label: "Measure", icon: "measure", action: actions.measure },
      { label: context.repeatName === null ? "Repeat Command" : `Repeat ${context.repeatName}`, icon: "repeat", shortcut: "F4", disabled: context.repeatName === null, action: actions.repeat },
      separator,
      { label: "Fit", icon: "fit", shortcut: "Ctrl+F", action: actions.fit },
      separator,
      ...STANDARD_VIEWS.map(({ view, label }): MenuItem => ({ label: `Orient View: ${label}`, icon: view, action: () => actions.orient(view) })),
    ],
    [
      ...RENDER_STYLES.map(({ style, label }): MenuItem => ({ label, icon: STYLE_ICONS[style], checked: context.renderStyle === style, action: () => actions.style(style) })),
      separator,
      { label: "Undo", icon: "undo", shortcut: "Ctrl+Z", disabled: !context.canUndo || context.busy, action: actions.undo },
      { label: "Redo", icon: "redo", shortcut: "Ctrl+Y", disabled: !context.canRedo || context.busy, action: actions.redo },
    ],
  ];
}
