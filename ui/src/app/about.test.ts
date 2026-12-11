// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { ABOUT_LINKS, ABOUT_WARRANTY } from "./about";
import frLabels from "../i18n/fr.json";

describe("the About dialog", () => {
  it("offers the source code over https", () => {
    expect(ABOUT_LINKS.find((link) => link.label === "Source code")?.url).toBe("https://monge3d.org/source");
    for (const link of ABOUT_LINKS) expect(link.url).toMatch(/^https:\/\/monge3d\.org(\/|$)/);
  });

  it("has a French text for every label it shows", () => {
    const known = frLabels as Record<string, string>;
    for (const text of ["About Monge3D", "Author", "Licence", "Website", "Source code", "Version", ABOUT_WARRANTY]) expect(known[text], text).toBeTruthy();
  });
});
