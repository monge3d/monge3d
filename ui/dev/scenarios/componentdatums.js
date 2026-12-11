// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, frames, hoverUntil, more, okAndWait, orient, probe, screenOf, settled, viewportBox, typePoint } from "./helpers.js";

/**
 * The datums of components in the graphics window: drawn where each component is, designated there
 * by Assembly Constraints under the Type Filter Datum, a Distance made between two of them. Fit
 * frames a component moved away; a round face gives Concentric the circle nearest the click; a
 * constraint clicked in the Constraints folder shows its objects.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function componentdatums(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const origin = async (/** @type {string} */ name) => (await row(name).getAttribute("data-origin")) ?? "";
  const expectOrigin = async (/** @type {string} */ name, /** @type {RegExp} */ expected) => {
    for (let attempt = 0; attempt < 50 && !expected.test(await origin(name)); attempt++) await page.waitForTimeout(200);
    check(expected.test(await origin(name)), `${name} should be at ${expected}, it is at ${await origin(name)}`);
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const cylinder = async (/** @type {string} */ name, /** @type {string} */ diameter, /** @type {string} */ height) => {
    await more(page, "Cylinder");
    await field(page, "Diameter", diameter);
    await field(page, "Height", height);
    await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
    await okAndWait(page, "Cylinder (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await cylinder("disc", "60", "10");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await cylinder("pin", "10", "30");

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["disc", "pin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);
  for (const name of ["disc", "pin"]) {
    await row(name).click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Context menu" });
    await menu.getByRole("menuitem", { name: /Replace Display Set/ }).hover();
    await page.getByRole("menu", { name: "Replace Display Set" }).getByRole("menuitem", { name: /Entire Part/ }).click();
    await expectStatus(page, `${name} shows Entire Part`);
  }

  // The pin moved 100 along X; Fit then frames both components, the far one whole.
  await row("pin").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("100");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await expectOrigin("pin", /^100,0,0$/);
  // The disc moved off the origin, where its Datum Coordinate System would lie on that of the assembly.
  await page.keyboard.press("Escape");
  await row("disc").click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+Y");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await expectOrigin("disc", /^0,50,0$/);
  await page.keyboard.press("Escape");
  await settled(page);
  await page.keyboard.press("Control+f");
  await settled(page);
  // Nothing of either component on a ring just inside the border of the graphics window.
  const box = await viewportBox(page);
  const [left, top, right, bottom] = [box.cx - box.width / 2 + 6, box.cy - box.height / 2 + 6, box.cx + box.width / 2 - 6, box.cy + box.height / 2 - 6];
  const ring = [];
  for (let x = left; x <= right; x += 14) ring.push([x, top], [x, bottom]);
  for (let y = top; y <= bottom; y += 14) ring.push([left, y], [right, y]);
  const cut = [];
  for (const [x, y] of ring) {
    await page.mouse.move(x, y);
    await frames(page);
    const under = (await probe(page)) ?? "";
    if (/^face:/.test(under)) cut.push(`${under} at ${Math.round(x)},${Math.round(y)}`);
  }
  check(cut.length === 0, `after Fit nothing should touch the border of the graphics window, found ${cut.slice(0, 4).join("; ")}`);
  await hoverUntil(page, /^face:[4-6]$/, 16);
  await shot("fit-moved-component");

  // Fix the disc, then a Distance between the XY planes of the two components, designated in the graphics window.
  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  await dialog.getByRole("radio", { name: "Fix" }).click();
  await row("disc").click();
  await dialog.getByText("Component disc").waitFor();
  await button(page, "Apply").click();
  await folder.getByRole("treeitem").filter({ hasText: /^Fix \(disc\)/ }).waitFor();
  await dialog.getByRole("radio", { name: "Distance" }).click();
  await page.getByLabel("Type Filter").selectOption("datum");
  await frames(page);
  for (const name of ["disc", "pin"]) {
    await hoverUntil(page, new RegExp(`^componentDatum:XY Plane of DCS \\(0\\) of ${name}$`), 8);
    await page.mouse.down();
    await page.mouse.up();
    await dialog.getByText(`XY Plane of DCS (0) of ${name}`).first().waitFor();
  }
  await dialog.getByRole("textbox", { name: "Distance" }).fill("40");
  await frames(page);
  await shot("distance-datums-in-view");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await expectOrigin("pin", /^100,0,-?40$/);
  const distance = folder.getByRole("treeitem").filter({ hasText: /^Distance/ });
  await distance.waitFor();
  check((await distance.getAttribute("data-status")) === "solved", `the Distance between datum planes should be solved, it is ${await distance.getAttribute("data-status")}`);
  await page.getByLabel("Type Filter").selectOption("none");
  await page.keyboard.press("Control+f");
  await settled(page);

  // A click on the Distance in the Constraints folder selects it and highlights its two planes.
  await distance.click();
  check((await distance.getAttribute("aria-selected")) === "true", "the Distance should be selected in the Constraints folder");
  await frames(page);
  await shot("constraint-objects-highlighted");
  // Redefined, its stored objects are named for what they are.
  await distance.dblclick();
  await dialog.getByText("XY Plane of DCS (0) of pin").first().waitFor();
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });
  await distance.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await distance.waitFor({ state: "detached" });

  // Concentric by round faces, each clicked near one end: the pin's side near its top, the disc's
  // near its bottom. The circles nearest the clicks put the top of the pin on the bottom of the disc.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Assembly Constraints").click();
  await dialog.getByRole("radio", { name: "Concentric" }).click();
  await orient(page, "Front");
  await settled(page);
  const clickNear = async (/** @type {RegExp} */ faces, /** @type {number} */ dy) => {
    const at = await hoverUntil(page, faces, 8);
    const name = await probe(page);
    let last = at.y;
    for (let y = at.y + dy; Math.abs(y - at.y) < 600; y += dy) {
      await page.mouse.move(at.x, y);
      await frames(page);
      if ((await probe(page)) !== name) break;
      last = y;
    }
    await page.mouse.move(at.x, last - dy);
    await frames(page);
    check((await probe(page)) === name, `the click near the end of ${name} should still be on it`);
    await page.mouse.down();
    await page.mouse.up();
  };
  await clickNear(/^face:[4-6]$/, -3);
  await dialog.getByText("Circular Edge of pin (from its face)").waitFor();
  await clickNear(/^face:[1-3]$/, 3);
  await dialog.getByText("Circular Edge of disc (from its face)").waitFor();
  await frames(page);
  await shot("concentric-near-ends");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await expectOrigin("pin", /^0,50,-30$/);
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("concentric-made");

  // Move Component takes the centre of a circular edge clicked well off its quadrants, never a point of its rim.
  await orient(page, "Bottom");
  await page.keyboard.press("Control+f");
  await settled(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await row("pin").click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("pointToPoint");
  const rim = await screenOf(page, [5 * Math.SQRT1_2, 50 + 5 * Math.SQRT1_2, -30]);
  await page.mouse.move(rim.x + 2, rim.y);
  await frames(page);
  await page.mouse.move(rim.x, rim.y);
  await page.getByRole("status", { name: "Snap: Arc Center" }).waitFor({ timeout: 4000 });
  await clickAt(page, rim.x, rim.y);
  await move.getByText("From: Arc Center (0, 50, -30)").waitFor();
  await frames(page);
  await shot("move-from-circle-centre");
  await page.keyboard.press("Escape");
  await move.waitFor({ state: "detached" });

  // A plane of a component, clicked with the assembly as the work part, stands for its component: the
  // shortcut toolbar offers the component's entries, not a sketch the assembly cannot place on it.
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);
  const toolbar = page.getByRole("toolbar", { name: "Shortcut toolbar" });
  const pinPlane = /^componentDatum:XY Plane of DCS \(0\) of pin$/;
  // The Type Filter Datum reaches the plane where it lies on the end face of the pin.
  await page.getByLabel("Type Filter").selectOption("datum");
  let at = await hoverUntil(page, pinPlane, 8);
  await clickAt(page, at.x, at.y);
  await toolbar.getByRole("button", { name: "Make Work Part", exact: true }).waitFor();
  check((await toolbar.getByRole("button", { name: "Sketch", exact: true }).count()) === 0, "a plane of a component should not offer Sketch while the assembly is the work part");
  await shot("component-plane-bar");
  await toolbar.getByRole("button", { name: "Make Work Part", exact: true }).click();
  await expectStatus(page, "pin is the work part");
  await settled(page);
  // The component the work part, its plane is sketched on from the toolbar.
  at = await hoverUntil(page, pinPlane, 8);
  await clickAt(page, at.x, at.y);
  await toolbar.getByRole("button", { name: "Sketch", exact: true }).click();
  await page.getByRole("dialog", { name: "Create Sketch" }).waitFor();
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await frames(page);
  await shot("work-part-plane-sketch");
  await page.keyboard.press("Escape");
  await page.getByLabel("Type Filter").selectOption("none");
}
