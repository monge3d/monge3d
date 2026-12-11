// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { newPartWorkbench, noPartWorkbench } from "./workbench";

describe("workbench of no part", () => {
  it("is Modeling's Home tab, the default style, no Ray Traced, no modal tool", () => {
    expect(noPartWorkbench()).toEqual({ tab: "home", pmiApplication: false, sheetMetalApplication: false, renderStyle: "shadedEdges", rayTraced: false, ribbonPeek: false, newFile: null });
  });
});

describe("workbench of a new part", () => {
  it("leaves every application tab for Home", () => {
    for (const tab of ["pmi", "sheetMetal", "simulation", "simResults"] as const) expect(newPartWorkbench({ tab }).tab).toBe("home");
  });

  it("keeps an ordinary tab and switches the applications off", () => {
    expect(newPartWorkbench({ tab: "view" })).toEqual({ tab: "view", pmiApplication: false, sheetMetalApplication: false });
  });
});
