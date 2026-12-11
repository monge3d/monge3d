// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe as suite, expect, it } from "vitest";

import type { Feature } from "../engine/types";
import { COMMANDS } from "./features";
import { describe, loadState, newState, type CommandState, type Context, type Picked } from "./model";
import { axisOf, componentFaceName, componentOfFaceName, confirmLabel, picksComponentGeometry, meshDialogSized, readsComponents, setComponentSources, SIMULATION_COMMANDS, SIMULATION_KINDS } from "./simulation";

const body = { name: "1", feature: 1, firstFace: 1, faceCount: 2, firstEdge: 1, edgeCount: 1, firstVertex: 1, vertexCount: 0 };
const context: Context = {
  features: [],
  names: { faces: ["face:box:1:xmin", "face:box:1:xmax"], edges: ["edge(box:1:xmax|chamfer:2:face)"], vertices: [], bodies: [body] },
  bodies: [body],
  expressions: {},
  hasSolid: true,
};
const inches: Context = { ...context, units: "in" };
const END: Picked = { kind: "face", id: 2 } as Picked;

function made(kind: string, values: Record<string, string>, picks: Record<string, Picked[]> = {}, where = context) {
  const def = COMMANDS[kind]!;
  const base = newState(def, where);
  const state: CommandState = { ...base, values: { ...base.values, ...values }, picks };
  return describe(def, state, where);
}

function reopened(kind: string, params: object, where = context) {
  return loadState(COMMANDS[kind]!, { id: 0, type: kind, params, info: {} } as unknown as Feature, where);
}

suite("Simulation dialogs", () => {
  it("holds the faces picked by name with Fixed, and refuses without faces", () => {
    expect(made(SIMULATION_KINDS.fixed, {}, { faces: [END] })).toEqual({ simulation: { kind: "constraint", item: { name: "", type: "fixed", faces: ["face:box:1:xmax"] } } });
    expect(Object.keys(made(SIMULATION_KINDS.fixed, {}))[0]).toMatch(/^(missing|error)$/);
  });

  it("holds faces of several bodies and whole bodies in one constraint, and reopens them", () => {
    const second = { ...body, name: "2", feature: 2, firstFace: 3, faceCount: 2 };
    const two: Context = { ...context, names: { faces: [...context.names!.faces, "face:box:2:xmin", "face:box:2:xmax"], edges: [], vertices: [], bodies: [body, second] }, bodies: [body, second] };
    const picks = { faces: [END, { kind: "face", id: 3 } as Picked, { kind: "body", name: "2" } as Picked] };
    const fixed = { simulation: { kind: "constraint", item: { name: "", type: "fixed", faces: ["face:box:1:xmax", "face:box:2:xmin"], bodies: ["2"] } } };
    expect(made(SIMULATION_KINDS.fixed, {}, picks, two)).toEqual(fixed);
    expect(made(SIMULATION_KINDS.fixed, {}, { faces: [{ kind: "body", name: "1" } as Picked] }, two)).toEqual({ simulation: { kind: "constraint", item: { name: "", type: "fixed", faces: [], bodies: ["1"] } } });
    const force = made(SIMULATION_KINDS.force, { magnitude: "500", direction: "-zc" }, { faces: [END, { kind: "face", id: 4 } as Picked] }, two) as { simulation: { item: { faces: string[] } } };
    expect(force.simulation.item.faces).toEqual(["face:box:1:xmax", "face:box:2:xmax"]);
    const back = reopened(SIMULATION_KINDS.fixed, fixed.simulation.item, two);
    expect(back.picks.faces?.filter((picked) => picked.kind === "body")).toEqual([{ kind: "body", name: "2" }]);
  });

  it("keeps a force typed in newtons along an axis, and one in pound-force of a part in inches in newtons", () => {
    expect(made(SIMULATION_KINDS.force, { magnitude: "500", "direction.type": "-zc" }, { faces: [END] })).toEqual({
      simulation: { kind: "load", item: { name: "", type: "force", faces: ["face:box:1:xmax"], mode: "direction", direction: [0, 0, -1], directionRef: { type: "datum", name: "Z", reverse: true }, magnitude: 500 } },
    });
    const pounds = made(SIMULATION_KINDS.force, { magnitude: "10", mode: "normal" }, { faces: [END] }, inches) as { simulation: { item: { magnitude: number } } };
    expect(pounds.simulation.item.magnitude).toBeCloseTo(44.482216, 5);
  });

  it("reverses the direction with Reverse Direction and writes components", () => {
    const reversed = made(SIMULATION_KINDS.force, { magnitude: "1", "direction.type": "yc", "direction.reverse": "true" }, { faces: [END] }) as { simulation: { item: { direction: number[] } } };
    expect(reversed.simulation.item.direction).toEqual([0, -1, 0]);
    expect(made(SIMULATION_KINDS.force, { mode: "components", fx: "1", fy: "0", fz: "-2" }, { faces: [END] })).toMatchObject({ simulation: { item: { mode: "components", components: [1, 0, -2] } } });
  });

  it("takes the direction of a force or an enforced displacement from an edge, and reads it back", () => {
    const EDGE = { kind: "edge", id: 1 } as Picked;
    const along = made(SIMULATION_KINDS.force, { magnitude: "100", "direction.type": "inferred", "direction.reverse": "true" }, { faces: [END], direction: [EDGE] });
    expect(along).toMatchObject({ simulation: { item: { mode: "direction", directionRef: { type: "edge", name: "edge(box:1:xmax|chamfer:2:face)", reverse: true }, magnitude: 100 } } });
    expect(made(SIMULATION_KINDS.force, { magnitude: "100", "direction.type": "inferred" }, { faces: [END] })).toHaveProperty("missing");
    const state = reopened(SIMULATION_KINDS.force, { name: "Force(1)", type: "force", faces: ["face:box:1:xmax"], mode: "direction", direction: [0, 0.7, -0.7], directionRef: { type: "edge", name: "edge(box:1:xmax|chamfer:2:face)", reverse: true }, magnitude: 100 });
    expect(state.picks.direction).toHaveLength(1);
    expect(state.values["direction.reverse"]).toBe("true");
    expect(state.values["direction.type"]).toBe("inferred");
    const older = reopened(SIMULATION_KINDS.enforcedDisplacement, { name: "Enforced Displacement(1)", type: "enforcedDisplacement", faces: ["face:box:1:xmax"], mode: "direction", direction: [0, 0, -1], magnitude: 1 });
    expect(older.values["direction.type"]).toBe("-zc");
    expect(made(SIMULATION_KINDS.enforcedDisplacement, { magnitude: "0.1", "direction.type": "xc" }, { faces: [END] })).toMatchObject({ simulation: { item: { direction: [1, 0, 0], directionRef: { type: "datum", name: "X" } } } });
  });

  it("holds planar faces on a plane of symmetry with Symmetric", () => {
    expect(made(SIMULATION_KINDS.symmetric, {}, { faces: [END] })).toEqual({ simulation: { kind: "constraint", item: { name: "", type: "symmetric", faces: ["face:box:1:xmax"] } } });
  });

  it("keeps a pressure typed in MPa in pascals, and shows it back in MPa", () => {
    expect(made(SIMULATION_KINDS.pressure, { pressure: "2.5" }, { faces: [END] })).toMatchObject({ simulation: { item: { type: "pressure", pressure: 2.5e6 } } });
    const state = reopened(SIMULATION_KINDS.pressure, { name: "Pressure(1)", type: "pressure", faces: ["face:box:1:xmax"], pressure: 2.5e6 });
    expect(state.values.pressure).toBe("2.5");
    expect(state.values.item).toBe("Pressure(1)");
    expect(state.picks.faces).toHaveLength(1);
  });

  it("refuses a zero force", () => {
    expect(made(SIMULATION_KINDS.force, { magnitude: "0" }, { faces: [END] })).toHaveProperty("error");
  });

  it("holds each displacement of a User Defined constraint fixed, free or at a value", () => {
    expect(made(SIMULATION_KINDS.userDefined, { dofX: "fixed", dofY: "free", dofZ: "value", dofZValue: "0.5" }, { faces: [END] })).toMatchObject({ simulation: { item: { type: "userDefined", dofs: [0, null, 0.5] } } });
    expect(made(SIMULATION_KINDS.userDefined, { dofX: "free", dofY: "free", dofZ: "free" }, { faces: [END] })).toHaveProperty("error");
    const state = reopened(SIMULATION_KINDS.userDefined, { name: "User Defined(1)", type: "userDefined", faces: ["face:box:1:xmax"], dofs: [0, null, 0.5] });
    expect([state.values.dofX, state.values.dofY, state.values.dofZ, state.values.dofZValue]).toEqual(["fixed", "free", "value", "0.5"]);
  });

  it("pulls with standard gravity down by default, in m/s²", () => {
    const pulled = made(SIMULATION_KINDS.gravity, {}) as { simulation: { item: { acceleration: number[] } } };
    expect(pulled.simulation.item.acceleration[0]).toBe(0);
    expect(pulled.simulation.item.acceleration[2]).toBeCloseTo(-9.80665, 9);
  });

  it("meshes at the automatic size by default and keeps the size controls", () => {
    expect(made(SIMULATION_KINDS.mesh, {})).toEqual({ simulation: { kind: "mesh", mesh: { size: null, spanAngle: "coarse", growthRate: 1.85, controls: [] } } });
    expect(made(SIMULATION_KINDS.mesh, { automatic: "", size: "4", faceSize: "1.5", spanAngle: "fine" }, { controlFaces: [END] })).toEqual({
      simulation: { kind: "mesh", mesh: { size: 4, spanAngle: "fine", growthRate: 1.85, controls: [{ type: "faceSize", refs: ["face:box:1:xmax"], size: 1.5 }] } },
    });
    expect(made(SIMULATION_KINDS.mesh, { growthRate: "1" })).toHaveProperty("error");
    expect(made(SIMULATION_KINDS.mesh, { growthRate: "6" })).toHaveProperty("error");
    const state = reopened(SIMULATION_KINDS.mesh, { size: 3, spanAngle: "medium", growthRate: 1.5, controls: [{ type: "faceSize", refs: ["face:box:1:xmin"], size: 1 }] });
    expect([state.values.automatic, state.values.size, state.values.spanAngle, state.values.growthRate]).toEqual(["", "3", "medium", "1.5"]);
    expect(state.picks.controlFaces).toHaveLength(1);
  });

  it("takes every solid body for All Visible, and the bodies selected otherwise", () => {
    expect(made(SIMULATION_KINDS.study, {})).toEqual({ simulation: { kind: "study", bodies: [] } });
    expect(Object.keys(made(SIMULATION_KINDS.study, { bodiesToUse: "select" }))[0]).toBe("missing");
  });

  it("makes a Vibration Modes study of a number of modes, within a frequency range when asked", () => {
    expect(made(SIMULATION_KINDS.study, { analysis: "modal" })).toEqual({ simulation: { kind: "study", bodies: [], modes: { count: 6, low: null, high: null } } });
    expect(made(SIMULATION_KINDS.study, { analysis: "modal", modeCount: "6", range: "true", lowFrequency: "100", highFrequency: "2000" })).toEqual({
      simulation: { kind: "study", bodies: [], modes: { count: 6, low: 100, high: 2000 } },
    });
    expect(made(SIMULATION_KINDS.study, { analysis: "modal", modeCount: "2.5" })).toHaveProperty("error");
    expect(made(SIMULATION_KINDS.study, { analysis: "modal", range: "true", lowFrequency: "500", highFrequency: "100" })).toHaveProperty("error", "The upper frequency must be above the lower one");
  });

  it("makes a thermal study with Analysis Type Thermal", () => {
    expect(made(SIMULATION_KINDS.study, { analysis: "thermal" })).toEqual({ simulation: { kind: "study", bodies: [], analysis: "thermal" } });
    expect(made(SIMULATION_KINDS.study, { analysis: "thermalStructural", reference: "20" })).toEqual({ simulation: { kind: "study", bodies: [], analysis: "thermalStructural", referenceTemperature: 20 + 273.15 } });
  });

  it("keeps temperatures typed in degrees Celsius, or Fahrenheit in inches, in kelvin, and shows them back", () => {
    const held = made(SIMULATION_KINDS.temperature, { temperature: "100" }, { faces: [END] }) as { simulation: { item: { temperature: number } } };
    expect(held.simulation.item).toMatchObject({ type: "temperature", faces: ["face:box:1:xmax"] });
    expect(held.simulation.item.temperature).toBeCloseTo(373.15, 9);
    const fahrenheit = made(SIMULATION_KINDS.temperature, { temperature: "212" }, { faces: [END] }, inches) as { simulation: { item: { temperature: number } } };
    expect(fahrenheit.simulation.item.temperature).toBeCloseTo(373.15, 9);
    expect(made(SIMULATION_KINDS.temperature, { temperature: "-300" }, { faces: [END] })).toHaveProperty("error");
    const state = reopened(SIMULATION_KINDS.temperature, { name: "Temperature(1)", type: "temperature", faces: ["face:box:1:xmax"], temperature: 293.15 });
    expect(state.values.temperature).toBe("20");
    expect(state.picks.faces).toHaveLength(1);
  });

  it("keeps a convection coefficient and its ambient, refusing a coefficient of zero", () => {
    const air = made(SIMULATION_KINDS.convection, { coefficient: "25", ambient: "20" }, { faces: [END] }) as { simulation: { kind: string; item: { coefficient: number; ambient: number } } };
    expect(air.simulation.kind).toBe("constraint");
    expect(air.simulation.item.coefficient).toBe(25);
    expect(air.simulation.item.ambient).toBeCloseTo(293.15, 9);
    expect(made(SIMULATION_KINDS.convection, { coefficient: "0", ambient: "20" }, { faces: [END] })).toHaveProperty("error");
  });

  it("keeps a heat flux on faces and a heat generation in every body or those picked", () => {
    expect(made(SIMULATION_KINDS.heatFlux, { flux: "800" }, { faces: [END] })).toEqual({ simulation: { kind: "load", item: { name: "", type: "heatFlux", faces: ["face:box:1:xmax"], flux: 800 } } });
    expect(made(SIMULATION_KINDS.heatFlux, { flux: "0" }, { faces: [END] })).toHaveProperty("error");
    expect(made(SIMULATION_KINDS.bodyTemperature, { temperature: "120" })).toEqual({ simulation: { kind: "load", item: { name: "", type: "bodyTemperature", bodies: [], temperature: 120 + 273.15 } } });
    expect(made(SIMULATION_KINDS.bodyTemperature, { bodiesToUse: "select", temperature: "120" })).toHaveProperty("missing");
    expect(made(SIMULATION_KINDS.heatGeneration, { power: "100000" })).toEqual({ simulation: { kind: "load", item: { name: "", type: "heatGeneration", bodies: [], power: 1e5 } } });
    expect(made(SIMULATION_KINDS.heatGeneration, { bodiesToUse: "select", power: "100000" }, { bodies: [{ kind: "body", name: "1" }] })).toMatchObject({ simulation: { item: { bodies: ["1"] } } });
    const state = reopened(SIMULATION_KINDS.heatGeneration, { name: "Heat Generation(1)", type: "heatGeneration", bodies: ["1"], power: 2e5 });
    expect(state.values.bodiesToUse).toBe("select");
    expect(state.values.power).toBe("200000");
  });

  it("names the axis nearest to a direction", () => {
    expect(axisOf([0, 0, -1])).toBe("-zc");
    expect(axisOf([0.9, 0.1, 0])).toBe("xc");
  });
});

suite("a face picked on a component", () => {
  const sources = [
    { occurrence: [3], body: "1", name: "Left" },
    { occurrence: [4], body: "1", name: "Plate/1" },
    { occurrence: [4], body: "2", name: "Plate/2" },
  ];
  it("is named after the component's body in the study", () => {
    expect(componentFaceName({ occurrence: [3], ref: { type: "face", name: "box:1:xmin" } }, sources)).toBe("Left/box:1:xmin");
    expect(componentFaceName({ occurrence: [3], ref: { type: "face", name: "box:1:xmin", body: "7" } }, sources)).toBe("Left/box:1:xmin");
    expect(componentFaceName({ occurrence: [4], ref: { type: "face", name: "box:2:zmax", body: "2" } }, sources)).toBe("Plate/2/box:2:zmax");
  });
  it("is unknown off the study's bodies", () => {
    expect(componentFaceName({ occurrence: [5], ref: { type: "face", name: "box:1:xmin" } }, sources)).toBeUndefined();
    expect(componentFaceName({ occurrence: [4], ref: { type: "face", name: "box:1:xmin" } }, sources)).toBeUndefined();
    expect(componentFaceName({ occurrence: [3], ref: { type: "edge", name: "e" } }, sources)).toBeUndefined();
  });
});

suite("the Mesh dialog of an assembly study", () => {
  it("has size controls on faces only", () => {
    const def = COMMANDS[SIMULATION_KINDS.mesh]!;
    const ids = () => def.blocks(newState(def, context), context).flatMap((block) => block.rows.map((row) => ("id" in row ? row.id : "")));
    expect(ids()).toContain("controlEdges");
    setComponentSources([{ occurrence: [3], body: "1", name: "Left" }]);
    try {
      expect(ids()).toContain("controlFaces");
      expect(ids()).not.toContain("controlEdges");
      expect(ids()).not.toContain("edgeSize");
    } finally {
      setComponentSources([]);
    }
  });
});

suite("a face name of an assembly study", () => {
  const sources = [
    { occurrence: [3], body: "1", name: "Plate" },
    { occurrence: [4], body: "1", name: "Plate/1" },
  ];
  it("is read back as the body with the longest name that heads it", () => {
    expect(componentOfFaceName("Plate/1/box:1:xmin", sources)).toEqual({ source: sources[1], face: "box:1:xmin" });
    expect(componentOfFaceName("Plate/box:1:xmin", sources)).toEqual({ source: sources[0], face: "box:1:xmin" });
    expect(componentOfFaceName("box:1:xmin", sources)).toBeUndefined();
  });
});

suite("a click on a component in a simulation dialog", () => {
  const sources = [{ occurrence: [3], body: "1", name: "Left" }];
  it("gives a face of it to a face step of a constraint or a load of an assembly study", () => {
    expect(picksComponentGeometry(SIMULATION_KINDS.fixed, ["face"], sources)).toBe(true);
    expect(picksComponentGeometry(SIMULATION_KINDS.force, ["face"], sources)).toBe(true);
    expect(picksComponentGeometry(SIMULATION_KINDS.temperature, ["face", "edge"], sources)).toBe(true);
  });
  it("keeps the component everywhere else", () => {
    expect(picksComponentGeometry(SIMULATION_KINDS.fixed, ["face"], [])).toBe(false);
    expect(picksComponentGeometry(SIMULATION_KINDS.heatGeneration, ["body"], sources)).toBe(false);
    expect(picksComponentGeometry(SIMULATION_KINDS.mesh, ["face"], sources)).toBe(true);
    expect(picksComponentGeometry(SIMULATION_KINDS.mesh, ["edge"], sources)).toBe(false);
    expect(picksComponentGeometry(SIMULATION_KINDS.gluing, ["face"], sources)).toBe(false);
    expect(picksComponentGeometry("blend", ["edge"], sources)).toBe(false);
    expect(picksComponentGeometry(undefined, ["face"], sources)).toBe(false);
    expect(readsComponents(SIMULATION_KINDS.study, sources)).toBe(false);
    expect(readsComponents(SIMULATION_KINDS.pressure, sources)).toBe(true);
  });
});

suite("the Mesh dialog opened before the study is read", () => {
  it("takes the automatic size once it is known", () => {
    const open = newState(COMMANDS[SIMULATION_KINDS.mesh]!, context);
    expect(open.values.size).toBe("5");
    expect(meshDialogSized(open, 12.3456)?.values.size).toBe("12.3");
    expect(meshDialogSized(open, null)).toBeNull();
    expect(meshDialogSized({ ...open, values: { ...open.values, size: "12.3" } }, 12.3456)).toBeNull();
    expect(meshDialogSized({ ...open, values: { ...open.values, automatic: "" } }, 12.3456)).toBeNull();
    expect(meshDialogSized({ ...open, kind: SIMULATION_KINDS.pressure }, 12.3456)).toBeNull();
  });
});

suite("confirmLabel", () => {
  it("says the study, not the part, for every dialog of the study", () => {
    for (const def of SIMULATION_COMMANDS) expect(confirmLabel(def.kind)).toBe("Updating the study");
    for (const kind of Object.values(SIMULATION_KINDS)) expect(confirmLabel(kind)).toBe("Updating the study");
  });

  it("says the part for a feature", () => {
    expect(confirmLabel("extrude")).toBe("Updating the part");
    expect(confirmLabel(undefined)).toBe("Updating the part");
  });
});
