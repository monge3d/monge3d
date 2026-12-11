// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { PANEL_ALIASES, THEMES, type Theme } from "./theme";

type Rgb = [number, number, number];

function parse(value: string): { rgb: Rgb; alpha: number } {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  if (hex) return { rgb: [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)], alpha: 1 };
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(value);
  if (!rgb) throw new Error(`not a colour: ${value}`);
  return { rgb: [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])], alpha: Number(rgb[4]) };
}

function over(top: string, base: string): Rgb {
  const { rgb, alpha } = parse(top);
  const under = parse(base).rgb;
  return rgb.map((channel, index) => channel * alpha + under[index]! * (1 - alpha)) as Rgb;
}

// Relative luminance and contrast ratio as WCAG 2.1 defines them (w3.org/TR/WCAG21, "relative luminance", "contrast ratio").
function luminance([r, g, b]: Rgb): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

describe("panel colours", () => {
  it("are the roles of each theme's dialog palette", () => {
    for (const theme of Object.values(THEMES) as Theme[]) {
      for (const [alias, role] of Object.entries(PANEL_ALIASES)) expect(theme.ui[alias as keyof typeof PANEL_ALIASES]).toBe(theme.ui[role]);
    }
  });

  it("keep text, dim text and the accent at 4.5:1 on every panel surface", () => {
    for (const [name, theme] of Object.entries(THEMES) as [string, Theme][]) {
      const ui = theme.ui;
      const surfaces: Record<string, Rgb> = {
        panel: parse(ui.panel).rgb,
        chrome: parse(ui.chrome).rgb,
        "chrome-strong": parse(ui["chrome-strong"]).rgb,
        field: parse(ui.field).rgb,
        hover: parse(ui.hover).rgb,
        active: over(ui.active, ui.panel),
      };
      for (const ink of ["text", "text-dim", "accent"] as const) {
        for (const [surface, colour] of Object.entries(surfaces)) {
          expect(contrast(parse(ui[ink]).rgb, colour), `${name}: ${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("draw a scroll bar thumb at 3:1 or more on the panel surfaces, hovered included", () => {
    for (const [name, theme] of Object.entries(THEMES) as [string, Theme][]) {
      const ui = theme.ui;
      for (const surface of ["panel", "chrome", "chrome-strong"] as const) {
        for (const thumb of ["scroll-thumb", "scroll-thumb-hover"] as const) {
          expect(contrast(over(ui[thumb], ui[surface]), parse(ui[surface]).rgb), `${name}: ${thumb} on ${surface}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it("share the radii of the dialogs with rows, buttons and fields", () => {
    for (const theme of Object.values(THEMES) as Theme[]) {
      expect(theme.ui["radius-button"]).toBe("7px");
      expect(theme.ui["radius-field"]).toBe("6px");
      expect(theme.ui["radius-row"]).toBe("6px");
      expect(theme.ui["radius-menu"]).toBe("10px");
    }
  });
});
