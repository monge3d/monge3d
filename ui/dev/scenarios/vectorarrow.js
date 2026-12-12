// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, more, okAndWait, orient, pick, probe, screenOf, settled, tab } from "./helpers.js";

/**
 * The vector a dialog understood is drawn while it is open: a gold conehead arrow on the object it
 * was inferred from, pointing the way the vector goes. In Move Face, an edge picked for the vector
 * puts the arrow on the middle of the edge, along it; a double-click on the arrow presses Reverse
 * Direction and the arrow turns round. A face inferred as the vector keeps the Distance handle as its
 * only arrow. A Force of a simulation study shows its -ZC on the face loaded, then the edge it is
 * made to follow, reversed by a double-click the same way. Closing the dialog takes the arrow away.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function vectorarrow(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "60");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);

  await button(page, "Move Face").click();
  const move = page.getByRole("dialog", { name: "Move Face" });
  await pick(page, /^face:box:1:zmax/);
  await move.getByText("Select Face (1)").waitFor();
  await page.getByTestId("handle-label").filter({ hasText: /^Distance / }).waitFor();
  check(!(await arrows(page)).some((arrow) => arrow.id >= 71 && arrow.id < 80), "the face inferred as the vector of Move Face is drawn a second time beside its Distance handle");

  await move.getByText("Specify Vector", { exact: true }).click();
  await pick(page, /^edge:edge\((box:1:xmax\|box:1:zmax|box:1:zmax\|box:1:xmax)\)/, 8);
  const along = await arrowOf(page, (arrow) => Math.abs(arrow.direction[1]) > 0.999);
  check(near(along.at, [60, 20, 20]), `the arrow of the vector should stand on the middle of the edge, at 60, 20, 20, it stands at ${along.at}`);
  await settled(page);
  await shot("move-face-edge");

  await doubleClickArrow(page, along);
  await move.getByRole("checkbox", { name: "Reverse Direction" }).and(page.locator('[aria-checked="true"]')).waitFor();
  const reversed = await arrowOf(page, (arrow) => arrow.direction[1] * along.direction[1] < -0.999);
  check(near(reversed.at, along.at), "the reversed arrow left the middle of the edge");
  await settled(page);
  await shot("move-face-reversed");
  await move.getByRole("button", { name: "Cancel", exact: true }).click();
  await move.waitFor({ state: "detached" });
  await frames(page);
  check((await arrows(page)).length === 0, "the arrow of the vector outlived Move Face");

  await tab(page, "Tools");
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await assign.getByRole("table", { name: "Materials" }).getByText("Steel S235JR").waitFor();
  await navigator.getByText("Block (1)").click();
  await assign.getByText("Select Body (1)").waitFor();
  await assign.getByRole("row", { name: /Steel S235JR/ }).click();
  await assign.getByRole("button", { name: /OK/ }).click();
  await assign.waitFor({ state: "detached" });
  await tab(page, "Application");
  await button(page, "Simulation").click();
  const simulation = page.getByLabel("Simulation Navigator", { exact: true });
  await simulation.getByRole("button", { name: "New Study" }).click();
  const study = page.getByRole("dialog", { name: "New Study" });
  await study.getByRole("button", { name: "OK" }).click();
  await study.waitFor({ state: "detached" });
  await orient(page, "Trimetric");
  await settled(page);

  await button(page, "Force").click();
  const force = page.getByRole("dialog", { name: "Force" });
  await force.waitFor();
  await pick(page, /^face:box:1:xmax/);
  await force.getByText("Select Face (1)").waitFor();
  const down = await arrowOf(page, (arrow) => arrow.direction[2] < -0.999);
  check(near(down.at, [60, 20, 10]), `the -ZC of the force should stand on the face loaded, at 60, 20, 10, it stands at ${down.at}`);
  await settled(page);
  await shot("force-down");

  await force.getByLabel("Specify Vector Type").selectOption("inferred");
  await force.getByText("Specify Vector", { exact: true }).click();
  await pick(page, /^edge:edge\((box:1:xmax\|box:1:zmax|box:1:zmax\|box:1:xmax)\)/, 8);
  const edge = await arrowOf(page, (arrow) => Math.abs(arrow.direction[1]) > 0.999);
  check(near(edge.at, [60, 20, 20]), `the vector of the force should stand on the middle of its edge, it stands at ${edge.at}`);
  await doubleClickArrow(page, edge);
  await force.getByRole("checkbox", { name: "Reverse Direction" }).and(page.locator('[aria-checked="true"]')).waitFor();
  await arrowOf(page, (arrow) => arrow.direction[1] * edge.direction[1] < -0.999);
  await settled(page);
  await shot("force-edge-reversed");
  await force.getByRole("button", { name: "Cancel", exact: true }).click();
  await force.waitFor({ state: "detached" });
  await frames(page);
  check((await arrows(page)).length === 0, "the arrow of the vector outlived the Force dialog");
}

/** @typedef {{ id: number, at: number[], direction: number[] }} Arrow */

/**
 * @param {import("playwright").Page} page
 * @returns {Promise<Arrow[]>}
 */
async function arrows(page) {
  return JSON.parse((await page.locator('[data-testid="viewport"]').getAttribute("data-handle-arrows")) ?? "[]");
}

/**
 * Waits for the arrow of a vector that answers `wanted`.
 *
 * @param {import("playwright").Page} page
 * @param {(arrow: Arrow) => boolean} wanted
 * @returns {Promise<Arrow>}
 */
async function arrowOf(page, wanted) {
  for (let tries = 0; tries < 40; tries++) {
    const found = (await arrows(page)).find((arrow) => arrow.id >= 71 && arrow.id < 80 && wanted(arrow));
    if (found) return found;
    await page.waitForTimeout(150);
  }
  throw new Error(`no arrow of a vector as expected among ${JSON.stringify(await arrows(page))}`);
}

/** @param {number[]} a @param {number[]} b */
const near = (a, b) => a.every((value, k) => Math.abs(value - b[k]) < 0.05);

/**
 * Finds the arrow on screen along its direction from where it stands, and double-clicks it.
 *
 * @param {import("playwright").Page} page
 * @param {Arrow} arrow
 */
async function doubleClickArrow(page, arrow) {
  const from = await screenOf(page, arrow.at);
  const to = await screenOf(page, arrow.at.map((value, k) => value + arrow.direction[k]));
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  check(length > 1e-3, "the arrow of the vector is seen end on");
  const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  for (let r = 6; r <= 60; r += 3) {
    await page.mouse.move(from.x + ux * r, from.y + uy * r);
    await frames(page);
    if ((await probe(page)) !== `handle:${arrow.id}`) continue;
    await page.mouse.dblclick(from.x + ux * r, from.y + uy * r);
    return;
  }
  check(false, "the arrow of the vector could not be found on screen");
}
