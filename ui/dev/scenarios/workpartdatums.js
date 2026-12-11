// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, finishSketch, frames, hoverUntil, more, okAndWait, openDcs, settled, tab, viewportBox } from "./helpers.js";

/**
 * The datums of a work part placed away from the origin of the assembly: its Datum Coordinate
 * System drawn at the corner of the component, a datum plane made in context drawn on it, a sketch
 * on its XY plane drawn on it where all of the work part is seen through its placement.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function workpartdatums(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const viewport = page.locator('[data-testid="viewport"]');
  /** @returns {Promise<{ planes: { id: number; origin: number[]; normal: number[] }[]; systems: { id: number; origin: number[] }[] }>} */
  const places = async () => JSON.parse((await viewport.getAttribute("data-datum-places")) || '{"planes":[],"systems":[]}');
  const near = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.every((value, k) => Math.abs(value - b[k]) < 1e-3);
  const waitFor = async (/** @type {() => Promise<boolean>} */ condition) => {
    for (let tries = 0; tries < 60 && !(await condition()); tries++) await page.waitForTimeout(200);
    return condition();
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string} */ name, /** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await okAndWait(page, "Block (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await block("wdbase", ["80", "60", "5"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("wdplate", ["40", "30", "5"]);

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["wdbase", "wdplate"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).last().click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  const move = page.getByRole("dialog", { name: "Move Component" });
  for (const [vector, distance] of [["+X", "20"], ["+Y", "15"], ["+Z", "5"]]) {
    await page.getByRole("tab", { name: "Assembly Navigator" }).click();
    await row("wdplate").click();
    await tab(page, "Assemblies");
    await button(page, "Move Component").click();
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption(vector);
    await move.getByLabel("Distance").fill(distance);
    await button(page, "OK").click();
    await expectStatus(page, "wdplate moved");
    await settled(page);
  }
  check((await row("wdplate").getAttribute("data-origin")) === "20,15,5", `the plate should be at 20,15,5, it is at ${await row("wdplate").getAttribute("data-origin")}`);

  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("wdplate").dblclick();
  await expectStatus(page, "wdplate is the work part");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await parts.getByText("Block (1)", { exact: true }).waitFor();
  await tab(page, "Home");
  await page.keyboard.press("Control+f");
  await settled(page);

  // A datum plane made in the work part, Z = 10 in the plate: 15 above the origin of the assembly.
  await button(page, "Datum Plane").click();
  await page.getByRole("dialog", { name: "Datum Plane" }).getByLabel("Type", { exact: true }).selectOption("byCoefficients");
  await field(page, "d", "10");
  await page.waitForTimeout(600);
  await okAndWait(page, "Datum Plane (2)");
  const isMade = (/** @type {{ origin: number[]; normal: number[] }} */ plane) => Math.abs(plane.origin[2] - 15) < 1e-3 && Math.abs(Math.abs(plane.normal[2]) - 1) < 1e-3;
  const planePlaced = await waitFor(async () => (await places()).planes.some(isMade));
  check(planePlaced, `the datum plane made in the work part should be drawn at z 15: ${JSON.stringify((await places()).planes)}`);
  const made = (await places()).planes.find(isMade);
  check(made !== undefined && made.origin[0] >= 20 && made.origin[0] <= 60 && made.origin[1] >= 15 && made.origin[1] <= 45, `the datum plane should be drawn over the plate: ${JSON.stringify(made)}`);
  await settled(page);
  await shot("work-part-datum-plane");

  // The Datum Coordinate System of the work part at the corner of the plate, none other there but the base's at the origin.
  const csysPlaced = await waitFor(async () => (await places()).systems.some((system) => near(system.origin, [20, 15, 5])));
  check(csysPlaced, `the DCS of the work part should be drawn at 20,15,5: ${JSON.stringify((await places()).systems)}`);
  await shot("work-part-csys");

  // A sketch on the XY plane of the plate, picked in the graphics window: a circle drawn in it lies at z 5.
  // The plane lies on the bottom face of the plate: the Type Filter Datum reaches it behind the face.
  await button(page, "Sketch").click();
  await page.getByRole("dialog", { name: "Create Sketch" }).waitFor();
  await page.getByLabel("Type Filter").selectOption("datum");
  await frames(page);
  const at = await hoverUntil(page, /^componentDatum:XY Plane of DCS \(0\) of wdplate$/, 8);
  await clickAt(page, at.x, at.y);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await button(page, "OK").click();
  await page.getByRole("button", { name: "Finish Sketch", exact: true }).waitFor();
  await settled(page);
  const box = await viewportBox(page);
  await button(page, "Circle").click();
  await clickAt(page, box.cx, box.cy);
  await page.mouse.move(box.cx + 10, box.cy + 4);
  await frames(page);
  await clickAt(page, box.cx + 30, box.cy);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shot("sketch-on-work-part-xy");
  await finishSketch(page);
  const flat = async () => {
    const bounds = ((await viewport.getAttribute("data-sketch-bounds")) ?? "").split(",").map(Number);
    return bounds.length === 6 && Math.abs(bounds[2] - 5) < 1e-3 && Math.abs(bounds[5] - 5) < 1e-3;
  };
  check(await waitFor(flat), `the sketch on the XY plane of the plate should be drawn at z 5, it spans ${await viewport.getAttribute("data-sketch-bounds")}`);
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("work-part-sketch");

  // The Part Navigator's Datum Coordinate System is the work part's: its toggles act where the plate is,
  // the assembly's system at the origin keeps its planes.
  const plateSystem = async () => (await places()).systems.find((/** @type {{ origin: number[] }} */ system) => near(system.origin, [20, 15, 5]));
  const expectPlaces = async (/** @type {(p: any, plate: any) => boolean} */ condition, /** @type {string} */ what) => {
    const ok = await waitFor(async () => condition(await places(), await plateSystem()));
    check(ok, `${what}: ${await viewport.getAttribute("data-datum-places")}`);
  };
  await openDcs(page);
  await parts.getByRole("button", { name: "Hide Datum Plane XY" }).click();
  await expectPlaces((p, plate) => plate !== undefined && !plate.planes.includes("XY") && p.absolute.includes("XY"), "XY hidden from the navigator should hide the plate's XY, not the assembly's");
  await parts.getByRole("button", { name: "Show Datum Plane XY" }).waitFor();
  await shot("work-part-xy-hidden");
  await parts.getByLabel("Show DCS").uncheck();
  await expectPlaces((p, plate) => plate === undefined && p.shown === true && p.absolute.length === 3, "the DCS hidden from the navigator should be the plate's alone");
  await shot("work-part-csys-hidden");
  await parts.getByLabel("Show DCS").check();
  await parts.getByRole("button", { name: "Show Datum Plane XY" }).click();
  await expectPlaces((p, plate) => plate !== undefined && plate.planes.length === 3, "the plate's system should be shown whole again");
  // Hidden from the graphics window: the plate's XZ plane selected there, then Hide (Ctrl+B).
  await page.getByLabel("Type Filter").selectOption("datum");
  await frames(page);
  await hoverUntil(page, /^componentDatum:XZ Plane of DCS \(0\) of wdplate$/, 8);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press("Control+b");
  await expectPlaces((p, plate) => plate !== undefined && !plate.planes.includes("XZ") && p.absolute.includes("XZ"), "XZ hidden in the view should hide the plate's XZ, not the assembly's");
  await openDcs(page);
  await parts.getByRole("button", { name: "Show Datum Plane XZ" }).waitFor();
  await parts.getByRole("button", { name: "Show Datum Plane XZ" }).click();
  await expectPlaces((p, plate) => plate !== undefined && plate.planes.length === 3, "the plate's XZ should be shown again from the navigator");
  await page.getByLabel("Type Filter").selectOption("none");

  // The assembly its own work part again, its components shown as Entire Part, then in a group beside the
  // base displayed: the window of the assembly draws the datums of its components where they are.
  const tabs = page.getByRole("tablist", { name: "Open parts" });
  const assemblyDoc = (await tabs.getByRole("tab", { selected: true }).getAttribute("data-doc")) ?? "";
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await page.getByTestId("assembly-root").dblclick();
  await expectStatus(page, "The assembly is the work part");
  // The assembly the work part, the navigator's toggles are those of its own system at the origin again.
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await openDcs(page);
  await parts.getByRole("button", { name: "Hide Datum Plane XY" }).click();
  await expectPlaces((p) => !p.absolute.includes("XY"), "XY hidden from the navigator of the assembly should hide the assembly's XY");
  await shot("assembly-xy-hidden");
  await parts.getByRole("button", { name: "Show Datum Plane XY" }).click();
  await expectPlaces((p) => p.absolute.length === 3, "the assembly's XY should be shown again");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  for (const name of ["wdbase", "wdplate"]) {
    await row(name).click({ button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: /Replace Display Set/ }).hover();
    await page.getByRole("menu", { name: "Replace Display Set" }).getByRole("menuitem", { name: /Entire Part/ }).click();
    await expectStatus(page, `${name} shows Entire Part`);
  }
  // The assembly's tab dragged onto the right edge of its group: two groups side by side; the base displayed.
  await tabs.getByRole("tab", { name: /^wdbase/ }).click();
  // A drop or a click made while the layout is still changing can be lost, and the conditions below are states
  // that nothing flips back: each step is repeated until its state shows, with a bounded number of attempts.
  const groups = page.locator('[aria-label="Graphics windows"] section[data-group]');
  const assemblyGroup = page.locator(`section[data-group][data-window-doc="${assemblyDoc}"]`);
  for (let attempt = 0; attempt < 5 && (await groups.count()) < 2; attempt++) {
    await page.locator(`[aria-label="Graphics windows"] [role="tab"][data-doc="${assemblyDoc}"]`).dragTo(page.locator('[aria-label="Graphics windows"] [data-dock="right"]').first(), { force: true });
    await waitFor(async () => (await groups.count()) >= 2);
  }
  check((await groups.count()) >= 2, "the assembly's tab dropped on the right edge should make a second group");
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.getByRole("tab", { name: /^wdbase/ }).click();
    if (await waitFor(async () => (await assemblyGroup.getAttribute("data-active")) === "false")) break;
  }
  check((await assemblyGroup.getAttribute("data-active")) === "false", "the assembly beside the base should not be the active window");
  const beside = page.locator(`[aria-label="Graphics windows"] section[data-window-doc="${assemblyDoc}"] [data-testid="viewport-window"]`);
  const besidePlaces = async () => JSON.parse((await beside.getAttribute("data-datum-places")) || '{"planes":[],"systems":[]}');
  const tiled = await waitFor(async () => (await besidePlaces()).systems.some((/** @type {{ origin: number[] }} */ system) => near(system.origin, [20, 15, 5])));
  check(tiled, `the assembly beside should draw the DCS of the plate at 20,15,5: ${await beside.getAttribute("data-datum-places")}`);
  await settled(page);
  await shot("assembly-beside-with-component-datums");
}
