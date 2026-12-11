// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from "vitest";

import { setLanguage, t } from "../i18n/i18n";
import { ICON_NAMES } from "./icons";
import { NAVIGATOR_TABS } from "./navigatorTabs";
import assemblySource from "./Assembly.tsx?raw";

afterEach(() => setLanguage("en"));

describe("the tabs of the left bar", () => {
  it("each have an icon of the set, and no two share one", () => {
    for (const tab of NAVIGATOR_TABS) expect(ICON_NAMES, tab.label).toContain(tab.icon);
    expect(new Set(NAVIGATOR_TABS.map((tab) => tab.icon)).size).toBe(NAVIGATOR_TABS.length);
  });

  it("each have a full name in English and a different one in French, for the tooltip and the accessible name", () => {
    for (const tab of NAVIGATOR_TABS) {
      setLanguage("en");
      expect(t(tab.label), tab.label).toBe(tab.label);
      setLanguage("fr");
      expect(t(tab.label), tab.label).not.toBe(tab.label);
    }
    setLanguage("fr");
    expect(t("Reuse Library")).toBe("Bibliothèque de réutilisation");
    expect(t("Part Navigator")).toBe("Navigateur de pièce");
  });

  it("show no text label: the name is hidden text beside the icon, never drawn", () => {
    const button = assemblySource.slice(assemblySource.indexOf("const tabButton"), assemblySource.indexOf("const open ="));
    expect(button).toContain("<Icon name={icon}");
    expect(button).toContain('className="sr-only"');
    expect(button).toContain("title={t(label)}");
    expect(button).not.toMatch(/@@navigator tab/);
  });
});
