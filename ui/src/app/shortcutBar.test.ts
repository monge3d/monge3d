// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { COMMANDS } from "../commands/features";
import { datumPlaneEntries, editEntries, shortcutEntries, type ShortcutContext, type ShortcutFeature } from "./shortcutBar";
import type { Target } from "./store";

const plain: ShortcutFeature = { type: "extrude", suppressed: false, editable: true, hidden: false };
const labels = (target: Target, context: ShortcutContext = {}) => shortcutEntries(target, context).map((entry) => entry.label);
const targets: [string, Target, ShortcutContext][] = [
  ["face", { kind: "face", id: 1 }, {}],
  ["edge", { kind: "edge", id: 1 }, {}],
  ["body", { kind: "body", id: 1 }, {}],
  ["datum plane", { kind: "datum", id: 1 }, { hideable: true }],
  ["datum axis", { kind: "axis", id: 1 }, {}],
  ["feature", { kind: "feature", id: 2 }, { feature: plain }],
  ["sketch feature", { kind: "feature", id: 2 }, { feature: { type: "sketch", suppressed: false, editable: false } }],
  ["datum plane feature", { kind: "feature", id: 2 }, { feature: { type: "datumPlane", suppressed: false, editable: true } }],
  ["component", { kind: "component", id: 1, path: [1] }, { component: { visible: true } }],
];

describe("shortcutEntries", () => {
  for (const [name, target, context] of targets) {
    it(`offers only commands that exist for a ${name}, and one default action at most`, () => {
      const entries = shortcutEntries(target, context);
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) if (entry.run.kind === "command") expect(entry.run.command === "createSketch" || COMMANDS[entry.run.command] !== undefined, `${entry.label} starts ${entry.run.command}`).toBe(true);
      expect(entries.filter((entry) => entry.primary).length).toBeLessThanOrEqual(1);
      expect(new Set(entries.map((entry) => entry.label)).size, "labels key the buttons").toBe(entries.length);
    });
  }

  it("offers Sketch and Datum Plane on a plane, Hide only where it applies", () => {
    expect(labels({ kind: "datum", id: 2 }, { hideable: true })).toEqual(["Sketch", "Datum Plane", "Hide", "Information"]);
    expect(labels({ kind: "datum", id: 3 })).toEqual(["Sketch", "Datum Plane", "Information"]);
    expect(labels({ kind: "face", id: 1 })[0]).toBe("Sketch");
    expect(labels({ kind: "axis", id: 1 })).toEqual(["Datum Plane", "Datum Axis", "Information"]);
  });

  it("gives the commands the ribbon gates the same needs", () => {
    const needs = (target: Target) => Object.fromEntries(shortcutEntries(target).flatMap((entry) => (entry.run.kind === "command" ? [[entry.run.command, entry.run.needs ?? null]] : [])));
    expect(needs({ kind: "face", id: 1 })).toEqual({ createSketch: null, shell: "solid", offsetFace: "solid" });
    expect(needs({ kind: "edge", id: 1 })).toEqual({ edgeBlend: "solid", chamfer: "solid" });
  });

  it("offers Sketch and Datum Plane on a datum plane feature unless it is suppressed", () => {
    const of = (suppressed: boolean) => labels({ kind: "feature", id: 2 }, { feature: { type: "datumPlane", suppressed, editable: true } });
    expect(of(false).slice(0, 2)).toEqual(["Sketch", "Datum Plane"]);
    expect(of(true)).not.toContain("Sketch");
  });

  it("offers a feature its edits, Edit with Rollback as the double-click action, then Hide, Suppress, Delete, Information", () => {
    expect(labels({ kind: "feature", id: 2 }, { feature: plain })).toEqual(["Edit Parameters", "Edit with Rollback", "Hide", "Suppress", "Delete", "Information"]);
    expect(editEntries(plain).find((entry) => entry.primary)?.label).toBe("Edit with Rollback");
    expect(editEntries({ type: "sketch", suppressed: false, editable: false }).map((entry) => [entry.label, entry.primary])).toEqual([["Edit Sketch", true]]);
    expect(labels({ kind: "feature", id: 2 }, { feature: { ...plain, hidden: null } })).not.toContain("Hide");
    expect(labels({ kind: "feature", id: 2 }, { feature: { ...plain, suppressed: true } })).toContain("Unsuppress");
  });

  it("builds the datum plane entries of the MB3 menu from the same model, none of them the default action", () => {
    const entries = datumPlaneEntries({ type: "datumPlane", suppressed: false, editable: true });
    expect(entries.map((entry) => entry.label)).toEqual(["Sketch", "Datum Plane"]);
    expect(entries.some((entry) => entry.primary)).toBe(false);
  });

  it("offers a component its assembly entries, and a plane of a component the displayed part cannot refer to stands for it", () => {
    expect(labels({ kind: "component", id: 1, path: [1] }, { component: { visible: true } })).toEqual(["Make Work Part", "Move", "Assembly Constraints", "Hide", "Edit Object Display", "Information"]);
    expect(labels({ kind: "component", id: 1, path: [1] }, { component: { visible: false } })).toContain("Show");
    expect(labels({ kind: "datum", id: 900 }, { component: { visible: true } })).not.toContain("Sketch");
    expect(labels({ kind: "component", id: 2, path: [1, 2] }, { component: { visible: true, nested: true } })).toEqual(["Make Work Part", "Information"]);
    const refused = shortcutEntries({ kind: "component", id: 1, path: [1] }, { component: { visible: true, notWorkable: "The component is not loaded" } })[0];
    expect(refused?.disabled).toBe("The component is not loaded");
  });

  it("offers nothing for what has no shortcut, so no button is dead", () => {
    for (const target of [{ kind: "sketch", id: 1 }, { kind: "component", id: 1, path: [1] }] as Target[]) expect(shortcutEntries(target)).toEqual([]);
    expect(shortcutEntries({ kind: "feature", id: 9 })).toEqual([]);
  });
});
