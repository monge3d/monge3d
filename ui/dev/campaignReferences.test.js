// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The references of the simulation campaign, each formula evaluated apart from cases.mjs: a change to a
// case's inputs or formula must change this file too. Units are those of the measures.
import { describe, expect, it } from "vitest";
import { CASES } from "../../engine/tools/campaign/cases.mjs";

const PINNED = [
  // Gere and Goodno, Mechanics of Materials, 7th ed., eq. 2-3 and 1-1: F L / (E A), F / A.
  ["axial-bar", "end displacement", 0.004761904761904762, "Gere and Goodno"],
  ["axial-bar", "axial stress at mid-length", 10, "Gere and Goodno"],
  // Timoshenko cantilever with Cowper's shear coefficient, Wikipedia; M c / I.
  ["cantilever-static", "tip deflection", -0.19193333333333332, "Cowper 1966"],
  ["cantilever-static", "bending stress top x=L/2", 15, "M c / I"],
  ["cantilever-static", "bending stress top x=L/10", 27, "M c / I"],
  // Lame, plane stress, danotes.mech.uwa.edu.au eq. 2 and 3.
  ["lame-cylinder", "hoop stress at the bore", 16.666666666666668, "danotes.mech.uwa.edu.au"],
  ["lame-cylinder", "hoop stress outside", 6.666666666666667, "danotes.mech.uwa.edu.au"],
  ["lame-cylinder", "radial displacement at the bore", 0.004682539682539683, "seamplex"],
  // Pilkey's net-section fit, Kt 3.13308 at d/W 0.2.
  ["plate-hole", "peak stress at the hole (x = 0)", 31.3308, "Pilkey"],
  // Euler-Bernoulli clamped-free roots, Wikipedia.
  ["cantilever-modal", "f1 (modes 1-2)", 33.42064555801847, "Euler%E2%80%93Bernoulli"],
  ["cantilever-modal", "f2 (modes 3-4)", 209.44495427201275, "Euler%E2%80%93Bernoulli"],
  ["cantilever-modal", "f3 (modes 5-6)", 586.4499265485669, "Euler%E2%80%93Bernoulli"],
  // Incropera et al., 6th ed., eq. 3.3, 3.4, 3.12 and 3.19; BYU ME340 table 3.5.
  ["conduction-1d", "temperature at x = L/4", 353.15, "Incropera"],
  ["conduction-1d", "heat flux", 40000, "Incropera"],
  ["conduction-generation", "centre temperature rise", 100, "ME340"],
  ["conduction-convection", "cooled face temperature", 346.4833333333333, "Incropera"],
  ["conduction-convection", "heat flux", 26666.666666666668, "Incropera"],
  // Gere and Goodno, sec. 2.5, eq. 2-18 and 2-19.
  ["thermal-stress-bar", "axial stress", -252, "Gere and Goodno"],
  ["thermal-stress-bar", "side growth", 0.0156, "Gere and Goodno"],
  // Hertz, sphere on a half-space, Wikipedia Contact mechanics.
  ["hertz-sphere", "peak contact pressure", 6363.057023746418, "Contact_mechanics"],
  ["hertz-sphere", "contact radius", 0.8662391053409028, "Contact_mechanics"],
  // NAFEMS LE1 target as Altair OS-V 0010 prints it.
  ["nafems-le1", "sigma_yy at D", 92.7, "OS-V 0010"],
];

describe("simulation campaign references", () => {
  it.each(PINNED)("%s, %s", (id, measure, value, source) => {
    const found = CASES.find((c) => c.id === id);
    expect(found, id).toBeDefined();
    expect(found.source).toContain(source);
    const m = found.measures.find((x) => x.name === measure);
    expect(m, measure).toBeDefined();
    expect(m.reference).toBeCloseTo(value, Math.max(0, 9 - Math.ceil(Math.log10(Math.abs(value)))));
  });

  it("pins every measure of every case", () => {
    const measures = CASES.flatMap((c) => c.measures.map((m) => `${c.id}/${m.name}`));
    expect(measures.sort()).toEqual(PINNED.map(([id, name]) => `${id}/${name}`).sort());
  });
});
