// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import assemblySource from "../app/assembly.ts?raw";
import componentMenuSource from "../app/componentMenuModel.ts?raw";
import controllerSource from "../app/controller.ts?raw";
import { LAYOUTS } from "../app/layouts";
import { COMMANDS, iconOfLabel, search, unavailable, where, type CommandContext } from "./commandIndex";
import fileMenusSource from "./fileMenus.ts?raw";
import ribbonSource from "./Ribbon.tsx?raw";
import snapBarSource from "./SnapPointBar.tsx?raw";

const empty: CommandContext = { sketch: false, hasSolid: false, bodies: 0, sheets: 0, hasCurve: false, hasSketch: false, hasFeature: false, anyFeature: false, measurable: false, assemblies: false, components: false, parts: 1, sketchPicked: false };
const solid: CommandContext = { ...empty, hasSolid: true, bodies: 1, hasFeature: true, anyFeature: true, measurable: true };
const labels = (query: string, context: CommandContext = empty) => search(query, context).map((entry) => `${entry.place}:${entry.label}`);

describe("Command Search index", () => {
  it("finds a command by its French name, accents or not, whatever the language shown", () => {
    expect(labels("trou")).toContain("home:Hole");
    expect(search("arrondi d arete", empty).some((entry) => entry.label === "Edge Blend")).toBe(true);
  });

  it("finds a command by its name, the exact name first", () => {
    expect(labels("edge blend")[0]).toBe("home:Edge Blend");
    expect(labels("Extrude")[0]).toBe("home:Extrude");
    expect(labels("cham")[0]).toBe("home:Chamfer");
  });

  it("finds New for a part, an assembly or a drawing, and the applications on the Application tab", () => {
    expect(labels("New")[0]).toBe("file:New");
    expect(labels("new drawing")[0]).toBe("file:New");
    expect(labels("new assembly")[0]).toBe("file:New");
    expect(labels("Drafting")[0]).toBe("application:Drafting");
    expect(where(search("Drafting", empty)[0]!)).toBe("Application Tab > Design Group > Drafting");
  });

  it("finds a command by the word another modeler uses for it", () => {
    expect(labels("fillet")[0]).toBe("home:Edge Blend");
    expect(labels("mate")[0]).toBe("assemblies:Assembly Constraints");
    expect(labels("pocket")).toEqual(expect.arrayContaining(["home:Pocket", "home:Extrude"]));
    expect(labels("loft")[0]).toBe("surface:Through Curves");
    expect(labels("mass properties")[0]).toBe("analysis:Measure Body");
  });

  it("needs every word of the query to match", () => {
    expect(labels("edge blend zzz")).toEqual([]);
    expect(labels("")).toEqual([]);
    expect(labels("   ")).toEqual([]);
  });

  it("puts the sketch commands first while sketching", () => {
    expect(labels("fillet", { ...empty, sketch: true })[0]).toBe("sketch:Fillet");
    expect(labels("fillet")[0]).toBe("home:Edge Blend");
  });

  it("says why a command cannot run", () => {
    const blend = COMMANDS.find((entry) => entry.label === "Edge Blend")!;
    expect(unavailable(blend, empty)).toBe("Needs a solid body");
    expect(unavailable(blend, solid)).toBeNull();
    expect(unavailable(blend, { ...solid, sketch: true })).toBe("Finish the sketch first");
    const trim = COMMANDS.find((entry) => entry.label === "Quick Trim")!;
    expect(unavailable(trim, solid)).toBe("Only while a sketch is edited");
    expect(unavailable(trim, { ...solid, sketch: true })).toBeNull();
    const constraints = COMMANDS.find((entry) => entry.label === "Assembly Constraints")!;
    expect(unavailable(constraints, solid)).toMatch(/assembly/i);
    expect(unavailable(constraints, { ...solid, assemblies: true })).toBe("Needs an assembly with components");
    expect(unavailable(constraints, { ...solid, assemblies: true, components: true })).toBeNull();
    const top = COMMANDS.find((entry) => entry.place === "view" && entry.label === "Top")!;
    expect(unavailable(top, { ...empty, sketch: true })).toBeNull();
  });

  it("offers only New, Open, Import, Assembly Load Options and Preferences while no part is open", () => {
    const open = COMMANDS.filter((entry) => unavailable(entry, { ...empty, part: false }) === null).map((entry) => entry.label);
    expect(open.sort()).toEqual(["Assembly Load Options", "Import IGES", "Import STEP", "Import STL", "New", "Open", "Preferences"]);
    expect(unavailable(COMMANDS.find((entry) => entry.label === "Close All")!, empty)).toBeNull();
  });

  it("writes where a command is, through its menu", () => {
    expect(where(COMMANDS.find((entry) => entry.label === "Thread")!)).toBe("Home Tab > Feature Group > More Menu > Thread");
    expect(where(COMMANDS.find((entry) => entry.label === "Export STL")!)).toBe("File Tab > File Group > Export Menu > STL…");
    expect(where(COMMANDS.find((entry) => entry.label === "Export Image")!)).toBe("File Tab > File Group > Export Menu > Image…");
    expect(labels("screenshot")[0]).toBe("file:Export Image");
  });

  it("names each command once per place", () => {
    const keys = COMMANDS.map((entry) => `${entry.place}/${entry.group}/${entry.label}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("finds each layout and the layout commands of the View tab", () => {
    for (const name of Object.keys(LAYOUTS)) expect(labels(`new layout ${name}`)[0]).toBe(`view:New Layout ${name}`);
    for (const name of ["Open Layout", "Save Layout", "Save Layout As", "Delete Layout", "Fit All Views", "Replace View", "Named Views"]) expect(labels(name)[0]).toBe(`view:${name}`);
  });

  it("finds an MB3 command with where to right-click, greyed with the reason outside its environment", () => {
    const parameters = search("edit parameters", solid)[0]!;
    expect(parameters.label).toBe("Edit Parameters");
    expect(where(parameters)).toBe("Part Navigator, or the graphics window > right-click a feature > Edit Parameters");
    expect(unavailable(parameters, solid)).toBeNull();
    expect(unavailable(parameters, empty)).toBe("The part has no feature yet");
    expect(unavailable(parameters, { ...solid, sketch: true })).toBe("Finish the sketch first");
    const work = search("make work part", solid).find((entry) => entry.context?.surfaces[0] === "component")!;
    expect(unavailable(work, solid)).toMatch(/assembly/i);
    expect(unavailable(work, { ...solid, assemblies: true, components: true })).toBeNull();
    expect(search("degrees of freedom", solid)[0]!.label).toBe("Show Degrees of Freedom");
  });
});

const known = new Set(COMMANDS.flatMap((entry) => [entry.label, entry.item, ...(entry.context?.items ?? [])].flatMap((text) => (text ? [text.replace(/(\.{3}|…)$/, "").trim()] : []))));
/** The string literals of the `label` of each menu entry or button written in a source. */
const literals = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].flatMap((match) => [...match[1]!.matchAll(/"([^"]+)"/g)].map((one) => one[1]!.replace(/(\.{3}|…)$/, "").trim()));
/** The body of a top-level function, up to the next one. */
const body = (text: string, name: string) => {
  const start = text.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return text.slice(start, text.indexOf("\n}\n", start));
};

describe("Command Search index in Drafting", () => {
  const drafting: CommandContext = { ...solid, drawing: true, assemblies: true, components: true };
  const open = COMMANDS.filter((entry) => unavailable(entry, drafting) === null);

  it("offers no curve, surface, feature or assembly command on a drawing sheet", () => {
    expect(open.filter((entry) => ["home", "assemblies", "curve", "surface"].includes(entry.place))).toEqual([]);
    expect(unavailable(COMMANDS.find((entry) => entry.place === "curve" && entry.label === "Line")!, drafting)).toMatch(/Drafting/);
    expect(unavailable(COMMANDS.find((entry) => entry.place === "home" && entry.label === "Extrude")!, drafting)).toMatch(/Drafting/);
  });

  it("offers no 3D body, interference, material or WCS command in Tools and Analysis", () => {
    const gone = ["Measure Body", "Simple Interference", "Assembly Clearance", "Assign Materials", "Manage Materials", "WCS Dynamics", "WCS Orient", "WCS Origin", "Rotate WCS", "Set WCS to Absolute", "Display WCS"];
    expect(open.filter((entry) => (entry.place === "tools" || entry.place === "analysis") && gone.includes(entry.label))).toEqual([]);
    for (const label of gone) expect(unavailable(COMMANDS.find((entry) => entry.label === label)!, drafting)).toMatch(/Drafting/);
    expect(unavailable(COMMANDS.find((entry) => entry.label === "Display WCS")!, solid)).toBeNull();
  });

  it("keeps the file, view, tools and drawing export commands", () => {
    const names = open.map((entry) => entry.label);
    expect(names).toEqual(expect.arrayContaining(["Export PDF", "Export DXF", "Fit", "Expressions", "Measure", "Information", "Help"]));
    expect(unavailable(COMMANDS.find((entry) => entry.place === "curve" && entry.label === "Line")!, solid)).toBeNull();
  });
});

describe("Command Search index against the menus", () => {
  it("indexes every button and menu entry of the ribbon", () => {
    const ribbon = ribbonSource + fileMenusSource;
    // Entries of menus that list what the part holds (its saved views and layouts), and the heading of each, are not commands.
    const dynamic = new Set(["Zoom In/Out by Dragging", "Orient View: ", "Expand Ribbon", "Minimize Ribbon", "Zoom In/Out", "Tabs", "Layout", "More", "Remove from List", "Clear List"]);
    const found = [
      ...literals(ribbon, /\blabel="([^"]+)"/g),
      ...literals(ribbon, /\b(?:item|command)\(\s*("[^"]+")/g),
      ...literals(ribbon, /\b(?:big|small)\(\s*[a-zA-Z"]+,\s*("[^"]+")/g),
      ...literals(ribbon, /\blabel: ([^,}]+)/g),
    ].filter((text) => !dynamic.has(text));
    const missing = [...new Set(found)].filter((text) => !known.has(text));
    expect(missing).toEqual([]);
  });

  it("indexes every button of the Snap Point scene bar, available only while a point is expected", () => {
    const bar = literals(snapBarSource, /\bbutton\(\s*("[^"]+")/g);
    expect(bar).toEqual(["Enable Snap Point", "Clear Snap Point"]);
    const scene = COMMANDS.filter((entry) => entry.place === "scene");
    expect(scene.map((entry) => entry.label)).toEqual(expect.arrayContaining([...bar, "End Point", "Mid Point", "Arc Center", "Quadrant Point", "Existing Point", "Point on Curve", "Point on Face"]));
    const face = scene.find((entry) => entry.label === "Point on Face")!;
    expect(where(face)).toBe("Selection Scene Bar > Snap Point Group > Point on Face");
    expect(unavailable(face, solid)).toBe("Only while a dialog waits for a point");
    expect(unavailable(face, { ...solid, pointStep: true })).toBeNull();
  });

  it("indexes every entry of the MB3 menus", () => {
    const controller = controllerSource;
    const assembly = assemblySource;
    const entries = [...literals(body(controller, "featureMenu"), /\blabel: ([^,}]+)/g), ...literals(body(controller, "targetMenu"), /\blabel: ([^,}]+)/g), ...literals(body(componentMenuSource, "componentMenuItems"), /\blabel: ([^,}]+)/g), ...literals(body(assembly, "rootMenu"), /\blabel: ([^,}]+)/g)];
    // Those the ribbon already holds, and the cascades that list features.
    const elsewhere = new Set(["Sketch", "Edge Blend", "Chamfer", "Hide DCS", "Delete Sketch"]);
    const missing = [...new Set(entries)].filter((text) => !known.has(text) && !elsewhere.has(text));
    expect(missing).toEqual([]);
  });

  it("indexes the rotation reference commands of the background menu", () => {
    const view = literals(body(controllerSource, "viewMenu"), /\blabel: ([^,}]+)/g);
    for (const label of ["Set Rotation Reference", "Clear Rotation Reference"]) {
      expect(view).toContain(label);
      const entry = COMMANDS.find((candidate) => candidate.label === label)!;
      expect(entry.context?.surfaces).toEqual(["background"]);
      expect(where(entry)).toBe(`Graphics window > right-click the background > ${label}`);
    }
  });
});

describe("icons of menu entries", () => {
  it("finds the icon of a command by the text of its entry, with or without an ellipsis", () => {
    expect(iconOfLabel("Extrude")).toBe("extrude");
    expect(iconOfLabel("Extrude…")).toBe("extrude");
    expect(iconOfLabel("Not a command")).toBeUndefined();
  });
});
