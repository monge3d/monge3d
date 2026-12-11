// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { Feature } from "../engine/types";

describe("a value typed in the Details panel", () => {
  let app: typeof import("./controller");
  let store: typeof import("./store").store;
  beforeAll(async () => {
    const noop = () => {};
    vi.stubGlobal("window", { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }), location: { search: "", href: "" }, innerWidth: 1000, innerHeight: 800 });
    app = await import("./controller");
    store = (await import("./store")).store;
  });
  afterAll(() => vi.unstubAllGlobals());

  it("refuses a name that is no expression, naming the parameter as the panel does", async () => {
    const block = { id: 1, type: "block", params: { origin: [0, 0, 0], dx: 100, dy: 10, dz: 20 }, suppressed: false, error: "", info: {}, inactive: false, dependsOn: [] } as unknown as Feature;
    const expressions = ["dx", "dy", "dz"].map((parameter, index) => ({ name: `p${index}`, formula: "20", value: 20, unit: "mm", error: "", owner: 1, parameter, usedBy: { expressions: [], features: [1] } }));
    store.set({ doc: 1, alert: null, document: { features: [block], expressions, current: 1 } as never });
    await app.setFeatureValue(1, "dz", "thikness");
    expect(store.get().alert).toMatch(/^Height \(ZC\): "thikness" is neither a number nor an expression of the part/);
  });
});
