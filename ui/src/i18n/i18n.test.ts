// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from "vitest";

import { setLanguage, systemLanguage, t, tm } from "./i18n";
import frLabels from "./fr.json";
import frMessages from "./fr-messages.json";

afterEach(() => setLanguage("en"));

describe("the language of the interface", () => {
  it("follows the first French or English locale of the system, English otherwise", () => {
    expect(systemLanguage(["fr-CA", "en-US"])).toBe("fr");
    expect(systemLanguage(["de-DE", "en-GB"])).toBe("en");
    expect(systemLanguage(["de-DE"])).toBe("en");
    expect(systemLanguage([])).toBe("en");
  });

  it("shows the English text itself in English, and for a text the catalogue lacks", () => {
    setLanguage("en");
    expect(t("Extrude")).toBe("Extrude");
    setLanguage("fr");
    expect(t("Not a label anyone wrote")).toBe("Not a label anyone wrote");
  });

  it("translates a label in a context of its own apart from the same word elsewhere, and shows it without the context in English", () => {
    setLanguage("fr");
    expect(t("Blend@@colors")).toBe("Dégradé");
    expect(t("Blend")).not.toBe("Dégradé");
    expect(t("Unwritten@@nowhere")).toBe("Unwritten");
    setLanguage("en");
    expect(t("Stepped@@colors")).toBe("Stepped");
  });

  it("fills named values", () => {
    setLanguage("fr");
    expect(t("{tab}: double-click to minimize the ribbon", { tab: "Accueil" })).toBe(frLabels["{tab}: double-click to minimize the ribbon"].replace("{tab}", "Accueil"));
  });
});

describe("a message translated by its catalogue", () => {
  it("matches its placeholders and translates what fills them", () => {
    setLanguage("fr");
    const key = "Feature Group {} created";
    expect(tm("Feature Group Holes created")).toBe((frMessages as Record<string, string>)[key]!.replace("{}", "Holes"));
  });

  it("is split at its colon when only its parts are known, French typography kept", () => {
    setLanguage("fr");
    expect(tm("Applies after a restart: Applies after a restart")).toBe(`${frMessages["Applies after a restart"]}\u00a0: ${frMessages["Applies after a restart"]}`);
  });

  it("translates the type of a numbered feature it names, keeping the number", () => {
    setLanguage("fr");
    expect(tm("Body (1) has no parameters to edit")).toBe((frMessages as Record<string, string>)["{} has no parameters to edit"]!.replace("{}", "Corps (1)"));
  });

  it("stays in English when nothing matches", () => {
    setLanguage("fr");
    expect(tm("zzz qqq")).toBe("zzz qqq");
  });
});

describe("the French catalogues", () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w*)\}/g)].map((match) => match[1]);
  // In a message only `{}` and `{1}` are placeholders: the engine writes `{body}` and the like as plain text.
  const filled = (text: string) => [...text.matchAll(/\{(\d*)\}/g)].map((match) => match[1]);
  it("keep every placeholder of the English", () => {
    for (const [english, french] of Object.entries(frLabels)) expect(placeholders(french).sort(), english).toEqual(placeholders(english).sort());
    for (const [english, french] of Object.entries(frMessages)) {
      const count = filled(english).length;
      const into = filled(french);
      // Numbered placeholders may repeat, as a plural ending in French marks both the noun and its participle.
      if (into.some((name) => name !== "")) expect([...new Set(into.map(Number))].sort((a, b) => a - b), english).toEqual(Array.from({ length: count }, (_, index) => index + 1));
      else expect(into.length, english).toBe(count);
    }
  });

  it("give no empty translation and never name another CAD product", () => {
    for (const [english, french] of [...Object.entries(frLabels), ...Object.entries(frMessages)]) {
      expect(french.trim(), english).not.toBe("");
      expect(french, english).not.toMatch(/\bNX\b|SolidWorks|CATIA/);
    }
  });

  it("translates every hover text of a viewport handle", () => {
    setLanguage("fr");
    for (const text of ["Vector", "Vector: double-click to reverse it", "Instance point: click to suppress or unsuppress this instance", "Radius handle: drag to change the radius", "Distance handle: drag to change the distance, double-click to reverse it", "Angle handle: drag to change the angle", "CSYS arrow: drag to move the CSYS along this axis", "WCS ball: drag to turn the WCS about this axis, or click it and type the angle", "WCS arrow: drag to move the WCS along this axis, click it then an edge or a face to align it, double-click to reverse it", "Limit handle: drag to change the angle", "Limit handle: drag to change the distance"]) {
      expect(tm(text), text).not.toBe(text);
    }
  });
});
