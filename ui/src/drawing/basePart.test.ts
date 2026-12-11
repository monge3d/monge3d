// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { baseChoices, baseViewSource, defaultBaseChoice } from "./basePart";

const parts = [{ doc: 1, name: "A", named: true }, { doc: 2, name: "B", named: true }, { doc: 3, name: "C", named: false }];
const component = (id: number, doc: number, name: string, loaded = true) => ({ id, doc, name, loaded });

describe("baseChoices", () => {
  it("lists the components first in their order, then the other loaded parts", () => {
    const list = baseChoices(parts, [component(7, 3, "C"), component(8, 2, "B")]);
    expect(list.map((choice) => choice.key)).toEqual(["c7", "c8", "p1"]);
  });
  it("lists two components of one part apart, and skips unloaded ones", () => {
    const list = baseChoices(parts, [component(1, 2, "B"), component(2, 2, "B_2"), component(3, 0, "gone", false)]);
    expect(list.map((choice) => [choice.key, choice.name])).toEqual([["c1", "B"], ["c2", "B_2"], ["p1", "A"], ["p3", "C"]]);
  });
});

describe("defaultBaseChoice", () => {
  const list = baseChoices(parts, [component(1, 2, "B")]);
  it("is the master, the first listed", () => {
    expect(defaultBaseChoice(list, null)).toBe("c1");
  });
  it("is the last choice when still listed", () => {
    expect(defaultBaseChoice(list, "p3")).toBe("p3");
    expect(defaultBaseChoice(list, "p9")).toBe("c1");
  });
  it("is nothing when no part is loaded", () => {
    expect(defaultBaseChoice([], null)).toBeNull();
  });
});

describe("baseViewSource", () => {
  const list = baseChoices(parts, [component(4, 2, "B")]);
  it("is the occurrence path of a component", () => {
    expect(baseViewSource(list[0]!)).toEqual([4]);
  });
  it("asks for the part to be added when it is no component", () => {
    expect(baseViewSource(list[1]!)).toBeNull();
  });
});
