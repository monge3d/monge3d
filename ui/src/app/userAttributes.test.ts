// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { attributeRows, attributesChanged, attributesOf } from "./userAttributes";

describe("attributes of the user", () => {
  it("lists the stored attributes by title with their type", () => {
    expect(attributeRows({ Weight: 2.5, Count: 3, Purchased: false, Supplier: "ACME" })).toEqual([
      { title: "Count", type: "integer", value: "3" },
      { title: "Purchased", type: "boolean", value: "false" },
      { title: "Supplier", type: "string", value: "ACME" },
      { title: "Weight", type: "number", value: "2.5" },
    ]);
  });
  it("reads the rows back, refusing what cannot be stored", () => {
    expect(attributesOf([{ title: " Supplier ", type: "string", value: "ACME" }, { title: "Count", type: "integer", value: " 4 " }, { title: "On", type: "boolean", value: "true" }])).toEqual({ attributes: { Supplier: "ACME", Count: 4, On: true } });
    expect(attributesOf([{ title: "", type: "string", value: "x" }])).toEqual({ problem: "Enter a title for each attribute" });
    expect(attributesOf([{ title: "Count", type: "integer", value: "2.5" }])).toEqual({ problem: "Count: enter an integer" });
    expect(attributesOf([{ title: "Mass", type: "number", value: "" }])).toEqual({ problem: "Mass: enter a number" });
    expect(attributesOf([{ title: "A", type: "string", value: "1" }, { title: "A ", type: "string", value: "2" }])).toEqual({ problem: "Two attributes titled A" });
  });
  it("tells whether the rows change what is stored", () => {
    const stored = { Count: 3, Supplier: "ACME" };
    expect(attributesChanged(attributeRows(stored), stored)).toBe(false);
    expect(attributesChanged([...attributeRows(stored), { title: "New", type: "string", value: "" }], stored)).toBe(true);
    expect(attributesChanged([], undefined)).toBe(false);
  });
});
