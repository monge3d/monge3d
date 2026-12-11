// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { buildIndex, buildPage, localIndex, searchHelp, shotOf, shownAnchor } from "./search";

const index = buildIndex(
  [
    { id: "commands/edge-blend", source: "---\ntitle: Edge Blend\ncommand: edge-blend\n---\n# Edge Blend\n\nRounds the edges of a body with a radius.\n\n## Edge\n\nPick the edges to blend.\n" },
    { id: "commands/chamfer", source: "---\ntitle: Chamfer\ncommand: chamfer\n---\n# Chamfer\n\nBevels edges. Unlike a blend, the face is flat.\n" },
    { id: "getting-started/first-part", source: "---\ntitle: Your first part\n---\n# Your first part\n\nSketch, extrude, then blend the edges: blend, blend and blend again with Edge Blend.\n" },
    { id: "commands/hole", source: "---\ntitle: Hole\ncommand: hole\n---\n# Hole\n\nDrills at the points of a sketch.\n" },
  ],
  ["shots/b.png", "shots/a.png"],
);

describe("help search", () => {
  it("counts the words of a page and keeps the headings apart", () => {
    const page = buildPage("commands/x", "# X\n\n## Limits\n\nUntil next, until selected.\n");
    expect(page.title).toBe("X");
    expect(page.terms.until).toBe(2);
    expect(page.headings).toEqual(["limits"]);
    expect(index.shots).toEqual(["shots/a.png", "shots/b.png"]);
  });

  it("ranks the page titled by the word first, then the pages that use it most", () => {
    const hits = searchHelp(index, "blend");
    expect(hits.map((hit) => hit.page.id)).toEqual(["commands/edge-blend", "getting-started/first-part", "commands/chamfer"]);
    expect(hits[0]!.quote).toBe("Pick the edges to blend.");
  });

  it("matches the word being typed as a prefix, and needs every word", () => {
    expect(searchHelp(index, "ble").map((hit) => hit.page.id)).toContain("commands/edge-blend");
    expect(searchHelp(index, "drill")[0]!.page.id).toBe("commands/hole");
    expect(searchHelp(index, "blend drills")).toEqual([]);
    expect(searchHelp(index, "  ")).toEqual([]);
  });

  it("finds a page by its command id", () => {
    expect(searchHelp(index, "edge")[0]!.page.id).toBe("commands/edge-blend");
  });

  it("reads a page in the language of the interface where it is written, in English otherwise", () => {
    const both = buildIndex(
      [
        { id: "commands/chamfer", source: "# Chamfer\n\nBevels edges.\n" },
        { id: "commands/hole", source: "# Hole\n\nDrills at the points of a sketch.\n" },
      ],
      ["shots/hole/a.png", "shots/chamfer/a.png", "shots/chamfer/a.fr.png"],
      [{ id: "commands/chamfer", language: "fr", source: "---\ntitle: Chamfer\n---\n# Chanfrein\n\nBiseaute les arêtes sélectionnées.\n" }],
    );
    const french = localIndex(both, "fr");
    expect(french.pages.map((page) => page.title)).toEqual(["Chanfrein", "Hole"]);
    expect(localIndex(both, "fr")).toBe(french);
    expect(localIndex(both, "en").pages.map((page) => page.title)).toEqual(["Chamfer", "Hole"]);
    expect(localIndex(both, "de")).toBe(both);
    expect(searchHelp(french, "chanfrein")[0]!.page.id).toBe("commands/chamfer");
    expect(searchHelp(french, "selectionnees")[0]!.page.id).toBe("commands/chamfer");
    expect(searchHelp(french, "arêtes")[0]!.page.id).toBe("commands/chamfer");
    expect(searchHelp(french, "drills")[0]!.page.id).toBe("commands/hole");
    expect(searchHelp(french, "bevels")).toEqual([]);
    expect(shotOf(french, "shots/chamfer/a.png", "fr")).toBe("shots/chamfer/a.fr.png");
    expect(shotOf(french, "shots/hole/a.png", "fr")).toBe("shots/hole/a.png");
    expect(shotOf(both, "shots/chamfer/a.png", "en")).toBe("shots/chamfer/a.png");
    expect(shotOf(both, "shots/none.png", "fr")).toBeNull();
  });

  it("takes a link to an English heading to the heading at the same place of the page shown in French", () => {
    const both = buildIndex(
      [
        { id: "commands/tab", source: "# Tab\n\n## Tab\n\na\n\n## Flange\n\nb\n\n## Preview\n\nc\n" },
        { id: "commands/bend", source: "# Bend\n\n## Bend Line\n\na\n\n## Settings\n\nb\n" },
        { id: "commands/hole", source: "# Hole\n\n## Type\n\na\n" },
      ],
      [],
      [
        { id: "commands/tab", language: "fr", source: "# Patte\n\n## Patte\n\na\n\n## Tombé\n\nb\n\n## Aperçu\n\nc\n" },
        { id: "commands/bend", language: "fr", source: "# Pli\n\n## Ligne de pli\n\na\n" },
      ],
    );
    const french = localIndex(both, "fr");
    expect(shownAnchor(both, french, "commands/tab", "flange")).toBe("tomb");
    expect(shownAnchor(both, french, "commands/tab", "preview")).toBe("aper-u");
    expect(shownAnchor(both, french, "commands/tab", "tomb")).toBe("tomb");
    expect(shownAnchor(both, french, "commands/bend", "settings")).toBe("settings");
    expect(shownAnchor(both, french, "commands/hole", "type")).toBe("type");
    expect(shownAnchor(both, both, "commands/tab", "flange")).toBe("flange");
  });
});
