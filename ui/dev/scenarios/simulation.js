// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, field, frames, more, okAndWait, orient, pick, probe, screenOf, settled, tab } from "./helpers.js";

/**
 * Simulation of a cantilever: a block of 100 x 20 x 10 in steel; Application > Simulation shows the
 * Simulation Navigator, its Material node done and the others missing. New Study, then the Mesh
 * node opens 3D Tetrahedral Mesh, whose OK meshes the block and draws the mesh over it. One end
 * face is fixed and 1000 N pushes down on the other; Solve shows the Von Mises contour with its
 * legend in MPa, then the deformed shape scaled up. OK of the constraint leaves the part's bodies as they are drawn. The tip deflection is that of beam theory,
 * F L³ / (3 E I), to 15 %, read in the Details pane under the navigator's groups. Leaving the application draws the part as it is.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulation(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "20");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();

  await tab(page, "Tools");
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
  await page.getByLabel("Part Navigator").getByText("Block (1)").click();
  await assign.getByText("Select Body (1)").waitFor();
  await assign.getByRole("row", { name: /Steel S235JR/ }).click();
  await assign.getByRole("button", { name: /OK/ }).click();
  await assign.waitFor({ state: "detached" });
  await settled(page);
  await shot("block-steel");

  await tab(page, "Application");
  await button(page, "Simulation").click();
  await page.getByRole("tab", { name: "Results", exact: true }).waitFor();
  const navigator = page.getByLabel("Simulation Navigator", { exact: true });
  await navigator.getByText(/No study/).waitFor();
  await navigator.getByRole("button", { name: "New Study" }).click();
  const study = page.getByRole("dialog", { name: "New Study" });
  await study.waitFor();
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });
  await navigator.getByRole("button", { name: "Material (done)" }).waitFor();
  await navigator.getByRole("button", { name: "Mesh (missing)" }).waitFor();
  check((await navigator.getByRole("button", { name: /\(missing\)$/ }).count()) === 5, "a new study of a block in steel lacks the mesh, the constraints, the loads, the solution and the results");
  await settled(page);
  await shot("study");

  // The guided flow: the missing Mesh node opens its command.
  await navigator.getByRole("button", { name: "Mesh (missing)" }).click();
  const mesh = page.getByRole("dialog", { name: "3D Tetrahedral Mesh" });
  await mesh.waitFor();
  await shot("mesh-dialog");
  await mesh.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("button", { name: "Mesh (done)" }).waitFor({ timeout: 300000 });
  await navigator.getByLabel(/^Mesh of /).first().waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") === "mesh");
  await settled(page);
  await shot("mesh");

  // One end held, the other pushed down.
  await orient(page, "Left");
  await settled(page);
  await button(page, "Fixed").click();
  const fixed = page.getByRole("dialog", { name: "Fixed Constraint" });
  await fixed.waitFor();
  await pick(page, /^face:box:1:xmin/);
  await fixed.getByText("Select Object (1)").waitFor();
  await page.evaluate(() => /** @type {any} */ (window).__monge3dView.exchanges());
  await fixed.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Fixed(1)", { exact: true }).waitFor();
  await settled(page);
  // A constraint changes the study, not the part: its bodies are neither drawn nor named again, their contacts not searched again.
  const placed = /** @type {string[]} */ (await page.evaluate(() => /** @type {any} */ (window).__monge3dView.exchanges().map((/** @type {{ operation: string }} */ each) => each.operation)));
  check(!placed.some((operation) => /^Tessellate|^doc\.names$|^study\.connections$/.test(operation)), `OK of a constraint should not update the part, it asked ${placed.join(", ")}`);

  await orient(page, "Right");
  await settled(page);
  await button(page, "Force").click();
  const force = page.getByRole("dialog", { name: "Force" });
  await force.waitFor();
  await field(page, "Force (N)", "1000");
  check((await force.getByLabel("Specify Vector Type").inputValue()) === "-zc", "a new force points down, along -ZC");
  await pick(page, /^face:box:1:xmax/);
  await force.getByText("Select Face (1)").waitFor();
  await shot("force-dialog");
  await force.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("tree").getByText("Force(1)", { exact: true }).waitFor();
  await orient(page, "Trimetric");
  await settled(page);
  await shot("constraint-and-force");

  await tab(page, "Home");
  await button(page, "Solve").click();
  const legend = page.getByRole("figure", { name: "Results legend" });
  await legend.waitFor({ timeout: 300000 });
  await navigator.getByRole("button", { name: "Results (done)" }).waitFor();
  check((await legend.innerText()).includes("Von Mises (MPa)"), "the legend names Von Mises in MPa");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-simulation") === "contour");
  await settled(page);
  await shot("von-mises");

  // Beam theory: 1000 N at the tip of a 100 mm steel cantilever, 20 wide and 10 high.
  // The navigator lists one line per result; the Details pane below it holds the values.
  await navigator.getByRole("treeitem", { name: "Displacement - Nodal, Magnitude" }).click();
  await legend.getByText("Displacement - Nodal, Magnitude (mm)").waitFor();
  const details = navigator.getByLabel("Simulation Details");
  const tip = Number.parseFloat(await details.getByLabel("Max", { exact: true }).innerText());
  check((await navigator.getByRole("treeitem", { name: /^Mesh of / }).count()) === 1, "the mesh holds one line per body, its statistics in the details");
  await navigator.getByRole("button", { name: "Collapse Mesh" }).click();
  check((await navigator.getByRole("treeitem", { name: /^Mesh of / }).count()) === 0, "a group folds");
  await shot("navigator-details");
  await navigator.getByRole("button", { name: "Expand Mesh" }).click();
  await navigator.getByRole("treeitem", { name: /^Mesh of / }).click();
  check((await details.getByLabel("Elements", { exact: true }).innerText()).match(/^\d+$/) !== null, "the details of a meshed body count its elements");
  await page.getByLabel("Result", { exact: true }).selectOption("vonMises");
  const expected = (1000 * 100 ** 3) / (3 * 210000 * ((20 * 10 ** 3) / 12));
  check(Math.abs(tip - expected) / expected < 0.15, `the tip should deflect about ${expected.toFixed(3)} mm, not ${tip}`);

  // The fixed face carries the whole load: its reaction is 1000 N, against the 1000 N applied.
  await navigator.getByRole("treeitem", { name: "Force Reaction (Fixed(1))" }).click();
  const reaction = Number.parseFloat(await details.getByLabel("Total", { exact: true }).innerText());
  check(Math.abs(reaction - 1000) < 1, `the support should react 1000 N, not ${reaction}`);
  await settled(page);
  await shot("force-reaction");
  await navigator.getByRole("button", { name: "Solution (done)" }).click();
  const [applied, total] = await Promise.all(["Applied Loads", "Total Reaction"].map(async (label) => (await details.getByLabel(label, { exact: true }).innerText()).split(",").map((part) => Number.parseFloat(part))));
  check(applied.every((value, k) => Math.abs(value + total[k]) < 1), `the total reaction ${total} should balance the applied loads ${applied}`);

  await page.getByLabel("Contour", { exact: true }).selectOption("banded");
  await page.getByLabel("Deformation Scale", { exact: true }).fill("15");
  await settled(page);
  await shot("deformed-banded");

  await page.getByLabel("Result", { exact: true }).selectOption("displacement");
  await legend.getByText("Displacement - Nodal, Magnitude (mm)").waitFor();
  await settled(page);
  await shot("displacement");

  // Iso lines at the boundaries between the bands of the legend.
  await button(page, "Iso Lines").click();
  await settled(page);
  await shot("iso-lines");

  // A cutting plane across the length, the field shown on the cut.
  await button(page, "Section").click();
  await page.getByLabel("Section Offset", { exact: true }).fill("40");
  await page.waitForTimeout(800);
  await settled(page);
  await shot("section");

  // A plane of any orientation: it starts where the plane of the axis stood, and its arrow moves it.
  const planeList = page.getByLabel("Section Plane", { exact: true });
  const plane = async () => (await planeList.getAttribute("data-section")) ?? "";
  await planeList.selectOption("custom");
  await planeWhere(page, plane, (value) => value.endsWith("|1,0,0"), "the custom plane keeps the normal of the axis");
  check((await plane()).startsWith("40,"), `the custom plane starts on the plane of the axis: ${await plane()}`);
  await look(page, "Front");
  await settled(page);
  await dragSectionArrow(page, plane, [-1, 0, 0], 20);
  await planeWhere(page, plane, (value) => value.startsWith("20,"), "the arrow moves the plane to XC 20");
  await settled(page);
  await shot("section-dragged");

  // Laid on the top face where it is clicked, its normal toward the eye, then pushed into the block.
  await look(page, "Trimetric");
  await settled(page);
  await button(page, "Face").click();
  const top = await screenOf(page, [10, 10, 10]);
  await clickAt(page, top.x, top.y);
  await planeWhere(page, plane, (value) => value.endsWith("|0,0,1"), "the plane takes the normal of the top face");
  check((await plane()).split("|")[0].split(",")[2] === "10", `the plane lies on the top face: ${await plane()}`);
  await look(page, "Front");
  await settled(page);
  await dragSectionArrow(page, plane, [0, 0, -1], 4);
  await planeWhere(page, plane, (value) => value.split("|")[0].endsWith(",6"), "the arrow pushes the plane 4 mm into the block");
  await look(page, "Trimetric");
  await settled(page);
  await shot("section-on-face");

  // The same plane laid on a planar face of the model under the results, then square to one of its edges.
  await button(page, "Plane").click();
  const model = await screenOf(page, [60, 10, 10]);
  await clickAt(page, model.x, model.y);
  await planeWhere(page, plane, (value) => value.endsWith("|0,0,1"), "the plane takes the normal of the planar face of the model");
  check((await plane()).split("|")[0].split(",")[2] === "10", `the plane lies on the planar face of the model: ${await plane()}`);
  await button(page, "Edge").click();
  const edge = await screenOf(page, [100, 10, 10]);
  await clickAt(page, edge.x, edge.y);
  await planeWhere(page, plane, (value) => /\|0,-?1,0$/.test(value), "the plane stands square to the edge");
  await settled(page);
  await shot("section-on-edge");
  await planeList.selectOption("x");
  await button(page, "Section").click();
  await button(page, "Iso Lines").click();

  // Animate: the colours grow with the deformation. The legend spans the whole cycle, from none to the
  // full result; Update Contour Range spans the frame drawn alone.
  const read = () =>
    legend.evaluate((element) => ({
      top: Number.parseFloat([...element.querySelectorAll("span.leading-none")].at(-1)?.textContent ?? ""),
      max: Number.parseFloat(element.querySelector('dd[aria-label="Maximum"]')?.textContent ?? ""),
    }));
  const legendMax = async () => (await read()).max;
  const near = (a, b) => Math.abs(a - b) <= 0.02 * Math.abs(b);
  const full = await legendMax();
  const midway = async (what) => {
    for (let tries = 0; tries < 400; ++tries) {
      const frame = await read();
      if (frame.max > 0.3 * full && frame.max < 0.7 * full) return frame;
      await page.waitForTimeout(15);
    }
    throw new Error(`the legend never read a frame half way through ${what}`);
  };
  await button(page, "Animate").click();
  const partial = await midway("the animation");
  check(near(partial.top, full), `over the whole cycle the legend tops at the result's ${full}, not ${partial.top}`);
  await shot("animated-midway");
  await button(page, "Update Contour Range").click();
  const own = await midway("the animation with its range updated at each frame");
  check(near(own.top, own.max), `updated at each frame the legend tops at the frame's ${own.max}, not ${own.top}`);
  await shot("animated-midway-each-frame");
  await button(page, "Update Contour Range").click();
  await button(page, "Animate").click();
  check((await legendMax()) === full, "stopped, the legend reads the whole result again");

  // The legend sits in the graphics window and is dragged within it.
  const window = await page.getByTestId("viewport").boundingBox();
  const before = await legend.boundingBox();
  check(before.x >= window.x && before.y >= window.y, "the legend sits inside the graphics window");
  await page.mouse.move(before.x + 30, before.y + 8);
  await page.mouse.down();
  await page.mouse.move(before.x + 330, before.y + 128, { steps: 6 });
  await page.mouse.up();
  const after = await legend.boundingBox();
  check(after.x > before.x + 250 && after.y > before.y + 80, `the legend moves with the pointer, from ${before.x},${before.y} to ${after.x},${after.y}`);
  await page.mouse.move(after.x + 30, after.y + 8);
  await page.mouse.down();
  await page.mouse.move(window.x + window.width + 400, after.y + 8, { steps: 4 });
  await page.mouse.up();
  const kept = await legend.boundingBox();
  check(kept.x + kept.width <= window.x + window.width + 1, "the legend stays whole inside the graphics window");
  await settled(page);
  await shot("legend-moved");

  // Export Animation: its options, then two short cycles at twice the scale as a WebM movie.
  await button(page, "Export Animation").click();
  const exporting = page.getByRole("dialog", { name: "Export Animation" });
  await exporting.getByLabel("Frames per Cycle").fill("12");
  await exporting.getByLabel("Cycles").fill("2");
  await exporting.getByLabel("Deformation Scale").fill("10");
  await shot("export-animation-dialog");
  const movie = page.waitForEvent("download", { timeout: 120000 });
  await exporting.getByRole("button", { name: "OK" }).click();
  const saved = await movie;
  check(saved.suggestedFilename().endsWith(".webm"), `the movie is named ${saved.suggestedFilename()}`);
  await exporting.waitFor({ state: "detached" });

  // Export Image: the image export of the graphics window, the legend painted into it.
  await button(page, "Export Image").click();
  await page.getByRole("dialog").getByLabel("File Type").waitFor();
  await shot("export-image-dialog");
  const picture = page.waitForEvent("download");
  await button(page, "OK").click();
  check((await picture).suggestedFilename().endsWith(".png"), "the results image is a PNG");

  await tab(page, "Application");
  await button(page, "Modeling").click();
  await legend.waitFor({ state: "detached" });
  await page.waitForFunction(() => !document.querySelector('[data-testid="viewport"]')?.hasAttribute("data-simulation"));
  await settled(page);
  await shot("back-to-modeling");
}

/**
 * Waits for the custom section plane, `origin|normal`, to satisfy `ok`; fails with what it is.
 *
 * @param {import("playwright").Page} page
 * @param {() => Promise<string>} plane
 * @param {(value: string) => boolean} ok
 * @param {string} what
 */
async function planeWhere(page, plane, ok, what) {
  for (let tries = 0; tries < 100; tries++) {
    if (ok(await plane())) return;
    await page.waitForTimeout(200);
  }
  check(false, `${what}: ${await plane()}`);
}

/**
 * Orients the view and comes back to the Results tab, which `orient` leaves for Home.
 *
 * @param {import("playwright").Page} page
 * @param {string} view
 */
async function look(page, view) {
  await orient(page, view);
  await tab(page, "Results");
}

/**
 * Drags the arrow of a custom section plane by `mm` along `along`, the view showing that direction
 * across the screen: the head is looked for past the tip of the arrow, which stands on the plane.
 *
 * @param {import("playwright").Page} page
 * @param {() => Promise<string>} plane
 * @param {[number, number, number]} along
 * @param {number} mm
 */
async function dragSectionArrow(page, plane, along, mm) {
  const at = /** @type {[number, number, number]} */ ((await plane()).split("|")[0].split(",").map(Number));
  const normal = (await plane()).split("|")[1].split(",").map(Number);
  const [from, to] = [await screenOf(page, at), await screenOf(page, [at[0] + normal[0], at[1] + normal[1], at[2] + normal[2]])];
  const unit = Math.hypot(to.x - from.x, to.y - from.y);
  check(unit > 0.2, "the normal of the plane lies across the screen");
  const sense = [(to.x - from.x) / unit, (to.y - from.y) / unit];
  let grip = null;
  for (let px = 70; px <= 120 && !grip; px += 3) {
    const place = { x: from.x + sense[0] * px, y: from.y + sense[1] * px };
    await page.mouse.move(place.x, place.y);
    await frames(page);
    if ((await probe(page)) === "handle:91") grip = place;
  }
  check(grip !== null, "the arrow of the section plane is under the pointer");
  const sign = along[0] * normal[0] + along[1] * normal[1] + along[2] * normal[2] < 0 ? -1 : 1;
  const reach = sign * unit * (mm + 0.2);
  await page.mouse.down();
  await page.mouse.move(grip.x + sense[0] * reach, grip.y + sense[1] * reach, { steps: 10 });
  await frames(page);
  await page.mouse.up();
}
