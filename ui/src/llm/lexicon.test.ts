// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { lexiconText, TRADE_TERMS, tradeNote, tradeTerms } from "./lexicon";

const ids = (request: string) => tradeTerms(request).map((each) => each.id);

describe("the workshop terms of a request", () => {
  it("are found in French and English, with or without accents", () => {
    expect(ids("fais une plaque 100 x 80 avec 4 perçages M6 centrés à 30x30 et chanfreins 2mm sur les 4 coins")).toEqual(["metric", "corners", "blends", "centred"]);
    expect(ids("a plate with four M6 tapped holes and its corners rounded R5")).toEqual(["metric", "corners", "blends"]);
    expect(ids("deux lamages pour vis M8")).toEqual(["metric", "counterbore"]);
    expect(ids("un trou fraisé pour une vis à tête fraisée")).toEqual(["countersink"]);
    expect(ids("un alésage débouchant Ø12 H7")).toEqual(["depth", "fit"]);
    expect(ids("a blind hole 10 deep")).toEqual(["depth"]);
    expect(ids("un trou taraudé M6 débouchant avec chanfreins d'entrée et de sortie")).toEqual(["metric", "blends", "holeChamfer", "depth"]);
    expect(ids("arrondis les angles vifs du dessus")).toEqual(["corners", "blends"]);
    expect(ids("make a block 40 by 30")).toEqual([]);
  });

  it("follow the request with their meaning and the one line asked of the model, or nothing", () => {
    expect(tradeNote("make a block")).toBeNull();
    const note = tradeNote("4 trous M6 aux 4 coins") ?? "";
    expect(note.split("\n")[0]).toBe("Workshop terms in this request:");
    expect(note).toContain('type: "threaded", size: "M6"');
    expect(note).toContain('findEdges({ direction: "thickness" })');
    expect(note.split("\n").at(-1)).toMatch(/^Start your answer with one line saying how you read the request/);
  });

  it("state no value of a standard: sizes are designations the engine reads in its tables", () => {
    for (const term of TRADE_TERMS) {
      expect(term.text, term.id).not.toMatch(/\d[.,]\d/);
      expect(term.text, term.id).not.toMatch(/\b(diameter|depth): \d/);
    }
    expect(lexiconText()).toContain(TRADE_TERMS[0]?.text);
  });
});
