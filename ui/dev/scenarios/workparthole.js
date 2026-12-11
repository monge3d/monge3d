// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, finishSketch, hoverUntil, more, okAndWait, orient, settled, tab, viewportBox } from "./helpers.js";

/**
 * A hole made in context: a plate standing on a base, moved off the origin of the assembly, made
 * the work part; Hole, Sketch Section on the top of the plate picked in the assembly, a point at
 * its middle, Finish back to the Hole dialog. The preview stands on the plate, the hole goes into
 * the plate in its own coordinates, and the plate's own tab shows it too.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function workparthole(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const viewport = page.locator('[data-testid="viewport"]');
  const volume = parts.getByTestId("volume");
  const expectVolume = async (/** @type {string} */ value) => {
    for (let tries = 0; tries < 60 && !(await volume.innerText().catch(() => "")).includes(value); tries++) await page.waitForTimeout(250);
    check((await volume.innerText()).includes(value), `the plate should be ${value} mm3, it is ${await volume.innerText()}`);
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
  await block("hbase", ["80", "60", "5"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("hplate", ["40", "30", "10"]);

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["hbase", "hplate"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).last().click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  const move = page.getByRole("dialog", { name: "Move Component" });
  const moveBy = async (/** @type {string} */ vector, /** @type {string} */ distance) => {
    await row("hplate").click();
    await button(page, "Move Component").click();
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption(vector);
    await move.getByLabel("Distance").fill(distance);
    await button(page, "OK").click();
    await expectStatus(page, "hplate moved");
    await settled(page);
  };
  // The plate in the middle of the base and on it: x 20 to 60, y 15 to 45, z 5 to 15.
  await moveBy("+X", "20");
  await moveBy("+Y", "15");
  await moveBy("+Z", "5");
  await orient(page, "Top");
  await page.keyboard.press("Control+f");
  await settled(page);
  check((await viewport.getAttribute("data-component-bounds")) === "0,0,0,80,60,15", `the base and the plate should span 0,0,0 to 80,60,15: ${await viewport.getAttribute("data-component-bounds")}`);

  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("hplate").dblclick();
  await expectStatus(page, "hplate is the work part");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await parts.getByText("Block (1)", { exact: true }).waitFor();
  await expectVolume("12000");
  await tab(page, "Home");

  // Hole, then Sketch Section: the top of the plate picked in the assembly, a point at its middle.
  await button(page, "Hole").click();
  const hole = page.getByRole("dialog", { name: "Hole" });
  await hole.getByRole("button", { name: "Sketch Section" }).click();
  await page.getByRole("dialog", { name: "Create Sketch" }).waitFor();
  const top = await hoverUntil(page, /^component:hplate:face:\d+$/, 12);
  await clickAt(page, top.x, top.y);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await button(page, "OK").click();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  const face = await viewportBox(page);
  await button(page, "Point").click();
  await clickAt(page, face.cx, face.cy);
  await page.keyboard.press("Escape");
  await shot("hole-sketch-in-work-part");
  await finishSketch(page);
  await hole.getByText("Specify Point (1)").waitFor();
  await parts.getByText("Sketch (2)", { exact: true }).waitFor();
  await field(page, "Diameter", "6");
  // The preview of the default diameter is already up: wait for the one of the diameter just typed.
  await page.waitForFunction(
    () => {
      const view = document.querySelector('[data-testid="viewport"]');
      const [x0 = 0, , , x1 = 0] = (view?.getAttribute("data-preview-bounds") ?? "").split(",").map(Number);
      return view?.getAttribute("data-preview") === "tool" && Math.abs(x1 - x0 - 6) < 0.05;
    },
    undefined,
    { timeout: 10000 },
  );
  // The tool of the hole, in the axes of the assembly: 6 across, through the plate from z 15 down to z 5, within its outline.
  const bounds = ((await viewport.getAttribute("data-preview-bounds")) ?? "").split(",").map(Number);
  const [x0 = 0, y0 = 0, z0 = 0, x1 = 0, y1 = 0, z1 = 0] = bounds;
  check(bounds.length === 6 && Math.abs(x1 - x0 - 6) < 0.05 && Math.abs(y1 - y0 - 6) < 0.05, `the preview should be a bore 6 across: ${bounds.join(",")}`);
  check(x0 > 20 && x1 < 60 && y0 > 15 && y1 < 45, `the preview should stand inside the plate, x 20 to 60 and y 15 to 45 in the assembly: ${bounds.join(",")}`);
  check(z0 <= 5.01 && z0 >= 4 && z1 >= 14.99, `the preview should go through the plate, z 5 to 15 in the assembly: ${bounds.join(",")}`);
  await settled(page);
  await shot("hole-preview-in-work-part");
  await okAndWait(page, "Simple Hole (3)");
  // 40 x 30 x 10 less a bore 6 across and 10 deep: 12000 - 90 pi.
  await expectVolume("11717.26");
  check((await viewport.getAttribute("data-component-bounds")) === "0,0,0,80,60,15", `the hole should change neither component's extent: ${await viewport.getAttribute("data-component-bounds")}`);
  await shot("hole-in-work-part");

  // The plate's own tab: the hole is in the part, where the sketch put it.
  const tabs = page.getByRole("tablist", { name: "Open parts" }).getByRole("tab");
  await tabs.filter({ hasText: "hplate" }).filter({ hasNotText: " in " }).first().click();
  await parts.getByText("Simple Hole (3)", { exact: true }).waitFor();
  await expectVolume("11717.26");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("hole-in-part-tab");
}
