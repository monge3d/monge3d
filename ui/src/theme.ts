// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** A colour as red, green, blue in 0..255. */
export type Rgb = readonly [number, number, number];

/**
 * Every colour of the application. The graphics colours are those of the standard
 * template, sampled from published figures where a figure shows them;
 * the reference modeler's help gives the pages.
 */
export interface Theme {
  graphics: {
    backgroundTop: Rgb;
    backgroundBottom: Rgb;
    sketchBackground: Rgb;
    body: Rgb;
    /** Sheet bodies, told apart from solids at a glance. */
    sheet: Rgb;
    edge: Rgb;
    preview: Rgb;
    preselection: Rgb;
    selection: Rgb;
    datum: Rgb;
    axisX: Rgb;
    axisY: Rgb;
    axisZ: Rgb;
    handle: Rgb;
    handleActive: Rgb;
    inactiveSketch: Rgb;
    sketchPlane: Rgb;
    curve: Rgb;
    curveFullyConstrained: Rgb;
    curveOverConstrained: Rgb;
    curveConflicting: Rgb;
    referenceCurve: Rgb;
    /** A curve projected from the model, which the sketch holds where the model puts it. */
    projectedCurve: Rgb;
    /** A projected curve whose object is gone, kept where it was, as a retained annotation is. */
    lostProjection: Rgb;
    /** The shading of closed regions, drawn translucent under the curves. */
    sketchRegion: Rgb;
    sketchPoint: Rgb;
    dimension: Rgb;
    referenceDimension: Rgb;
    /** A retained PMI: one of its references gone, drawn as it was last laid out. */
    retainedPmi: Rgb;
    constraintGlyph: Rgb;
    /** Monge3D draws persistent relations slightly darker than found ones, and relaxed ones magenta. */
    foundRelation: Rgb;
    relaxedRelation: Rgb;
    rubber: Rgb;
    helper: Rgb;
    snapGlyph: Rgb;
  };
  /**
   * Colours of the panels, as CSS values, published as custom properties of the same names. The
   * dialogs add their own surfaces, accent, radii and lettering (decision 151): each theme's palette
   * of that look, which the other panels take too, so it names roles, not dialogs alone.
   * `copper` is the accent of that palette, copper in the dark and light themes only. Text,
   * `muted`, `dim` and `copper` keep 4.5:1 on `dialog`, `surface`, `chip` and `dialog-footer`, and
   * `copper-ink` on `copper`. Each `PanelAlias` is the role of the palette it stands for.
   */
  ui: Record<
    | "chrome"
    | "chrome-strong"
    | "panel"
    | "border"
    | "text"
    | "text-dim"
    | "hover"
    | "active"
    | "ok"
    | "required"
    | "error"
    | "row-selected"
    | "row-preselected"
    | "row-parent"
    | "row-child"
    | "row-inactive"
    | "rollback"
    | "field"
    | "accent"
    | "dialog"
    | "dialog-border"
    | "dialog-shadow"
    | "dialog-footer"
    | "surface"
    | "inset"
    | "hairline"
    | "chip"
    | "chip-hover"
    | "dim"
    | "muted"
    | "copper"
    | "copper-ink"
    | "copper-soft"
    | "copper-tint"
    | "copper-halo"
    | "radius-dialog"
    | "radius-group"
    | "radius-field"
    | "radius-button"
    | "radius-row"
    | "radius-menu"
    | "row-inset"
    | "scroll-thumb"
    | "scroll-thumb-hover"
    | "font-ui"
    | "font-mono",
    string
  >;
}

export type PanelAlias = "chrome" | "chrome-strong" | "panel" | "border" | "text-dim" | "hover" | "active" | "field" | "accent";

export const PANEL_ALIASES: Record<PanelAlias, Exclude<keyof Theme["ui"], PanelAlias>> = {
  chrome: "dialog-footer",
  "chrome-strong": "surface",
  panel: "dialog",
  border: "hairline",
  "text-dim": "dim",
  hover: "chip",
  active: "copper-soft",
  field: "inset",
  accent: "copper",
};

/** The thumb of a scroll bar is `dim` made translucent, so it takes the colour of whatever panel it crosses. */
function thumb(dim: string, alpha: number): string {
  const channel = (at: number) => parseInt(dim.slice(at, at + 2), 16);
  return `rgb(${channel(1)} ${channel(3)} ${channel(5)} / ${alpha})`;
}

function palette(ui: Omit<Theme["ui"], PanelAlias | "scroll-thumb" | "scroll-thumb-hover">): Theme["ui"] {
  const aliases = Object.fromEntries(Object.entries(PANEL_ALIASES).map(([alias, role]) => [alias, (ui as Record<string, string>)[role]]));
  return { ...ui, ...aliases, "scroll-thumb": thumb(ui.dim, 0.75), "scroll-thumb-hover": thumb(ui.dim, 0.95) } as Theme["ui"];
}

export const lightTheme: Theme = {
  graphics: {
    backgroundTop: [181, 183, 185],
    backgroundBottom: [230, 232, 234],
    sketchBackground: [210, 212, 212],
    body: [179, 200, 206],
    sheet: [214, 196, 150],
    edge: [40, 42, 46],
    preview: [193, 216, 222],
    preselection: [255, 0, 255],
    selection: [246, 160, 73],
    datum: [138, 92, 92],
    axisX: [214, 40, 40],
    axisY: [30, 150, 50],
    axisZ: [40, 90, 220],
    handle: [222, 170, 40],
    handleActive: [40, 110, 230],
    inactiveSketch: [64, 96, 248],
    sketchPlane: [120, 160, 240],
    curve: [0, 148, 108],
    curveFullyConstrained: [24, 28, 32],
    curveOverConstrained: [220, 30, 30],
    curveConflicting: [235, 200, 0],
    referenceCurve: [110, 114, 120],
    projectedCurve: [176, 92, 28],
    lostProjection: [196, 40, 40],
    sketchRegion: [0, 148, 108],
    sketchPoint: [48, 80, 200],
    dimension: [48, 100, 204],
    referenceDimension: [120, 124, 130],
    retainedPmi: [196, 40, 40],
    constraintGlyph: [36, 84, 200],
    foundRelation: [104, 150, 236],
    relaxedRelation: [204, 0, 204],
    rubber: [0, 148, 108],
    helper: [70, 74, 80],
    snapGlyph: [20, 20, 20],
  },
  ui: palette({
    text: "#1c2430",
    ok: "#2c9a4b",
    required: "#d23a34",
    error: "#b3261e",
    "row-selected": "rgb(246 160 73 / 0.55)",
    "row-preselected": "rgb(255 0 255 / 0.18)",
    "row-parent": "rgb(70 175 100 / 0.11)",
    "row-child": "rgb(70 140 230 / 0.11)",
    "row-inactive": "rgb(93 104 117 / 0.12)",
    rollback: "#2f6fd6",
    dialog: "#fcfbf9",
    "dialog-border": "rgb(60 50 40 / 0.14)",
    "dialog-shadow": "0 12px 32px rgb(50 40 30 / 0.16)",
    "dialog-footer": "#f4f2ef",
    surface: "#f3f1ee",
    inset: "#e9e6e1",
    hairline: "#e4e0da",
    chip: "#e7e3dd",
    "chip-hover": "#d9d4cc",
    dim: "#5f5a54",
    muted: "#423e39",
    copper: "#934c19",
    "copper-ink": "#ffffff",
    "copper-soft": "rgb(147 76 25 / 0.13)",
    "copper-tint": "rgb(147 76 25 / 0.06)",
    "copper-halo": "rgb(147 76 25 / 0.16)",
    "radius-menu": "10px",
    "radius-dialog": "12px",
    "radius-group": "8px",
    "radius-field": "6px",
    "radius-button": "7px",
    "radius-row": "6px",
    "row-inset": "6px",
    "font-ui": "'IBM Plex Sans', system-ui, sans-serif",
    "font-mono": "'IBM Plex Mono', ui-monospace, monospace",
  }),
};

/**
 * The dark theme. Preselection and selection keep magenta and orange; every class of object
 * keeps its own hue, lightened until it reads on the dark background.
 */
export const darkTheme: Theme = {
  graphics: {
    backgroundTop: [38, 44, 52],
    backgroundBottom: [82, 92, 104],
    sketchBackground: [52, 57, 64],
    body: [150, 172, 182],
    sheet: [190, 172, 128],
    edge: [14, 16, 20],
    preview: [176, 204, 214],
    preselection: [255, 0, 255],
    selection: [246, 160, 73],
    datum: [214, 160, 160],
    axisX: [240, 84, 84],
    axisY: [80, 210, 100],
    axisZ: [100, 150, 255],
    handle: [240, 190, 60],
    handleActive: [90, 160, 255],
    inactiveSketch: [120, 156, 255],
    sketchPlane: [96, 136, 216],
    curve: [60, 214, 180],
    curveFullyConstrained: [236, 240, 244],
    curveOverConstrained: [255, 84, 84],
    curveConflicting: [255, 214, 64],
    referenceCurve: [156, 162, 170],
    projectedCurve: [236, 150, 84],
    lostProjection: [255, 112, 112],
    sketchRegion: [60, 214, 180],
    sketchPoint: [130, 168, 255],
    dimension: [140, 184, 255],
    referenceDimension: [160, 166, 174],
    retainedPmi: [255, 112, 112],
    constraintGlyph: [176, 206, 255],
    foundRelation: [214, 230, 255],
    relaxedRelation: [255, 104, 255],
    rubber: [60, 214, 180],
    helper: [196, 202, 210],
    snapGlyph: [240, 240, 240],
  },
  ui: palette({
    text: "#e6eaf0",
    ok: "#4fc873",
    required: "#ff7a72",
    error: "#ff8d84",
    "row-selected": "rgb(246 160 73 / 0.45)",
    "row-preselected": "rgb(255 0 255 / 0.28)",
    "row-parent": "rgb(80 190 110 / 0.12)",
    "row-child": "rgb(90 150 245 / 0.13)",
    "row-inactive": "rgb(0 0 0 / 0.28)",
    rollback: "#5f9dff",
    dialog: "#1b1e23",
    "dialog-border": "rgb(255 255 255 / 0.07)",
    "dialog-shadow": "0 12px 32px rgb(0 0 0 / 0.45)",
    "dialog-footer": "#16191d",
    surface: "#23272e",
    inset: "#14171b",
    hairline: "#2a2f37",
    chip: "#2a2f37",
    "chip-hover": "#353b45",
    dim: "#9aa3ad",
    muted: "#c9ced4",
    copper: "#e0874a",
    "copper-ink": "#1b1e23",
    "copper-soft": "rgb(224 135 74 / 0.16)",
    "copper-tint": "rgb(224 135 74 / 0.08)",
    "copper-halo": "rgb(224 135 74 / 0.18)",
    "radius-menu": "10px",
    "radius-dialog": "12px",
    "radius-group": "8px",
    "radius-field": "6px",
    "radius-button": "7px",
    "radius-row": "6px",
    "row-inset": "6px",
    "font-ui": "'IBM Plex Sans', system-ui, sans-serif",
    "font-mono": "'IBM Plex Mono', ui-monospace, monospace",
  }),
};

/**
 * Prussian blue: the dark theme on the deep blue of a blueprint, its accents cyan. Selection and
 * preselection keep orange and magenta, which read on blue as on grey.
 */
export const blueprintTheme: Theme = {
  graphics: {
    ...darkTheme.graphics,
    backgroundTop: [14, 34, 62],
    backgroundBottom: [36, 74, 118],
    sketchBackground: [20, 44, 76],
    body: [168, 190, 204],
    edge: [8, 18, 34],
    datum: [230, 186, 150],
    sketchPlane: [90, 150, 220],
    curve: [96, 226, 230],
    sketchRegion: [96, 226, 230],
  },
  ui: palette({
    ...darkTheme.ui,
    text: "#e3edf7",
    "row-inactive": "rgb(0 0 0 / 0.3)",
    dialog: "#112034",
    "dialog-border": "rgb(160 200 240 / 0.12)",
    "dialog-footer": "#0d1a2b",
    surface: "#172a42",
    inset: "#0a1420",
    hairline: "#1f3552",
    chip: "#1f3552",
    "chip-hover": "#2a456a",
    dim: "#93a9c2",
    muted: "#c3d3e4",
    copper: "#6fd3e6",
    "copper-ink": "#0f1a29",
    "copper-soft": "rgb(111 211 230 / 0.16)",
    "copper-tint": "rgb(111 211 230 / 0.07)",
    "copper-halo": "rgb(111 211 230 / 0.2)",
  }),
};

/**
 * Drafting paper: the light theme warmed to the cream of tracing paper, its accent terracotta, the
 * graphics window shaded from warm grey to paper.
 */
export const paperTheme: Theme = {
  graphics: {
    ...lightTheme.graphics,
    backgroundTop: [196, 190, 178],
    backgroundBottom: [242, 238, 228],
    sketchBackground: [226, 220, 206],
    body: [184, 196, 190],
    edge: [52, 44, 36],
    datum: [150, 90, 70],
  },
  ui: palette({
    ...lightTheme.ui,
    text: "#2b241c",
    dialog: "#fbf8f2",
    "dialog-footer": "#f1ebe0",
    surface: "#f3eee4",
    inset: "#e9e1d3",
    hairline: "#e2d9c8",
    chip: "#e6dccb",
    "chip-hover": "#d8ccb7",
    dim: "#625850",
    muted: "#4a4035",
    "dialog-border": "rgb(70 50 30 / 0.14)",
    "dialog-shadow": "0 12px 32px rgb(60 40 20 / 0.18)",
    copper: "#8e4a2d",
    "copper-ink": "#ffffff",
    "copper-soft": "rgb(142 74 45 / 0.13)",
    "copper-tint": "rgb(142 74 45 / 0.06)",
    "copper-halo": "rgb(142 74 45 / 0.16)",
  }),
};

/** The shape of a navigator or list row: rounded and inset from the panel edge, in the tokens of every theme. */
export const ROW_SHAPE = "mx-[var(--row-inset)] rounded-[var(--radius-row)]";

export const THEMES = { dark: darkTheme, light: lightTheme, blueprint: blueprintTheme, paper: paperTheme } as const;
export type ThemeName = keyof typeof THEMES;

let current: Theme = darkTheme;

export function theme(): Theme {
  return current;
}

export function hex(colour: Rgb): number {
  return (colour[0] << 16) | (colour[1] << 8) | colour[2];
}

export function css(colour: Rgb, alpha = 1): string {
  return `rgb(${colour[0]} ${colour[1]} ${colour[2]} / ${alpha})`;
}

/** Publishes the theme as CSS custom properties on an element, usually the document root. */
export function applyTheme(root: HTMLElement, next: Theme = current): void {
  current = next;
  for (const [name, value] of Object.entries(next.ui)) root.style.setProperty(`--${name}`, value);
  for (const [name, value] of Object.entries(next.graphics)) root.style.setProperty(`--g-${name}`, css(value));
  root.style.colorScheme = next === lightTheme || next === paperTheme ? "light" : "dark";
}
