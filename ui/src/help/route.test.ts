// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { commandHelpId, helpRoute } from "./route";
import { buildPage } from "./search";

const pages = [
  buildPage("index", "# Monge3D help\n"),
  buildPage("commands/extrude", "---\ncommand: extrude\n---\n# Extrude\n\n## Section\n\nx\n\n## Limits\n\ny\n"),
  buildPage("commands/sketch", "---\ncommand: [sketch, create-sketch, finish-sketch]\n---\n# Sketch\n\n## Sketch Plane\n\nz\n"),
  buildPage("commands/measure", "---\ncommand: [measure, measure-body]\n---\n# Measure\n"),
];

describe("F1 routing", () => {
  it("names commands as their labels do", () => {
    expect(commandHelpId("Edge Blend")).toBe("edge-blend");
    expect(commandHelpId("Add Component")).toBe("add-component");
  });

  it("opens the page of the dialog at the group that has focus", () => {
    expect(helpRoute({ dialog: { title: "Extrude", group: "Limits" } }, pages)).toEqual({ page: "commands/extrude", anchor: "limits" });
    expect(helpRoute({ dialog: { title: "Edit Extrude", group: "Section" } }, pages)).toEqual({ page: "commands/extrude", anchor: "section" });
    expect(helpRoute({ dialog: { title: "Create Sketch", group: "Sketch Plane" } }, pages)).toEqual({ page: "commands/sketch", anchor: "sketch-plane" });
    expect(helpRoute({ dialog: { title: "Measure Body" } }, pages)).toEqual({ page: "commands/measure" });
  });

  it("finds the group in a page written in French by the group's French label", () => {
    const french = [...pages.slice(0, 1), buildPage("commands/extrude", "---\ncommand: extrude\n---\n# Extruder\n\n## Section\n\nx\n\n## Paramètres\n\ny\n")];
    const heading = (group: string) => ({ Settings: "Paramètres", Section: "Section" })[group] ?? group;
    expect(helpRoute({ dialog: { title: "Extrude", group: "Settings" }, heading }, french)).toEqual({ page: "commands/extrude", anchor: "param-tres" });
    expect(helpRoute({ dialog: { title: "Edit Extrude", group: "Section" }, heading }, french)).toEqual({ page: "commands/extrude", anchor: "section" });
    expect(helpRoute({ dialog: { title: "Extrude", group: "Limits" }, heading }, french)).toEqual({ page: "commands/extrude" });
    expect(helpRoute({ dialog: { title: "Extrude", group: "Limits" }, heading }, pages)).toEqual({ page: "commands/extrude", anchor: "limits" });
  });

  it("opens the top of the page for a group it does not explain, and the dialog wins over the pointer", () => {
    expect(helpRoute({ dialog: { title: "Extrude", group: "Offset" }, hovered: "Hole" }, pages)).toEqual({ page: "commands/extrude" });
  });

  it("searches the index for a command without a page, with what it does when that is known", () => {
    expect(helpRoute({ dialog: { title: "Block", group: "Origin" }, note: (title) => (title === "Block" ? "Block makes a box." : undefined) }, pages)).toEqual({ search: "Block", note: "Block makes a box." });
    expect(helpRoute({ hovered: "Datum Plane" }, pages)).toEqual({ search: "Datum Plane" });
  });

  it("without a dialog, opens the command under the pointer, else the sketch, else the index", () => {
    expect(helpRoute({ hovered: "Extrude" }, pages)).toEqual({ page: "commands/extrude" });
    expect(helpRoute({ hovered: "Finish Sketch", sketch: true }, pages)).toEqual({ page: "commands/sketch" });
    expect(helpRoute({ sketch: true }, pages)).toEqual({ page: "commands/sketch" });
    expect(helpRoute({}, pages)).toEqual({ page: "index" });
  });
});
