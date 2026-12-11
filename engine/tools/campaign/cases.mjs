// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The verification cases of the simulation campaign (sim.mjs). Lengths in mm, forces in N, the API's
// pressures and moduli in Pa, temperatures in K. Geometry, material and loads of a closed-form case
// are inputs chosen here; its reference follows from the formula of the source named beside it. A
// benchmark's inputs and reference are those its source prints. Each measure says where it is read;
// its tolerance, in %, is 2 at the automatic mesh and 0.5 at half that size unless it says why not.

const PI = Math.PI;
const near = (a, b, tol = 1e-3) => Math.abs(a - b) <= tol;

const block = (origin, dx, dy, dz, extra = {}) => ["block", { origin, dx, dy, dz, ...extra }];
const cylinder = (point, diameter, height, extra = {}) => ["cylinder", { point, diameter, height, ...extra }];
const held = (name, faces, dofs) => ({ name, type: "userDefined", faces, dofs });
const fixed = (name, faces) => ({ name, type: "fixed", faces });

// A plain material of the case: E in Pa, density kg/m3, expansion 1/K, conductivity W/(m K).
const material = (name, E, nu, density = 7850, extra = {}) => ({ name, youngsModulus: E, poissonRatio: nu, density, thermalExpansion: 12e-6, ...extra });
const STEEL = material("Verification steel", 210e9, 0.3, 7850, { thermalConductivity: 50 });
const E_MPA = STEEL.youngsModulus / 1e6;
const NU = STEEL.poissonRatio;
const G_MPA = E_MPA / (2 * (1 + NU));
const MPa = 1e-6;

// Symmetry about the planes x = 0, y = 0 and z = 0 of a block with a corner at the origin.
const symmetry = (ctx, axes = "xyz") =>
  [...axes].map((a) => held(`Sym ${a.toUpperCase()}`, ctx.plane(`-${a}`, 0), [a === "x" ? 0 : null, a === "y" ? 0 : null, a === "z" ? 0 : null]));

const sketchOf = (entities) => ["sketch", { plane: { type: "datum", name: "XY" }, entities, constraints: [] }];
const pt = (id, x, y) => ({ id, type: "point", x, y });
const line = (id, p1, p2) => ({ id, type: "line", p1, p2 });

export const CASES = [];

// --- Closed forms -------------------------------------------------------------------------------

{
  const [L, b, F] = [100, 10, 1000];
  const A = b * b;
  CASES.push({
    id: "axial-bar",
    title: `Bar ${L} x ${b} x ${b} pulled by ${F} N, held on three planes of symmetry`,
    source: "delta = F L / (E A), sigma = F / A: Gere and Goodno, Mechanics of Materials, 7th ed., eq. 2-3 and 1-1.",
    features: [block([0, 0, 0], L, b, b)],
    material: STEEL,
    study: (ctx) => ({
      mesh: { size: null },
      constraints: symmetry(ctx),
      loads: [{ name: "Pull", type: "force", faces: ctx.plane("+x", L), mode: "components", components: [F, 0, 0] }],
    }),
    measures: [
      { name: "end displacement", unit: "mm", reference: (F * L) / (E_MPA * A), read: (r) => r.mean("displacementX", (p) => near(p[0], L)) },
      { name: "axial stress at mid-length", unit: "MPa", reference: F / A, scale: MPa, read: (r) => r.section("principal1", [L / 2, 0, 0], [1, 0, 0], () => true) },
    ],
  });
}

{
  const [L, b, h, F] = [200, 10, 20, 100];
  const I = (b * h ** 3) / 12;
  const A = b * h;
  // Cowper's shear coefficient of a rectangle.
  const kappa = (10 * (1 + NU)) / (12 + 11 * NU);
  const bending = (x) => (F * (L - x) * (h / 2)) / I;
  CASES.push({
    id: "cantilever-static",
    title: `Cantilever ${L} x ${b} x ${h} (h along z), clamped face x = 0, ${F} N down spread on its end face`,
    source:
      "Tip deflection F L^3 / (3 E I) + F L / (kappa G A), kappa = 10 (1 + nu) / (12 + 11 nu) (Cowper 1966): https://en.wikipedia.org/wiki/Timoshenko%E2%80%93Ehrenfest_beam_theory, cantilever example; sigma = M c / I. The full clamp is singular at x = 0, so the bending stress is read at x = L/10 and L/2.",
    features: [block([0, 0, 0], L, b, h)],
    material: STEEL,
    study: (ctx) => ({
      mesh: { size: null },
      constraints: [fixed("Clamp", ctx.plane("-x", 0))],
      loads: [{ name: "Tip", type: "force", faces: ctx.plane("+x", L), mode: "components", components: [0, 0, -F] }],
    }),
    measures: [
      { name: "tip deflection", unit: "mm", reference: -((F * L ** 3) / (3 * E_MPA * I) + (F * L) / (kappa * G_MPA * A)), read: (r) => r.mean("displacementZ", (p) => near(p[0], L)) },
      { name: "bending stress top x=L/2", unit: "MPa", reference: bending(L / 2), scale: MPa, read: (r) => r.section("principal1", [L / 2, 0, 0], [1, 0, 0], (p) => near(p[2], h)) },
      {
        name: "bending stress top x=L/10",
        unit: "MPa",
        reference: bending(L / 10),
        scale: MPa,
        // Within a depth of the clamp, the held Poisson contraction adds to the beam stress.
        tolerance: { default: 3, refined: 2 },
        read: (r) => r.section("principal1", [L / 10, 0, 0], [1, 0, 0], (p) => near(p[2], h)),
      },
    ],
  });
}

{
  const [a, b, t, p] = [50, 100, 20, 10];
  const hoop = (r) => ((p * a * a) / (b * b - a * a)) * (1 + (b * b) / (r * r));
  const angle = (q) => (Math.atan2(q[1], q[0]) * 180) / PI;
  const onRadius = (r) => (q) => near(Math.hypot(q[0], q[1]), r, 0.05) && angle(q) > 15 && angle(q) < 75;
  CASES.push({
    id: "lame-cylinder",
    title: `Thick cylinder a = ${a}, b = ${b}, ${t} long, open ends, ${p} MPa inside; a quarter on two planes of symmetry`,
    source:
      "Lame, plane stress: sigma_t = p / (go - 1) (1 + go / g), g = (r / a)^2, go = (b / a)^2, https://danotes.mech.uwa.edu.au/cylinders/thick/thick.html eq. 2 and 3; u_r = r / E (sigma_t - nu sigma_r), https://www.seamplex.com/fino/cases/065-thick-cylinder.",
    features: [cylinder([0, 0, 0], 2 * b, t), cylinder([0, 0, -5], 2 * a, t + 10, { boolean: "subtract" }), block([0, 0, -10], 1.2 * b, 1.2 * b, t + 20, { boolean: "intersect" })],
    material: STEEL,
    study: (ctx) => ({
      mesh: { size: null },
      constraints: [...symmetry(ctx, "xy"), held("Base", ctx.plane("-z", 0), [null, null, 0])],
      loads: [{ name: "Inside", type: "pressure", faces: ctx.face("the bore", (f) => f.kind === "cylinder" && Math.max(f.hi[0], f.hi[1]) < 0.75 * b), pressure: p / MPa }],
    }),
    measures: [
      { name: "hoop stress at the bore", unit: "MPa", reference: hoop(a), scale: MPa, read: (r) => r.mean("principal1", onRadius(a)) },
      { name: "hoop stress outside", unit: "MPa", reference: hoop(b), scale: MPa, read: (r) => r.mean("principal1", onRadius(b)) },
      {
        name: "radial displacement at the bore",
        unit: "mm",
        reference: (a / E_MPA) * (hoop(a) + NU * p),
        read: async (r) => {
          const [points, u] = [await r.positions(), await r.field("deformation")];
          const at = [];
          points.forEach((q, i) => onRadius(a)(q) && at.push((u[3 * i] * q[0] + u[3 * i + 1] * q[1]) / Math.hypot(q[0], q[1])));
          if (at.length === 0) throw new Error("no node on the bore");
          return { value: at.reduce((s, v) => s + v, 0) / at.length, nodes: at.length };
        },
      },
    ],
  });
}

{
  const [W, d, half, t, s] = [100, 20, 150, 2, 10];
  const r = d / 2;
  const ratio = d / W;
  const ktn = 3 - 3.14 * ratio + 3.667 * ratio ** 2 - 1.527 * ratio ** 3;
  const nominal = (s * W) / (W - d);
  CASES.push({
    id: "plate-hole",
    title: `Plate ${W} wide, ${t} thick, central hole ${d}, ${s} MPa gross tension; a quarter on two planes of symmetry`,
    source:
      "Net-section Kt = 3.000 - 3.140 (d/W) + 3.667 (d/W)^2 - 1.527 (d/W)^3, sigma_nom = P / ((W - d) t): Pilkey, Formulas for Stress, Strain, and Structural Matrices, 2nd ed., as printed at https://amesweb.info/stress-concentration-factor-calculator/central-circular-hole-in-plate.aspx and https://www.fracturemechanics.org/hole.html (Kirsch: Kt = 3 as d/W tends to 0).",
    features: [block([0, 0, 0], half, W / 2, t), cylinder([0, 0, -1], d, t + 2, { boolean: "subtract" })],
    material: STEEL,
    study: (ctx) => ({
      mesh: { size: null },
      constraints: [...symmetry(ctx, "xyz")],
      loads: [{ name: "Tension", type: "pressure", faces: ctx.plane("+x", half), pressure: -s / MPa }],
    }),
    measures: [
      {
        name: "peak stress at the hole (x = 0)",
        unit: "MPa",
        reference: ktn * nominal,
        scale: MPa,
        read: (rd) => rd.mean("principal1", (q) => near(q[0], 0) && near(Math.hypot(q[0], q[1]), r, 0.01)),
      },
    ],
  });
}

{
  const [L, b] = [500, 10];
  const I = b ** 4 / 12;
  const A = b * b;
  const rho = STEEL.density * 1e-12; // t/mm3
  const betaL = [0.596864 * PI, 1.49418 * PI, 2.50025 * PI];
  const f = (k) => (betaL[k] ** 2 / (2 * PI * L * L)) * Math.sqrt((E_MPA * I) / (rho * A));
  const pair = (k) => (r) => ({ value: (r.summary.modes[2 * k].frequency + r.summary.modes[2 * k + 1].frequency) / 2, nodes: 2 });
  CASES.push({
    id: "cantilever-modal",
    title: `Cantilever ${L} x ${b} x ${b}, clamped face x = 0: bending pairs of the square section`,
    source:
      "Euler-Bernoulli, clamped-free: cosh(bL) cos(bL) + 1 = 0, b_n L = 0.596864 pi, 1.49418 pi, 2.50025 pi, f_n = (b_n L)^2 / (2 pi L^2) sqrt(E I / (rho A)): https://en.wikipedia.org/wiki/Euler%E2%80%93Bernoulli_beam_theory, Example: Cantilevered beam.",
    features: [block([0, 0, 0], L, b, b)],
    material: STEEL,
    study: (ctx) => ({ type: "modal", mesh: { size: null }, constraints: [fixed("Clamp", ctx.plane("-x", 0))], loads: [], modes: { count: 6 } }),
    measures: [
      { name: "f1 (modes 1-2)", unit: "Hz", reference: f(0), read: pair(0) },
      { name: "f2 (modes 3-4)", unit: "Hz", reference: f(1), read: pair(1) },
      // Shear and rotary inertia lower the third bending mode of a beam of L/h 50 by a few tenths of a percent.
      { name: "f3 (modes 5-6)", unit: "Hz", reference: f(2), tolerance: { default: 2, refined: 1 }, read: pair(2) },
    ],
  });
}

const THERMAL = { ...STEEL, name: "Verification conductor" };
const k = THERMAL.thermalConductivity;

{
  const [L, b, T0, T1] = [100, 20, 373.15, 293.15];
  CASES.push({
    id: "conduction-1d",
    title: `Bar ${L} long, faces x = 0 and x = ${L} at ${T0} and ${T1} K, sides adiabatic`,
    source: "Fourier's law, plane wall: T linear, q = k (T0 - T1) / L: Incropera et al., Fundamentals of Heat and Mass Transfer, 6th ed., eq. 3.3 and 3.4.",
    features: [block([0, 0, 0], L, b, b)],
    material: THERMAL,
    study: (ctx) => ({
      type: "thermal",
      mesh: { size: null },
      constraints: [
        { name: "Hot", type: "temperature", faces: ctx.plane("-x", 0), temperature: T0 },
        { name: "Cold", type: "temperature", faces: ctx.plane("+x", L), temperature: T1 },
      ],
      loads: [],
    }),
    measures: [
      { name: "temperature at x = L/4", unit: "K", reference: T0 + (T1 - T0) / 4, read: (r) => r.section("temperature", [L / 4, 0, 0], [1, 0, 0], () => true) },
      { name: "heat flux", unit: "W/m2", reference: (k * (T0 - T1)) / (L * 1e-3), read: (r) => r.section("heatFlux", [L / 2, 0, 0], [1, 0, 0], () => true) },
    ],
  });
}

{
  const [L, b, T0, q] = [20, 50, 293.15, 1e8];
  CASES.push({
    id: "conduction-generation",
    title: `Wall ${L} thick, both faces at ${T0} K, ${q} W/m3 generated`,
    source: "Plane wall with uniform generation, faces at Ts: T(0) = Ts + q (t/2)^2 / (2 k), t the thickness: BYU ME340 table 3.5, https://www.et.byu.edu/~vps/ME340/TABLES/3.5.pdf.",
    features: [block([0, 0, 0], L, b, b)],
    material: THERMAL,
    study: (ctx) => ({
      type: "thermal",
      mesh: { size: null },
      constraints: [{ name: "Faces", type: "temperature", faces: [...ctx.plane("-x", 0), ...ctx.plane("+x", L)], temperature: T0 }],
      loads: [{ name: "Heat", type: "heatGeneration", bodies: ctx.bodies, power: q }],
    }),
    measures: [
      {
        name: "centre temperature rise",
        unit: "K",
        reference: (q * (L * 1e-3) ** 2) / (8 * k),
        // A section interpolates nodal values linearly, which cuts a parabola's top by up to h^2 / L^2 of the
        // rise: the value is that of the least-squares parabola in x of the surface nodes within L/4 of the middle.
        read: async (r) => {
          const found = await r.at("temperature", (p) => Math.abs(p[0] - L / 2) <= L / 4);
          const rows = found.map((f) => [1, f.point[0] - L / 2, (f.point[0] - L / 2) ** 2, f.value]);
          const n = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
          for (const row of rows) for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) n[i][j] += row[i] * row[j];
          for (let i = 0; i < 3; i++) {
            for (let j = i + 1; j < 3; j++) {
              const f = n[j][i] / n[i][i];
              for (let c = i; c < 4; c++) n[j][c] -= f * n[i][c];
            }
          }
          const c2 = n[2][3] / n[2][2];
          const c1 = (n[1][3] - n[1][2] * c2) / n[1][1];
          const c0 = (n[0][3] - n[0][2] * c2 - n[0][1] * c1) / n[0][0];
          return { value: c0 - T0, nodes: found.length };
        },
      },
    ],
  });
}

{
  const [L, b, T0, h, Tinf] = [50, 20, 373.15, 500, 293.15];
  const conductance = k / (L * 1e-3);
  const Ts = (h * Tinf + conductance * T0) / (h + conductance);
  CASES.push({
    id: "conduction-convection",
    title: `Wall ${L} thick, one face at ${T0} K, the other cooled by h = ${h} W/(m2 K) to ${Tinf} K`,
    source: "Series resistances L / k and 1 / h: Incropera et al., Fundamentals of Heat and Mass Transfer, 6th ed., eq. 3.12 and 3.19.",
    features: [block([0, 0, 0], L, b, b)],
    material: THERMAL,
    study: (ctx) => ({
      type: "thermal",
      mesh: { size: null },
      constraints: [
        { name: "Hot", type: "temperature", faces: ctx.plane("-x", 0), temperature: T0 },
        { name: "Cooled", type: "convection", faces: ctx.plane("+x", L), coefficient: h, ambient: Tinf },
      ],
      loads: [],
    }),
    measures: [
      { name: "cooled face temperature", unit: "K", reference: Ts, read: (r) => r.mean("temperature", (p) => near(p[0], L)) },
      { name: "heat flux", unit: "W/m2", reference: h * (Ts - Tinf), read: (r) => r.section("heatFlux", [L / 2, 0, 0], [1, 0, 0], () => true) },
    ],
  });
}

{
  const [L, b, dT, T0] = [100, 10, 100, 293.15];
  const alpha = STEEL.thermalExpansion;
  CASES.push({
    id: "thermal-stress-bar",
    title: `Bar ${L} x ${b} x ${b} held axially at both ends, free sideways, heated uniformly by ${dT} K`,
    source: "sigma = -E alpha dT; the sides widen by (1 + nu) alpha dT: Gere and Goodno, Mechanics of Materials, 7th ed., sec. 2.5, eq. 2-18 and 2-19.",
    features: [block([0, 0, 0], L, b, b)],
    material: STEEL,
    study: (ctx) => ({
      type: "thermalStructural",
      referenceTemperature: T0,
      mesh: { size: null },
      constraints: [held("End 1", ctx.plane("-x", 0), [0, null, null]), held("End 2", ctx.plane("+x", L), [0, null, null]), ...symmetry(ctx, "yz")],
      loads: [{ name: "Heat", type: "bodyTemperature", bodies: ctx.bodies, temperature: T0 + dT }],
    }),
    measures: [
      { name: "axial stress", unit: "MPa", reference: -E_MPA * alpha * dT, scale: MPa, read: (r) => r.mean("principal3", () => true) },
      { name: "side growth", unit: "mm", reference: (1 + NU) * alpha * dT * b, read: (r) => r.mean("displacementY", (p) => near(p[1], b)) },
    ],
  });
}

{
  const [R, B, F] = [10, 20, 10000];
  // Same material on both sides: 1 / E* = 2 (1 - nu^2) / E.
  const Estar = E_MPA / (2 * (1 - NU * NU));
  const a = Math.cbrt((3 * F * R) / (4 * Estar));
  const p0 = (3 * F) / (2 * PI * a * a);
  const ball = (ctx) => ctx.face("the ball", (f) => f.kind === "sphere");
  CASES.push({
    id: "hertz-sphere",
    title: `Steel sphere R = ${R} pressed by ${F} N on a steel block ${B} deep; a quarter on two planes of symmetry, frictionless contact`,
    source:
      "Hertz, sphere on a half-space: 1/E* = (1 - nu1^2)/E1 + (1 - nu2^2)/E2, a = (3 F R / (4 E*))^(1/3), p0 = 3 F / (2 pi a^2): https://en.wikipedia.org/wiki/Contact_mechanics, Contact between a sphere and a half-space (after Johnson, Contact Mechanics, 1985). The block, 2R deep and wide, stands for the half-space.",
    features: [
      ["sphere", { center: [0, 0, R], diameter: 2 * R }],
      block([0, 0, 0], R, R, R, { boolean: "intersect" }),
      block([0, 0, -B], B, B, B),
    ],
    material: STEEL,
    study: (ctx) => ({
      mesh: { size: null },
      constraints: [...symmetry(ctx, "xy"), fixed("Ground", ctx.plane("-z", -B))],
      loads: [{ name: "Press", type: "force", faces: ctx.plane("+z", R), mode: "components", components: [0, 0, -F / 4] }],
      connections: { regions: [{ name: "Hertz", type: "frictionless", contact: ball(ctx), target: ctx.plane("+z", 0), searchDistance: 0.5 }] },
    }),
    // The contact patch is under two millimetres across: the refined level sizes both contact faces to a third of its radius.
    refine: (mesh, size, ctx) => ({ ...mesh, controls: [{ type: "faceSize", refs: [...ball(ctx), ...ctx.plane("+z", 0)], size: a / 3 }] }),
    measures: [
      { name: "peak contact pressure", unit: "MPa", reference: p0, scale: MPa, tolerance: { default: 15, refined: 5 }, read: (r) => r.extreme("contactPressure", (p) => near(p[2], 0, 1e-3) && p[0] < B / 2) },
      {
        name: "contact radius",
        unit: "mm",
        reference: a,
        tolerance: { default: 30, refined: 5 },
        // Hertz's p = p0 sqrt(1 - r^2 / a^2) makes p^2 linear in r^2: a is where the least-squares line of the
        // nodes above a fifth of the peak reaches zero, finer than the last loaded node, one element off.
        read: async (r) => {
          const found = await r.at("contactPressure", (p) => near(p[2], 0, 1e-3));
          const peak = Math.max(...found.map((f) => f.value));
          const xs = [];
          const ys = [];
          for (const f of found.filter((f) => f.value > 0.2 * peak)) {
            xs.push(f.point[0] ** 2 + f.point[1] ** 2);
            ys.push(f.value ** 2);
          }
          if (xs.length < 3) throw new Error(`${xs.length} loaded nodes on the contact`);
          const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
          const my = ys.reduce((s, v) => s + v, 0) / ys.length;
          const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
          return { value: Math.sqrt(-(my - slope * mx) / slope), nodes: xs.length };
        },
      },
    ],
  });
}

// --- Published benchmarks -----------------------------------------------------------------------

{
  // In mm: the benchmark's metres times 1000.
  const [xD, yA, xB, yC, t, p] = [2000, 1000, 3250, 2750, 100, 10];
  CASES.push({
    id: "nafems-le1",
    title: "NAFEMS LE1 elliptic membrane: quarter between (x/2)^2 + y^2 = 1 and (x/3.25)^2 + (y/2.75)^2 = 1 m, 0.1 m thick, 10 MPa outward on the outer edge",
    source:
      "Geometry, material, supports and load: Ansys MAPDL Verification Manual VMFEBSTA-LE1, https://ansyshelp.ansys.com/public/Views/Secured/corp/v251/en/ans_vm/Hlp_V_vmfebstale1.html; target sigma_yy = 92.7 MPa at D: Altair OptiStruct OS-V 0010, https://help.altair.com/hwsolvers/os/topics/solvers/os/nafems_test_problem_le1_r.htm (NAFEMS R0015); D = (2, 0): COMSOL elliptic_membrane, https://doc.comsol.com/6.4/doc/com.comsol.help.models.sme.elliptic_membrane/elliptic_membrane.html.",
    features: [
      sketchOf([
        pt(1, 0, 0),
        pt(2, xD, 0),
        pt(3, xB, 0),
        pt(4, 0, yC),
        pt(5, 0, yA),
        line(11, 2, 3),
        { id: 12, type: "ellipse", center: 1, radius: xB, minorRadius: yC, rotation: 0, p1: 3, p2: 4 },
        line(13, 4, 5),
        { id: 14, type: "ellipse", center: 1, radius: xD, minorRadius: yA, rotation: 0, p1: 2, p2: 5 },
      ]),
      ["extrude", { sketch: 1, end: t }],
    ],
    material: material("LE1 steel", 210e9, 0.3),
    study: (ctx) => ({
      mesh: { size: null },
      // Plane stress: the bottom face is held across the thickness only, which leaves the membrane free in its plane.
      constraints: symmetry(ctx, "xyz"),
      loads: [{ name: "Outer", type: "pressure", faces: ctx.face("the outer edge", (f) => f.kind !== "plane" && f.hi[0] > 0.9 * xB), pressure: -p / MPa }],
    }),
    measures: [{ name: "sigma_yy at D", unit: "MPa", reference: 92.7, scale: MPa, read: (r) => r.mean("principal1", (q) => near(q[0], xD, 0.01) && near(q[1], 0, 0.01)) }],
  });
}

export const UNMODELLED = [
  { id: "rotating-disk", reason: "the study API has no rotational velocity (centrifugal) load" },
  { id: "NAFEMS LE10", reason: "its supports hold a line (the mid-plane edge of the outer face); the study holds faces only" },
  { id: "NAFEMS FV32", reason: "frequencies sourced (44.623 to 391.44 Hz, NAFEMS TNSB rev. 3 via the Abaqus benchmarks guide) but no public text gives the vertex coordinates, only a figure" },
  { id: "NAFEMS FV52", reason: "held on its bottom edges (lines), and the public vendor pages print two different reference sets" },
  { id: "square bar with generation (2D conduction)", reason: "no printed source found for the centre coefficient of the series solution" },
  { id: "NAFEMS LE11", reason: "its load is a temperature field that varies in space; the study takes a uniform body temperature or a conduction" },
];
