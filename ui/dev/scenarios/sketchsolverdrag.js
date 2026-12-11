// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { check, clickAt, frames, screenOf, sketchOn, status } from "./helpers.js";

/**
 * Dragging curves: a triangle held at the origin stays a triangle and says it is held, a free circle
 * dragged by its rim moves without changing size, the bottom of a rectangle dragged down stretches
 * the sides and leaves the top, and the arc of a fillet dragged changes its radius between sides that
 * stay where they are.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchsolverdrag(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(400);
    await frames(page);
  };
  const escape = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle();
  };
  /** @returns {Promise<{ points: Record<string, [number, number]>, lines: Record<string, [number, number]>, rounds: Record<string, number[]> }>} */
  const geometry = async () => JSON.parse((await page.locator("[data-sketch-annotations]").getAttribute("data-sketch-geometry")) ?? "{}");
  const screen = async (/** @type {[number, number]} */ at) => {
    const { x, y } = await screenOf(page, [at[0], at[1], 0]);
    return /** @type {[number, number]} */ ([x, y]);
  };
  const click = async (/** @type {[number, number]} */ at) => {
    await clickAt(page, ...(await screen(at)));
    await settle();
  };
  const drag = async (/** @type {[number, number]} */ from, /** @type {[number, number]} */ to) => {
    await page.mouse.move(...(await screen(from)));
    await page.mouse.down();
    await page.mouse.move(...(await screen(to)), { steps: 12 });
    await page.mouse.up();
    await settle();
    await settle();
  };
  const same = (/** @type {[number, number]} */ a, /** @type {[number, number]} */ b, tolerance = 1e-3) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tolerance;
  const newIds = (/** @type {Record<string, unknown>} */ now, /** @type {Record<string, unknown>} */ before) => Object.keys(now).filter((id) => !(id in before));

  // A triangle started and closed on the origin; its bottom side dragged down.
  let before = await geometry();
  await page.keyboard.press("z");
  for (const at of /** @type {[number, number][]} */ ([[0, 0], [40, 0], [40, 25], [0, 0]])) await click(at);
  await escape();
  let g = await geometry();
  const triangle = newIds(g.points, before.points);
  const area = (/** @type {Awaited<ReturnType<typeof geometry>>} */ shape) => {
    const places = triangle.map((id) => shape.points[id]);
    const xs = places.map((p) => p[0]);
    const ys = places.map((p) => p[1]);
    return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  };
  check(triangle.length >= 3 && area(g) > 900, `the triangle should be drawn: ${JSON.stringify(g)}`);
  await shot("triangle");
  await drag([20, 0.3], [20, -10]);
  const said = await status(page);
  g = await geometry();
  check(area(g) > 900, `the triangle should not collapse: ${JSON.stringify(triangle.map((id) => g.points[id]))}`);
  check(/is held where it is/.test(said) || !same(g.points[triangle[1]], [40, 0]), `a drag that moves nothing should say so: ${said}`);
  await shot("triangle-dragged");
  await escape();

  // A free circle dragged by its rim moves; its size stays.
  before = g;
  await page.keyboard.press("o");
  await click([90, 40]);
  await click([98, 40]);
  await escape();
  g = await geometry();
  const [circle] = newIds(g.rounds, before.rounds);
  check(circle !== undefined, `the circle should be drawn: ${JSON.stringify(g.rounds)}`);
  const [centre, radius] = g.rounds[circle];
  const from = g.points[centre];
  await drag([from[0] + radius, from[1]], [from[0] + radius + 20, from[1] + 10]);
  g = await geometry();
  check(Math.abs(g.rounds[circle][1] - radius) < 1e-3, `the circle should keep its radius ${radius}: ${g.rounds[circle][1]}`);
  check(same(g.points[centre], [from[0] + 20, from[1] + 10], 1), `the circle should move with the cursor: ${JSON.stringify([from, g.points[centre]])}`);
  await shot("circle-dragged");
  await escape();

  // A rectangle whose bottom is dragged down: the top stays, the sides stretch.
  before = g;
  await page.getByRole("button", { name: "Rectangle", exact: true }).click();
  await click([-100, -50]);
  await click([-50, -15]);
  await escape();
  g = await geometry();
  const rectangle = newIds(g.lines, before.lines);
  const middle = (/** @type {string} */ id) => {
    const [a, b] = g.lines[id].map((point) => g.points[point]);
    return /** @type {[number, number]} */ ([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  };
  const [bottom] = [...rectangle].sort((p, q) => middle(p)[1] - middle(q)[1]);
  const [top] = [...rectangle].sort((p, q) => middle(q)[1] - middle(p)[1]);
  const [right] = [...rectangle].sort((p, q) => middle(q)[0] - middle(p)[0]);
  const topEnds = g.lines[top].map((point) => g.points[point]);
  const bottomY = middle(bottom)[1];
  await drag(middle(bottom), [middle(bottom)[0], bottomY - 10]);
  const stretched = await geometry();
  const [b1, b2] = stretched.lines[bottom].map((point) => stretched.points[point]);
  check(Math.abs(b1[1] - (bottomY - 10)) < 0.5 && Math.abs(b2[1] - (bottomY - 10)) < 0.5, `the bottom should follow the cursor: ${JSON.stringify([b1, b2])}`);
  check(stretched.lines[top].every((point, index) => same(stretched.points[point], topEnds[index])), `the top should stay: ${JSON.stringify([topEnds, stretched.lines[top].map((point) => stretched.points[point])])}`);
  await shot("rectangle-stretched");
  await escape();

  // A fillet at the top right corner, its arc dragged towards the corner: the radius changes, the sides stay.
  g = stretched;
  const corner = /** @type {[number, number]} */ ([-50, -15]);
  await page.keyboard.press("f");
  await click([corner[0] - 15, corner[1]]);
  await click([corner[0], corner[1] - 15]);
  await page.mouse.move(...(await screen([corner[0] - 6, corner[1] - 6])), { steps: 4 });
  await settle();
  await click([corner[0] - 6, corner[1] - 6]);
  await escape();
  const filleted = await geometry();
  const [arc] = newIds(filleted.rounds, g.rounds).filter((id) => filleted.rounds[id].length === 4);
  check(arc !== undefined, `the fillet should make an arc: ${JSON.stringify(filleted.rounds)}`);
  const [arcCentre, , start] = filleted.rounds[arc];
  const r = Math.hypot(filleted.points[start][0] - filleted.points[arcCentre][0], filleted.points[start][1] - filleted.points[arcCentre][1]);
  const far = [...filleted.lines[top], ...filleted.lines[right]]
    .map((point) => /** @type {[string, [number, number]]} */ ([point, filleted.points[point]]))
    .filter(([, at]) => Math.hypot(at[0] - corner[0], at[1] - corner[1]) > 3 * r);
  await shot("fillet");
  const c = filleted.points[arcCentre];
  const mid = /** @type {[number, number]} */ ([c[0] + (r * Math.SQRT2) / 2, c[1] + (r * Math.SQRT2) / 2]);
  await drag(mid, [mid[0] + 2, mid[1] + 2]);
  const after = await geometry();
  const r2 = Math.hypot(after.points[start][0] - after.points[arcCentre][0], after.points[start][1] - after.points[arcCentre][1]);
  check(r2 < r - 0.5, `dragging the arc towards the corner should make the fillet smaller: ${r} -> ${r2}`);
  check(far.every(([point, at]) => same(after.points[point], at, 1e-2)), `the far ends of the sides should stay: ${JSON.stringify(far.map(([point, at]) => [at, after.points[point]]))}`);
  const [t1, t2] = after.lines[top].map((point) => after.points[point]);
  check(Math.abs(t1[1] - t2[1]) < 1e-3, `the top should stay horizontal: ${JSON.stringify([t1, t2])}`);
  await shot("fillet-dragged");
}
