// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Rgb } from "../theme";
import { CSYS_DISPLAY } from "../viewport/ViewportScene";
import { choice, number, step, type CommandDef } from "./model";

/** The colours offered for a datum coordinate system: a few of palette, by name. */
export const CSYS_COLOURS: [string, string, Rgb | null][] = [
  ["datum", "Datum Default", null],
  ["red", "Red", [214, 40, 40]],
  ["green", "Green", [40, 160, 60]],
  ["blue", "Blue", [40, 90, 214]],
  ["orange", "Orange", [235, 130, 20]],
  ["magenta", "Magenta", [190, 40, 190]],
  ["black", "Black", [20, 20, 20]],
];

const finite = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

// One dialog sets the size of a datum CSYS, its colour and its width, and the engine saves them in the part.
const csysDisplay: CommandDef = {
  kind: "csysDisplay",
  title: "CSYS Display",
  icon: "datumCsys",
  type: [],
  ready: "Click OK or MB2 to apply the display to the CSYS",
  defaults: () => ({ size: String(CSYS_DISPLAY.size), width: String(CSYS_DISPLAY.width), colour: "datum" }),
  blocks: () => [
    { title: "CSYS", rows: [step("csys", "Select CSYS", "Select a datum coordinate system", ["csysFeature"])] },
    { title: "Display", rows: [number("size", "Size (pixels)", ""), number("width", "Axis Width (pixels)", ""), choice("colour", "Color", CSYS_COLOURS.map(([key, label]) => [key, label]))] },
  ],
  params(get) {
    const picked = get.one("csys");
    if (picked?.kind !== "datumFeature") return { missing: "Select a datum coordinate system" };
    const size = Math.min(finite(get.num("size"), CSYS_DISPLAY.size), 400);
    const width = Math.min(finite(get.num("width"), CSYS_DISPLAY.width), 10);
    const color = CSYS_COLOURS.find(([key]) => key === get.text("colour"))?.[2] ?? null;
    return { csysDisplay: { feature: picked.id, display: { size, width, color } } };
  },
  load: () => undefined,
};

export const DISPLAY_COMMANDS: CommandDef[] = [csysDisplay];
