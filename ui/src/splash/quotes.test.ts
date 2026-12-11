// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { pickQuote, QUOTES, splashLanguage } from "./quotes";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
}

const throwing = new Proxy(memoryStorage(), {
  get() {
    throw new Error("storage refused");
  },
});

describe("startup quotes", () => {
  it("every entry has a quote, a source and a translation into each interface language it is not written in", () => {
    expect(QUOTES.length).toBeGreaterThanOrEqual(20);
    expect(QUOTES[0]?.source).toMatch(/^Gaspard Monge/);
    for (const quote of QUOTES) {
      expect(quote.text.trim()).not.toBe("");
      expect(quote.source.trim()).toMatch(/\d+( BC)?$/);
      expect(quote.lang).toMatch(/^[a-z]{2,3}$/);
      for (const shown of ["en", "fr"] as const) {
        if (quote.lang !== shown) expect(quote.translation[shown]?.trim(), `${quote.source} into ${shown}`).toBeTruthy();
      }
      expect(`${quote.text}${quote.source}${Object.values(quote.translation).join("")}`).not.toMatch(/\u2014/);
    }
  });

  it("never shows the quote of the previous start again, whatever the draw", () => {
    const storage = memoryStorage();
    let previous = pickQuote(storage, () => 0);
    for (let k = 0; k < 200; k++) {
      const next = pickQuote(storage, () => ((k * 0.37) % 1) * 0.999999);
      expect(next).not.toBe(previous);
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThan(QUOTES.length);
      previous = next;
    }
    for (const last of [0, QUOTES.length - 1]) {
      storage.setItem("monge3d.splashQuote", String(last));
      for (const draw of [0, 0.5, 0.999999]) {
        storage.setItem("monge3d.splashQuote", String(last));
        expect(pickQuote(storage, () => draw)).not.toBe(last);
      }
    }
  });

  it("reaches every quote", () => {
    const seen = new Set<number>();
    for (let k = 0; k < QUOTES.length * 4; k++) seen.add(pickQuote(memoryStorage(), () => k / (QUOTES.length * 4)));
    expect(seen.size).toBe(QUOTES.length);
  });

  it("picks a valid quote when storage throws, is absent or holds garbage", () => {
    for (const storage of [throwing, undefined]) {
      const index = pickQuote(storage, () => 0.5);
      expect(Number.isInteger(index) && index >= 0 && index < QUOTES.length).toBe(true);
    }
    const garbage = memoryStorage();
    garbage.setItem("monge3d.splashQuote", "999");
    expect(pickQuote(garbage, () => 0.999999)).toBe(QUOTES.length - 1);
    expect(pickQuote(memoryStorage(), () => 0.5, 1)).toBe(0);
  });

  it("follows the saved language, else the system's", () => {
    const storage = memoryStorage();
    expect(splashLanguage(storage, ["fr-FR"])).toBe("fr");
    storage.setItem("monge3d.preferences", JSON.stringify({ language: "en" }));
    expect(splashLanguage(storage, ["fr-FR"])).toBe("en");
    storage.setItem("monge3d.preferences", "{not json");
    expect(splashLanguage(storage, ["en-GB"])).toBe("en");
    expect(splashLanguage(throwing, ["fr"])).toBe("fr");
  });
});
