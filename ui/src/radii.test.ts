// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob<string>(["./**/*.{ts,tsx}", "!./**/*.test.{ts,tsx}", "!./llm/**", "!./macro/**", "!./sketch/**", "!./i18n/**"], { query: "?raw", import: "default", eager: true });
const STYLES = import.meta.glob<string>("./index.css", { query: "?raw", import: "default", eager: true });

const SIDE = "(?:-(?:t|b|l|r|s|e|tl|tr|bl|br))?";
const TAILWIND = new RegExp(`(?<![\\w-])rounded${SIDE}(?:-(?:sm|md|lg|xl|2xl|3xl)(?![\\w-])|-\\[\\d+px|(?=["'\`])|(?= [a-z]+[-\\[:]))`);
const INLINE = /borderRadius: *(?:\d|"\d+px)/;
const CSS = /border-radius: *(\d+)px/;

describe("corner radii", () => {
  it("come from the radius tokens", () => {
    const found: string[] = [];
    for (const [file, text] of Object.entries(SOURCES)) {
      text.split("\n").forEach((line, index) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (TAILWIND.test(line) || INLINE.test(line)) found.push(`${file}:${index + 1}`);
      });
    }
    for (const [file, text] of Object.entries(STYLES)) {
      text.split("\n").forEach((line, index) => {
        const px = CSS.exec(line);
        if (px && Number(px[1]) < 999) found.push(`${file}:${index + 1}`);
      });
    }
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
    expect(Object.keys(STYLES)).toEqual(["./index.css"]);
    expect(found).toEqual([]);
  });
});
