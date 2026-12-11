// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { FakeStorage } from "./fakeIndexedDb";
import { reloadedVisit } from "./visit";

describe("reloadedVisit", () => {
  it("tells a first load from a reload of the same tab", () => {
    const storage = new FakeStorage();
    expect(reloadedVisit(storage)).toBe(false);
    expect(reloadedVisit(storage)).toBe(true);
    expect(reloadedVisit(new FakeStorage())).toBe(false);
  });

  it("takes a new start of the desktop program as a new visit even if its storage was kept", () => {
    const storage = new FakeStorage();
    expect(reloadedVisit(storage, "a1")).toBe(false);
    expect(reloadedVisit(storage, "a1")).toBe(true);
    expect(reloadedVisit(storage, "b2")).toBe(false);
  });

  it("starts anew without storage", () => {
    expect(reloadedVisit(undefined)).toBe(false);
    const refusing = new FakeStorage();
    refusing.getItem = () => {
      throw new Error("blocked");
    };
    expect(reloadedVisit(refusing)).toBe(false);
  });
});
