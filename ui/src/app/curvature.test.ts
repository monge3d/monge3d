// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ saves: [] as (() => void)[] }));

vi.mock("./controller", () => ({
  activeViewport: () => null,
  engine: { saveAnalysis: async () => undefined, measureCurvature: async () => ({}) },
  changeViews: (change: (doc: number) => Promise<void>) =>
    new Promise<boolean>((resolve) => h.saves.push(() => void change(1).then(() => resolve(true)))),
}));

import { curvatureState, followCurvature, setObjectVisible } from "./curvature";
import { store } from "./store";

const analysis = (name: string, visible: boolean) => ({ name, kind: "shade" as const, refs: [], settings: {}, visible });
const showPart = (a: boolean, b: boolean) => store.set({ document: { analyses: [analysis("A", a), analysis("B", b)] } as never });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const shown = () => Object.fromEntries(curvatureState().objects.map((each) => [each.name, each.visible]));

describe("showing and hiding analysis objects", () => {
  it("keeps a box as clicked while the part saved before it comes back, then follows the part again", async () => {
    store.set({ doc: 1 });
    showPart(true, true);
    followCurvature();
    await flush();
    expect(shown()).toEqual({ A: true, B: true });

    const hidingA = setObjectVisible("A", false);
    const hidingB = setObjectVisible("B", false);
    showPart(false, true);
    await flush();
    expect(shown()).toEqual({ A: false, B: false });

    for (const save of h.saves.splice(0)) save();
    await Promise.all([hidingA, hidingB]);
    showPart(false, true);
    await flush();
    expect(shown()).toEqual({ A: false, B: true });
  });
});
