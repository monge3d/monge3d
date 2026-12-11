// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import fr from "../i18n/fr.json";
import { LABEL_LINE, labelLines, ONE_LINE, tooltipNaming } from "./ribbonLabel";
import ribbonSource from "./Ribbon.tsx?raw";

/** The labels the ribbon writes as literals, in English and in French. */
const english = [...new Set([...ribbonSource.matchAll(/\blabel="([^"]+)"/g)].map((match) => match[1]!))];
const french = english.map((label) => (fr as Record<string, string>)[label] ?? label);

describe("a ribbon label", () => {
  it("takes two lines at most, broken between words, every word kept whole and in order", () => {
    for (const label of [...english, ...french]) {
      const lines = labelLines(label);
      expect(lines.length, label).toBeLessThanOrEqual(2);
      expect(lines.join(" "), label).toBe(label.trim().split(/\s+/).join(" "));
    }
  });

  it("breaks where the longer line is shortest", () => {
    expect(labelLines("Enregistrer la pièce de travail seulement")).toEqual(["Enregistrer la pièce", "de travail seulement"]);
    expect(labelLines("Make Work Part")).toEqual(["Make Work", "Part"]);
    expect(labelLines("Créer des relations persistantes", 0)).toEqual(["Créer des relations", "persistantes"]);
  });

  it("stays on one line when short, or a single word", () => {
    expect(labelLines("Extrude")).toEqual(["Extrude"]);
    expect(labelLines("Fit All")).toEqual(["Fit All"]);
    expect(labelLines("x".repeat(ONE_LINE + 5))).toEqual(["x".repeat(ONE_LINE + 5)]);
    expect(labelLines("Save As", Infinity)).toEqual(["Save As"]);
  });

  it("draws each line on one line, clipped by its button with an ellipsis", () => {
    for (const rule of ["whitespace-nowrap", "overflow-hidden", "text-ellipsis", "max-w-full"]) expect(LABEL_LINE.split(" ")).toContain(rule);
  });

  it("is drawn by `Label` on every button of the ribbon and on a collapsed group", () => {
    expect(ribbonSource).not.toMatch(/<span[^>]*>\{t\((?:text \?\? label|title)\)\}<\/span>/);
    expect(ribbonSource.match(/<Label text=\{/g)?.length).toBe(2);
    expect(ribbonSource).toMatch(/data-label-line className=\{LABEL_LINE\}/);
  });

  it("is named in full by the tooltip once clipped", () => {
    expect(tooltipNaming("Recently Opened Parts", "Récents", true)).toBe("Récents\nRecently Opened Parts");
    expect(tooltipNaming("Recently Opened Parts", "Récents", false)).toBe("Recently Opened Parts");
    expect(tooltipNaming("Edge Blend: rounds edges", "Edge Blend", true)).toBe("Edge Blend: rounds edges");
  });
});
