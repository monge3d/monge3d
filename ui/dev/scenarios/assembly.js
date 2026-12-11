// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, file, frames, hoverUntil, more, okAndWait, settled } from "./helpers.js";

/**
 * Placing parts, as the first step of Assemblies: a casing and a bolt modelled in the session,
 * a new assembly, both added from the Loaded Parts (the bolt with Placement Move), the bolt moved by Distance, Angle and a drag
 * of a Dynamic handle, hidden and shown again from its check box, then the assembly saved with its
 * parts in one file, found again after a reload of the page and opened again from that file.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assembly(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const origin = async (/** @type {string} */ name) => (await row(name).getAttribute("data-origin")) ?? "";
  const expectOrigin = async (/** @type {string} */ name, /** @type {string} */ expected) => {
    await page.waitForFunction(([selector, value]) => [...document.querySelectorAll(selector)].some((each) => each.getAttribute("data-origin") === value), [`li[data-component-id]`, expected]);
    check((await origin(name)) === expected, `${name} should be at ${expected}, it is at ${await origin(name)}`);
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
  await block("casing", ["120", "80", "40"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("bolt", ["10", "10", "50"]);

  // File > New Assembly: the Assemblies tab and the Assembly Navigator appear.
  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).waitFor();
  await page.getByLabel("Assembly Navigator").getByText("No components", { exact: false }).waitFor();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();

  // Add Component from the Loaded Parts, at the origin: the part is shown translucent before OK.
  await button(page, "Add Component").click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  await add.getByRole("option", { name: "casing" }).click();
  await page.waitForTimeout(400);
  await shot("add-component-casing");
  await button(page, "OK").click();
  await row("casing").waitFor();
  // Placement Move: Move Component opens on the component just added; the Reference Set offers the sets of every part.
  await button(page, "Add Component").click();
  await add.getByRole("option", { name: "bolt" }).click();
  await add.getByRole("combobox", { name: "Placement" }).selectOption("move");
  for (const name of ["Model", "Entire Part", "Empty"]) await add.getByRole("combobox", { name: "Reference Set" }).locator("option", { hasText: name }).waitFor({ state: "attached" });
  await shot("add-component-placement");
  await button(page, "OK").click();
  await row("bolt").waitFor();
  const placed = page.getByRole("dialog", { name: "Move Component" });
  await placed.waitFor();
  await settled(page);
  await shot("add-component-placed-move");
  await placed.getByRole("button", { name: "Cancel" }).click();
  await placed.waitFor({ state: "detached" });
  await expectOrigin("bolt", "0,0,0");

  // Move Component: Distance along X, then a quarter turn about Z through its origin.
  await row("bolt").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("30");
  await button(page, "Apply").click();
  await expectOrigin("bolt", "30,0,0");
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+Y");
  await move.getByLabel("Distance").fill("20");
  await button(page, "Apply").click();
  await expectOrigin("bolt", "30,20,0");
  await move.getByLabel("Motion").selectOption("angle");
  await move.getByLabel("Specify Vector").selectOption("+Z");
  await move.getByLabel("Angle").fill("45");
  await button(page, "Apply").click();
  await expectStatus(page, "bolt moved");
  await expectOrigin("bolt", "30,20,0");

  // Delta XYZ there and back; the Copy and Collision Detection blocks.
  await move.getByLabel("Motion").selectOption("delta");
  await move.getByLabel("XC").fill("5");
  await button(page, "Apply").click();
  await expectOrigin("bolt", "35,20,0");
  await move.getByLabel("XC").fill("-5");
  await button(page, "Apply").click();
  await expectOrigin("bolt", "30,20,0");
  await move.getByLabel("Collision Action").selectOption("stop");
  await shot("move-delta-collision");
  await move.getByLabel("Collision Action").selectOption("none");
  await move.getByLabel("Mode").selectOption("copy");
  await move.getByLabel("Number of Copies").fill("3");
  check((await move.getByLabel("Collision Action").count()) === 0, "Collision Detection should be hidden while copying");
  await shot("move-copy");
  await move.getByLabel("Mode").selectOption("none");
  await move.getByLabel("Motion").selectOption("csysToCsys");
  await move.getByLabel("To CSYS").waitFor();
  await move.getByLabel("Motion").selectOption("threePoints");
  await move.getByText("Specify Pivot Point").waitFor();

  // Dynamic: the handles stand at the bolt; dragging the Z arrow lifts it.
  await move.getByLabel("Motion").selectOption("dynamic");
  await frames(page);
  await shot("move-dynamic-handles");
  const at = await hoverUntil(page, /^handle:53$/, 6);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y - 60, { steps: 12 });
  await frames(page);
  await page.mouse.up();
  await frames(page);
  await shot("move-dynamic-dragged");
  // The handles went up with the bolt.
  const again = await hoverUntil(page, /^handle:53$/, 6);
  check(again.y < at.y - 20, `the Z arrow should have followed the bolt: it was at ${at.y}, it is at ${again.y}`);
  await button(page, "OK").click();
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-component-id]")].some((each) => /^30,20,[1-9]/.test(each.getAttribute("data-origin") ?? "")));
  const lifted = await origin("bolt");
  check(/^30,20,\d+$/.test(lifted) && Number(lifted.split(",")[2]) > 0, `the drag should lift the bolt, it is at ${lifted}`);
  await settled(page);
  await shot("bolt-moved");

  // Hidden from its check box, then shown again.
  await page.getByRole("checkbox", { name: "Show bolt" }).click();
  await expectStatus(page, "bolt hidden");
  await settled(page);
  await shot("bolt-hidden");
  await page.getByRole("checkbox", { name: "Show bolt" }).click();
  await expectStatus(page, "bolt shown");

  // Saved with its parts in one file.
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("carter");
  const download = page.waitForEvent("download");
  await button(page, "OK").click();
  const saved = await download;
  await expectStatus(page, "Assembly saved as carter.mprt");
  const content = await readFile((await saved.path()) ?? "", "utf8");
  check(JSON.parse(content).format === "monge3d-assembly", "the assembly file should hold its parts");

  // A reload of the page brings the assembly back, its components where they were.
  await page.reload();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("bolt").waitFor();
  await expectOrigin("bolt", lifted);
  await expectOrigin("casing", "0,0,0");
  await settled(page);
  await shot("reloaded");

  // File > Open of the assembly file.
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "carter.mprt", mimeType: "application/json", buffer: Buffer.from(content) });
  // The assembly is open already: the file replaces it after the question; the navigator is chosen once it is displayed, or displaying it resets the panel.
  await page.getByRole("alertdialog", { name: "Open" }).getByRole("button", { name: "Replace" }).click();
  await page.getByRole("tablist", { name: "Open parts" }).getByRole("tab", { name: "carter" }).waitFor();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("bolt").waitFor();
  await expectOrigin("bolt", lifted);
  await settled(page);
  await shot("reopened");
}
