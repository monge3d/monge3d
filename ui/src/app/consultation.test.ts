// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { COMMANDS, commandContext, unavailable, type CommandContext } from "../panels/commandIndex";
import { closeRefusal, consultationReason, copiedValue, keptForSketch, readOnlyKey, READ_ONLY_COMMANDS, refusedInConsultation, SKETCH_KEPT, windowSwitch } from "./consultation";
import type { AppState, Consultation } from "./store";

const held: Consultation = { doc: 1, window: 10, part: "bracket" };
const solid: CommandContext = { sketch: false, hasSolid: true, bodies: 1, sheets: 0, hasCurve: false, hasSketch: true, hasFeature: true, anyFeature: true, measurable: true, assemblies: false, components: false, parts: 2, sketchPicked: false };
const key = (name: string, modifiers: Partial<{ ctrl: boolean; shift: boolean; alt: boolean }> = {}) => readOnlyKey({ key: name, ctrl: false, shift: false, alt: false, ...modifiers });

describe("commands while another window's sketch waits", () => {
  it("lets the commands listed as read-only run and refuses every other, saying where the sketch is", () => {
    expect(refusedInConsultation("Measure", held)).toBeNull();
    expect(refusedInConsultation("Information", held)).toBeNull();
    expect(refusedInConsultation("Fit", held)).toBeNull();
    expect(refusedInConsultation("Extrude", held)).toBe("Sketch in progress in bracket: Return to Sketch to change a model");
    expect(refusedInConsultation("Undo", held)).toBe(consultationReason(held));
    expect(refusedInConsultation("Delete", held)).not.toBeNull();
    expect(refusedInConsultation("Save", held)).not.toBeNull();
  });

  it("refuses nothing outside a consultation", () => {
    expect(refusedInConsultation("Extrude", null)).toBeNull();
  });

  it("refuses a command nobody listed: a new command changes a model until it is listed", () => {
    expect(refusedInConsultation("A Command Added Tomorrow", held)).not.toBeNull();
  });

  it("greys every modelling command of the Command Finder and keeps Measure, Measure Body and Information", () => {
    const context = { ...solid, consultation: held };
    const runnable = COMMANDS.filter((entry) => entry.place !== "sketch" && entry.place !== "scene" && unavailable(entry, context) === null).map((entry) => entry.label);
    expect(runnable).toEqual(expect.arrayContaining(["Measure", "Measure Body", "Information"]));
    expect(runnable.every((label) => READ_ONLY_COMMANDS.has(label))).toBe(true);
    const extrude = COMMANDS.find((entry) => entry.label === "Extrude")!;
    expect(unavailable(extrude, context)).toBe(consultationReason(held));
    expect(unavailable(extrude, solid)).toBeNull();
  });

  it("reads the consultation from the state", () => {
    const state = { document: null, wire: null, assembly: null, assemblies: false, sketch: null, openParts: [], doc: 2, consultation: held };
    expect(commandContext(state).consultation).toEqual(held);
  });
});

describe("shortcuts while another window's sketch waits", () => {
  it("keeps the keys that look, select or change window", () => {
    expect(key("f", { ctrl: true })).toBe(true);
    expect(key("m", { ctrl: true, shift: true })).toBe(true);
    expect(key("i", { ctrl: true })).toBe(true);
    expect(key("Tab", { ctrl: true })).toBe(true);
    expect(key("t", { ctrl: true, alt: true })).toBe(true);
    expect(key("F8")).toBe(true);
    expect(key("Home")).toBe(true);
    expect(key("Escape")).toBe(true);
    expect(key("Shift", { shift: true })).toBe(true);
  });

  it("refuses the keys that change a model or a file", () => {
    expect(key("z", { ctrl: true })).toBe(false);
    expect(key("y", { ctrl: true })).toBe(false);
    expect(key("s", { ctrl: true })).toBe(false);
    expect(key("d", { ctrl: true })).toBe(false);
    expect(key("b", { ctrl: true })).toBe(false);
    expect(key("x")).toBe(false);
    expect(key("Delete")).toBe(false);
    expect(key("F4")).toBe(false);
  });
});

describe("switching windows with a sketch open", () => {
  it("holds the sketch when its window is left, resumes it when its window comes back, and changes window otherwise", () => {
    expect(windowSwitch(null, true, 11)).toBe("consult");
    expect(windowSwitch(held, false, 10)).toBe("resume");
    expect(windowSwitch(held, false, 12)).toBe("switch");
    expect(windowSwitch(null, false, 11)).toBe("switch");
  });

  it("keeps the sketch's window and part open and lets every other window close", () => {
    expect(closeRefusal(held, { windows: [10], doc: null })).not.toBeNull();
    expect(closeRefusal(held, { windows: [], doc: 1 })).not.toBeNull();
    expect(closeRefusal(held, { windows: [11], doc: null })).toBeNull();
    expect(closeRefusal(held, { windows: [12, 13], doc: 2 })).toBeNull();
    expect(closeRefusal(null, { windows: [10], doc: 1 })).toBeNull();
  });

  it("keeps the session, the selection, the ribbon tab and the navigator of the sketch", () => {
    const sketch = { tool: "line" } as unknown as AppState["sketch"];
    const state = { sketch, tab: "home", selection: [], hover: null, status: "Line: specify the end point", relationsOpen: true, finderOpen: false, navigatorTab: "part", doc: 1 } as unknown as AppState;
    const kept = keptForSketch(state);
    expect(Object.keys(kept).sort()).toEqual([...SKETCH_KEPT].sort());
    expect(kept.sketch).toBe(sketch);
    expect(kept.relationsOpen).toBe(true);
    expect(kept.status).toBe("Line: specify the end point");
  });
});

describe("Copy Value", () => {
  it("copies a length with its unit, and the number alone otherwise", () => {
    expect(copiedValue("53.85 mm")).toBe("53.85 mm");
    expect(copiedValue("2.125 in")).toBe("2.125 in");
    expect(copiedValue("90°")).toBe("90");
    expect(copiedValue("1200 mm²")).toBe("1200");
    expect(copiedValue("-3.5")).toBe("-3.5");
  });
});
