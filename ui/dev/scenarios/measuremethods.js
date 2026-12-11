// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, frames, more, okAndWait, probe, screenOf, settled, tab, typePoint, viewportBox } from "./helpers.js";

/**
 * The options of Measure: between the top faces of two cylinders of different heights, the
 * minimum, maximum and projected distances; the same faces taken as their planes; the Results
 * Filter; a chain of three objects reordered and pruned in the List; the distance projected on the
 * normal of a face; a click in empty space emptying the List; an expression made of a result; two sets
 * measured as one each; the totals of a set of bodies; and Measure Body adding bodies by click and
 * by rectangle, their mass and centroid together, then an associative point at their center of mass.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function measuremethods(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();

  // Diameter 20, standing on XY at x = 0, 40 and 80: their tops at z = 40, 10 and 20.
  const cylinder = async (/** @type {number} */ x, /** @type {number} */ height, /** @type {string} */ name) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", "20");
    await field(page, "Height", String(height));
    await typePoint(page, "Specify Point", [String(x), "0", "0"], dialog);
    if (x !== 0) await dialog.getByLabel("Boolean", { exact: true }).selectOption("none");
    await okAndWait(page, name);
  };
  await cylinder(0, 40, "Cylinder (1)");
  await cylinder(40, 10, "Cylinder (2)");
  await cylinder(80, 20, "Cylinder (3)");
  await button(page, "Fit").click();
  await settled(page);

  await tab(page, "Analysis");
  await button(page, "Measure").click();
  const measure = page.getByRole("dialog", { name: "Measure" });
  await measure.waitFor();
  const list = measure.getByRole("list", { name: "List" });
  const results = measure.getByLabel("Results", { exact: true });
  const what = measure.getByRole("group", { name: "Measure What" });
  const filter = measure.getByRole("group", { name: "Results Filter" });
  /** Waits for the Results to show a pattern, and gives their text. */
  const expectResult = async (/** @type {RegExp} */ pattern, /** @type {string} */ why) => {
    for (let k = 0; k < 80 && !pattern.test(await results.innerText()); k++) await page.waitForTimeout(100);
    const text = await results.innerText();
    check(pattern.test(text), `${why}: ${text}`);
    return text;
  };
  const top = async (/** @type {[number, number, number]} */ at) => {
    const spot = await screenOf(page, at);
    await clickAt(page, spot.x, spot.y);
    await frames(page);
  };

  // The tops of the first two: 20 apart across, 30 in height.
  await top([0, 0, 40]);
  await list.getByText(/^1\. Face/).waitFor();
  await top([40, 0, 10]);
  await list.getByText(/^2\. Face/).waitFor();
  let text = await expectResult(/Minimum Distance\s*36\.0555/, "the tops should be sqrt(20² + 30²) apart");
  check(/Maximum Distance/.test(text) && /Angle\s*0/.test(text) && !/Outer Angle/.test(text), `the maximum distance or the angle is missing, or parallel faces have an outer angle: ${text}`);
  await shot("minimum-maximum");

  // Taken as their planes, the tops are 30 apart, square to them.
  await measure.getByLabel("Use Underlying Geometry").check();
  text = await expectResult(/Minimum Distance\s*30 mm/, "the planes of the tops should be 30 apart");
  check(!/Maximum Distance/.test(text), `planes without bounds have no maximum distance: ${text}`);
  await shot("underlying-planes");
  await measure.getByLabel("Use Underlying Geometry").uncheck();

  // Projected on XC, the tops are 20 apart: the gap between the discs across.
  await measure.getByLabel("Projection Vector", { exact: true }).selectOption("+X");
  await expectResult(/Projected Distance\s*20 mm/, "the tops projected on XC should be 20 apart");
  await shot("projected-xc");

  // By Coefficients 0, 0, 1: the tops are 30 apart in height.
  await measure.getByLabel("Projection Vector", { exact: true }).selectOption("coefficients");
  await measure.getByLabel("I", { exact: true }).fill("0");
  await measure.getByLabel("J", { exact: true }).fill("0");
  await measure.getByLabel("K", { exact: true }).fill("1");
  await expectResult(/Projected Distance\s*30 mm/, "the tops projected on 0, 0, 1 should be 30 apart");
  await shot("projected-coefficients");

  // Two Points, from the middle of the first top to that of the second: the vector (0.8, 0, -0.6).
  await measure.getByLabel("Projection Vector", { exact: true }).selectOption("twoPoints");
  await top([0, 0, 40]);
  await top([40, 0, 10]);
  await list.getByText("Vector: Two Points").waitFor();
  text = await expectResult(/Projection Vector\s*0\.[78]/, "the vector should run from the first top to the second");
  const projected = Number(/Projected Distance\s*([\d.]+)/.exec(text)?.[1]);
  check(Math.abs(projected - 34) < 0.5, `the tops projected on the two points should be about 34 apart: ${text}`);
  await shot("projected-two-points");
  await measure.getByLabel("Projection Vector", { exact: true }).selectOption("none");

  // The Results Filter hides the angles.
  await filter.getByRole("button", { name: "Angle" }).click();
  await expectResult(/^(?![\s\S]*Angle)[\s\S]*Minimum Distance/, "the angles should be hidden");
  await shot("filter-without-angle");
  await filter.getByRole("button", { name: "Angle" }).click();

  // Object Chain: the third top is measured from the second.
  await measure.getByLabel("Measurement Method").selectOption("chain");
  await top([80, 0, 20]);
  await list.getByText(/^3\. Face/).waitFor();
  text = await expectResult(/2-3 Minimum Distance\s*22\.3607/, "the second and third tops should be sqrt(20² + 10²) apart");
  check(/1-2 Minimum Distance\s*36\.0555/.test(text), `the first pair of the chain is missing: ${text}`);
  await shot("object-chain");

  // The List is edited in place: the third top moved up measures the first against it, then removed.
  await list.getByRole("button", { name: "Move Up 3" }).click();
  await expectResult(/1-2 Minimum Distance\s*63\.2456/, "the first and third tops should be sqrt(60² + 20²) apart once reordered");
  await list.getByRole("button", { name: "Remove 2" }).click();
  check((await list.getByRole("listitem").count()) === 2, "the List should keep two objects after Remove");
  await expectResult(/Minimum Distance\s*36\.0555/, "the first two tops are measured again");
  await shot("list-edited");

  // Projected on the normal of the first top: the 30 in height between the tops.
  await what.getByRole("button", { name: "Vector", exact: true }).click();
  await top([0, 0, 40]);
  await list.getByText(/^Vector: Face/).waitFor();
  await expectResult(/Projected Distance\s*30 mm/, "the tops projected on the normal of a top should be 30 apart");
  await shot("projected-face-normal");

  // A result becomes an expression of the part, associative when asked.
  await measure.getByLabel("Associative").check();
  await measure.getByLabel("Fix at Current Timestamp").check();
  await shot("measure-fixed-timestamp");
  await results.getByRole("button", { name: "Create Expression Projected Distance" }).click();
  await expectStatus(page, /^p\d+ = 30 mm$/);
  await measure.getByLabel("Fix at Current Timestamp").uncheck();
  await measure.getByLabel("Associative").uncheck();
  check((await measure.getByLabel("Fix at Current Timestamp").count()) === 0, "Fix at Current Timestamp should be offered with Associative only");

  // A click in empty space empties the List and the vector.
  const empty = await emptySpot(page);
  await clickAt(page, empty.x, empty.y);
  await measure.getByText("Select one object or point for its own measures, or two for what lies between them").waitFor();
  check((await list.getByRole("listitem").count()) === 0, "a click in empty space should empty the List");
  await what.getByRole("button", { name: "Object", exact: true }).click();

  // Two sets: the first and third tops against the second, the nearest pair giving the distance.
  await measure.getByRole("button", { name: "Close", exact: true }).last().click();
  await measure.waitFor({ state: "detached" });
  await button(page, "Measure").click();
  await measure.waitFor();
  await measure.getByLabel("Measurement Method").selectOption("free");
  await what.getByRole("button", { name: "Object Set" }).click();
  await top([0, 0, 40]);
  await top([80, 0, 20]);
  await list.getByText("1. Object Set (2)").waitFor();
  await measure.getByRole("button", { name: "New Set" }).click();
  await top([40, 0, 10]);
  await list.getByText("2. Object Set (1)").waitFor();
  await expectResult(/Minimum Distance\s*22\.3607/, "the sets should be as far apart as their nearest tops");
  await shot("object-sets");

  // A set of the two short bodies, without a material: totals at the default density, the
  // volume-weighted Centroid and the Center of Mass at x = (40 + 2 * 80) / 3, z = (5 + 2 * 10) / 3.
  await measure.getByRole("button", { name: "Close", exact: true }).last().click();
  await measure.waitFor({ state: "detached" });
  await button(page, "Measure").click();
  await measure.waitFor();
  await what.getByRole("button", { name: "Object Set" }).click();
  await page.getByLabel("Type Filter").selectOption("body");
  await top([40, 0, 10]);
  await top([80, 0, 20]);
  await list.getByText("1. Object Set (2)").waitFor();
  text = await expectResult(/Center of Mass\s*66\.6667, 0, 8\.3333/, "the set of bodies should have its center of mass");
  check(/Centroid\s*66\.6667, 0, 8\.3333/.test(text), `the set of bodies has no volume-weighted centroid: ${text}`);
  check(/Default Density\s*2 of 2 bodies/.test(text), `the totals do not say the density is the default: ${text}`);
  await shot("set-of-bodies");
  await page.getByLabel("Type Filter").selectOption("none");
  await measure.getByRole("button", { name: "Close", exact: true }).last().click();

  // Measure Body adds the bodies clicked; Shift+click takes one out; a click in empty space empties it.
  await button(page, "Measure Body").click();
  const body = page.getByRole("dialog", { name: "Measure Body" });
  const bodyResults = body.getByLabel("Results", { exact: true });
  const bodyText = async (/** @type {RegExp} */ pattern, /** @type {string} */ why) => {
    for (let k = 0; k < 80 && !pattern.test(await bodyResults.innerText()); k++) await page.waitForTimeout(100);
    check(pattern.test(await bodyResults.innerText()), `${why}: ${await bodyResults.innerText()}`);
  };
  await top([40, 0, 10]);
  await top([80, 0, 20]);
  await body.getByText("Select Body (2)").waitFor();
  await bodyText(/Centroid \(Absolute\)\s*66\.6667, 0, 8\.3333/, "two bodies clicked should be measured as one");
  await shot("measure-body-two");
  const third = await screenOf(page, [80, 0, 20]);
  await page.keyboard.down("Shift");
  await clickAt(page, third.x, third.y);
  await page.keyboard.up("Shift");
  await body.getByText("Select Body (1)").waitFor();
  const nothing = await emptySpot(page);
  await clickAt(page, nothing.x, nothing.y);
  await body.getByText("Select Body (0)").waitFor();

  // A rectangle around the two short cylinders takes both, not the tall one.
  const short = await drawnBox(page, [30, -10, 0], [90, 10, 20]);
  const tall = await drawnBox(page, [-10, -10, 0], [10, 10, 40]);
  check(tall.left < short.left - 6 || tall.top < short.top - 6, "the tall cylinder should not be drawn inside the rectangle around the short ones");
  await page.mouse.move(short.right + 6, short.bottom + 6);
  await page.mouse.down();
  await page.mouse.move(short.left - 6, short.top - 6, { steps: 8 });
  await page.mouse.up();
  await frames(page);
  await body.getByText("Select Body (2)").waitFor();
  await bodyText(/Bodies\s*2/, "the rectangle should take the two short bodies");
  // The two cylinders of default steel, diameter 20, 10 and 20 high.
  const steel = Math.PI * 100 * 30 * 7.83064e-6;
  const mass = Number.parseFloat((/Mass\s*([\d.]+) kg/.exec(await bodyResults.innerText()) ?? ["", "NaN"])[1] ?? "NaN");
  check(Math.abs(mass - steel) < 1e-5, `the two bodies should weigh ${steel} kg, not ${mass}`);
  await bodyText(/Centroid \(Absolute\)\s*66\.6667, 0, 8\.3333/, "the rectangle should give the center of mass of the two");
  await shot("measure-body-rectangle");

  // Associative: a centroid point of the part, at the center of mass.
  await body.getByLabel("Associative").check();
  await body.getByRole("button", { name: "Create Point at Center of Mass" }).click();
  await navigator.getByText("Point (4)").waitFor();
  await settled(page);
  await shot("measure-body-point");
  await body.getByRole("button", { name: "Close", exact: true }).last().click();

  // The point reopens in Measure Body on its two bodies; OK keeps it on them.
  await navigator.getByText("Point (4)").dblclick();
  await body.waitFor();
  await body.getByText("Select Body (2)").waitFor();
  await bodyText(/Centroid \(Absolute\)\s*66\.6667, 0, 8\.3333/, "the point should reopen on its two bodies");
  check((await body.getByRole("button", { name: "Create Point at Center of Mass" }).count()) === 0, "editing the point should not offer a new one");
  await shot("measure-body-edit-point");
  await body.getByRole("button", { name: "OK", exact: true }).click();
  await body.waitFor({ state: "hidden" });
  check((await navigator.getByText(/^Point \(5\)/).count()) === 0, "OK should keep the one point");
}

/**
 * A point of the graphics window with nothing under it, tried away from the model the view was fitted to.
 *
 * @param {import("playwright").Page} page
 */
async function emptySpot(page) {
  const box = await viewportBox(page);
  for (const [u, v] of [[0.85, 0.2], [0.15, 0.2], [0.85, 0.8], [0.5, 0.08], [0.5, 0.92]]) {
    const spot = { x: box.x + u * box.width, y: box.y + v * box.height };
    const onCanvas = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="viewport"]') !== null && document.elementFromPoint(x, y)?.tagName === "CANVAS", spot);
    if (!onCanvas) continue;
    await page.mouse.move(spot.x, spot.y);
    await frames(page);
    if (!(await probe(page))) return spot;
  }
  throw new Error("no empty spot found in the graphics window");
}

/**
 * Where the box between two corners of the model is drawn, in page coordinates.
 *
 * @param {import("playwright").Page} page
 * @param {[number, number, number]} low
 * @param {[number, number, number]} high
 */
async function drawnBox(page, low, high) {
  /** @type {[number, number, number][]} */
  const corners = [];
  for (const x of [low[0], high[0]]) for (const y of [low[1], high[1]]) for (const z of [low[2], high[2]]) corners.push([x, y, z]);
  const drawn = await Promise.all(corners.map((corner) => screenOf(page, corner)));
  const xs = drawn.map((point) => point.x);
  const ys = drawn.map((point) => point.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}
