// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { methodLines } from "../reference";
import type { ReferenceTopic } from "./index";

const METHODS = ["materials", "assignMaterial", "newStudy", "study", "studies", "addStudyConstraint", "addStudyLoad", "removeStudyItem", "setStudyMesh", "meshStudy", "checkStudy", "solveStudy", "studyResults", "deleteStudy", "clearStudyMesh", "studyContacts", "setStudyContact", "probeResult"];

export const CANTILEVER = `// A steel bar 100 x 10 x 10 along X, clamped by its face x = 0, 100 N down on its end face.
const bar = await part.addFeature("block", { dx: 100, dy: 10, dz: 10 });
await part.assignMaterial("Steel S235JR");
const s = await part.newStudy("Cantilever");
await part.addStudyConstraint(s, { type: "fixed", faces: [\`box:\${bar}:xmin\`] });
await part.addStudyLoad(s, { type: "force", faces: [\`box:\${bar}:xmax\`], mode: "direction", direction: [0, 0, -1], magnitude: 100 });
// Beam theory F L^3 / (3 E I): E 210 GPa is 210000 N/mm2, I = b h^3 / 12 in mm4.
const theory = (100 * 100 ** 3) / (3 * 210000 * ((10 * 10 ** 3) / 12));
// Solved twice, the size halved: the answer holds once it barely changes.
for (const size of [5, 2.5]) {
  await part.setStudyMesh(s, { size });
  const r = await part.solveStudy(s);
  print(\`size \${size}: tip \${(-r.fields.displacementZ.min).toFixed(4)} mm, theory \${theory.toFixed(4)} mm, von Mises max \${(r.fields.vonMises.max / 1e6).toFixed(1)} MPa, reaction \${r.reactionTotal[2].toFixed(1)} N, \${r.seconds.toFixed(1)} s\`);
}`;

export const TENSION = `// A bar 100 x 10 x 10 pulled along X, held on three planes of symmetry so that it thins freely; no material: Steel S235JR.
const bar = await part.addFeature("block", { dx: 100, dy: 10, dz: 10 });
const s = await part.newStudy("Tension");
for (const side of ["xmin", "ymin", "zmin"]) await part.addStudyConstraint(s, { type: "symmetric", faces: [\`box:\${bar}:\${side}\`] });
// A pressure pushes into its face, so a pull is negative: 10 MPa on 100 mm2 is 1000 N.
await part.addStudyLoad(s, { type: "pressure", faces: [\`box:\${bar}:xmax\`], pressure: -10e6 });
await part.setStudyMesh(s, { size: 5 });
const r = await part.solveStudy(s);
print(\`stress \${(r.fields.vonMises.max / 1e6).toFixed(3)} MPa (F / A: 10), elongation \${r.fields.displacementX.max.toFixed(6)} mm (F L / (E A): \${((1000 * 100) / (210000 * 100)).toFixed(6)})\`);`;

export const CONTACT_PROBE = `// Two blocks 50 x 10 x 10 end to end along X: two bodies touching on the plane x = 50, pulled by 10 MPa on 100 mm2.
const a = await part.addFeature("block", { dx: 50, dy: 10, dz: 10 });
const b = await part.addFeature("block", { origin: [50, 0, 0], dx: 50, dy: 10, dz: 10, boolean: "none" });
const s = await part.newStudy("Joint");
await part.addStudyConstraint(s, { type: "symmetric", faces: [\`box:\${a}:xmin\`] });
for (const side of ["ymin", "zmin"]) await part.addStudyConstraint(s, { type: "symmetric", faces: [\`box:\${a}:\${side}\`, \`box:\${b}:\${side}\`] });
await part.addStudyLoad(s, { type: "pressure", faces: [\`box:\${b}:xmax\`], pressure: -10e6 });
// The faces touching are found and bonded; naming the region by its two bodies keeps it bonded under that name.
const [found] = await part.studyContacts(s);
print(\`\${found.scope} \${found.type}, \${found.contact.area} mm2\`);
const regions = await part.setStudyContact(s, { bodies: [...found.contact.bodies, ...found.target.bodies], type: "bonded", name: "End joint" });
print(regions.map((r) => \`\${r.name} \${r.type}\`).join(", "));
await part.setStudyMesh(s, { size: 5 });
await part.solveStudy(s);
// The value at the node nearest a point: F x / (E A) along a bar in tension.
const p = await part.probeResult(s, "displacementX", [75, 10, 10]);
print(\`displacementX \${p.value.toFixed(6)} \${p.unit} at x \${p.at[0]}, F x / (E A) \${((1000 * p.at[0]) / (210000 * 100)).toFixed(6)}\`);`;

const NOTES = [
  "Simulation studies of a part: linear statics, vibration modes, steady heat, thermal stress. Lengths in mm, forces in N, pressures and stresses in Pa (MPa = 1e6 Pa), torques in N m, accelerations in m/s2, temperatures in K.",
  "Order of work:",
  '1. Material: part.materials() lists names, moduli and yieldStrength (Pa); part.assignMaterial("Steel S235JR") sets the part default, part.assignMaterial(name, [bodyName]) one body. A body without a material is solved as Steel S235JR.',
  '2. Study: const s = await part.newStudy("Static") is linear statics of every solid body; { type: "modal" | "thermal" | "thermalStructural", bodies: [names] } otherwise.',
  '3. Constraints, faces by their names (part.names().faces, describe_part): fixed (held whole); pinned (a cylindrical face: turns about its axis only); symmetric (a planar face: its normal held, for a plane of symmetry or a face sliding on a support); userDefined { dofs: [0, null, null] } (a number holds that component, null frees it); enforcedDisplacement { mode: "direction", direction, magnitude } in mm. Thermal: temperature { temperature }, convection { coefficient, ambient }.',
  '4. Loads: force { mode: "direction", direction: [0, 0, -1], magnitude: 100 } | { mode: "normal", magnitude } | { mode: "components", components: [x, y, z] }, the total spread over the faces\' area; pressure { pressure } positive pushing into the face, negative pulling; torque { torque } about the axis of cylindrical faces; gravity { acceleration: [0, 0, -9.81] }. A constraint or load of the same name is replaced: that is how one is edited.',
  "5. Mesh: automatic unless part.setStudyMesh(s, { size }) in mm; controls: [{ type: \"faceSize\", refs: [face names], size }] refine a hole or a fillet. A size that would make over 300 000 elements is refused.",
  "6. part.solveStudy(s) meshes what is not and solves; a study without a constraint or load, or naming a face that is gone, is refused in words: add what it says and solve again. part.checkStudy(s) lists the problems without solving.",
  "Reading results (solveStudy answers them, studyResults(s) gives them again):",
  "- r.fields.displacement.max: the largest displacement, mm; displacementX, Y, Z are signed: a deflection down is -displacementZ.min. r.fields.vonMises.max in Pa (/ 1e6 for MPa); principal1..3. Each range has min, max and maxAt { body, point }: say where.",
  "- r.reactions: per constraint, the force the support gives the part, N; r.reactionTotal is -r.applied when balanced. A modal study: r.modes[k].frequency in Hz, rigid ones first when free. Thermal: r.fields.temperature in K, r.heatFlows in W.",
  "- No safety factor is computed: compare vonMises.max with the material's yieldStrength and give the ratio. Tell the user the material, the mesh size and the stress where it peaks.",
  "- studyResults(s).current false: results out of date, the part, a material or the study changed since; solve again before quoting them.",
  "- Convergence: solve, halve the size, solve again; quote a value that changes by a few % at most. A stress at a sharp inner corner or at the edge of a fixed face keeps rising as the mesh is refined: it is the model's corner, not the part's stress; read it away from there, or round the corner.",
  "- part.probeResult(s, field, [x, y, z]) reads a field (displacement, displacementX..Z, vonMises, principal1..3, temperature, contactPressure...) at the mesh node nearest a point of the model, with the node and its distance: the value at a place, not the peak.",
  "Contacts between bodies: bodies touching within the search distance are bonded by themselves. part.studyContacts(s) lists the regions (automatic or manual, bonded or frictionless, faces and area of each side). part.setStudyContact(s, { bodies: [a, b], type, suppressed, name }) changes the region found between two bodies; { contact: [faces], target: [faces], type } adds one between faces; frictionless (they may open and slide) is for linear statics. part.clearStudyMesh(s) drops the mesh and its results.",
  "- A solve waits for the engine without a time limit; a block of 10 000 mm3 meshed at 2.5 mm solves in a few seconds.",
];

export const topic: ReferenceTopic = {
  name: "simulation",
  summary: "materials, studies, constraints, loads, mesh, solving and judging results",
  workshop: "simulation",
  text: () => [...NOTES, "Methods:", ...methodLines(METHODS), "example, a cantilever under an end force, the mesh halved:", "```js", CANTILEVER, "```", "example, a bar in tension by a pressure:", "```js", TENSION, "```", "example, two bodies bonded and a result probed:", "```js", CONTACT_PROBE, "```"].join("\n"),
  examples: [
    { title: "a cantilever under an end force, the mesh halved", code: CANTILEVER },
    { title: "a bar in tension by a pressure", code: TENSION },
    { title: "two bodies bonded and a result probed", code: CONTACT_PROBE },
  ],
};
