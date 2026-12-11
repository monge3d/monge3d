// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, file, field, frames, more, okAndWait, settled, viewportBox } from "./helpers.js";

/**
 * Top-down commands of the Assemblies tab: a plate modelled alone gets a New Parent that holds it
 * and is displayed instead; Add Component with Snap shows a pin translucent under the cursor,
 * snapped onto the top face of the plate, and places it where the click was; New Component adds an
 * empty part at the origin; the assembly is saved with its three parts. Made the work part, the
 * cover takes a pin, which Undo takes out again.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblynew(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const origin = async (/** @type {string} */ name) => (await row(name).getAttribute("data-origin")) ?? "";
  const viewport = page.locator('[data-testid="viewport"]');
  const placingAt = async () => (await viewport.getAttribute("data-placing-at")) ?? "";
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
  await block("pin", ["10", "10", "30"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("plate", ["100", "60", "10"]);

  // The Assemblies application, over the plate: the tab and its groups.
  await page.getByRole("tab", { name: "Application", exact: true }).click();
  await button(page, "Assemblies").click();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "New Parent").waitFor();
  await shot("assemblies-tab");

  // New Parent: an assembly holding the plate, displayed in its place.
  await button(page, "New Parent").click();
  const parent = page.getByRole("dialog", { name: "New Parent" });
  await parent.getByLabel("Name").fill("bench");
  await parent.getByRole("button", { name: "OK" }).click();
  await expectStatus(page, "New parent bench");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("plate").waitFor();
  check((await origin("plate")) === "0,0,0", `the plate should stay at the origin, it is at ${await origin("plate")}`);
  check((await tree.getByRole("treeitem").count()) >= 1, "the new parent should list the plate");
  await settled(page);
  await shot("new-parent");

  // Add Component, Snap by default: the pin follows the cursor and snaps onto the top face of the plate.
  await button(page, "Add Component").click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  check((await add.getByLabel("Assembly Location").inputValue()) === "snap", "Snap should be the default Assembly Location");
  await add.getByRole("option", { name: "pin", exact: true }).click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="viewport"]')?.getAttribute("data-placing-at") ?? "") !== "");
  check((await placingAt()) === "0,0,0", `before the cursor comes in, the pin should wait at the origin, it is at ${await placingAt()}`);
  const box = await viewportBox(page);
  let over = null;
  const tries = [];
  for (let ring = 0; ring <= 8; ring++) for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) if (Math.max(Math.abs(i), Math.abs(j)) === ring) tries.push([i * 30, j * 30]);
  for (const [dx, dy] of tries) {
    const at = { x: box.cx + dx, y: box.cy + dy };
    await page.mouse.move(at.x, at.y);
    await frames(page);
    if (/,10$/.test(await placingAt())) {
      over = at;
      break;
    }
  }
  if (!over) await shot("add-snap-not-found");
  check(over !== null, `the pin should snap onto the top face of the plate (z = 10) somewhere near the centre, it is at ${await placingAt()}`);
  if (!over) return;
  const snapped = await placingAt();
  await shot("add-snap-following");

  // A click places the anchor; moving on no longer moves the pin.
  await page.mouse.down();
  await page.mouse.up();
  await frames(page);
  await page.mouse.move(box.cx + 150, box.cy + 120);
  await frames(page);
  await frames(page);
  check((await placingAt()) === snapped, `the pin should stay where the click put it (${snapped}), it is at ${await placingAt()}`);

  // Reverse Z, then back to the snapped orientation.
  await add.getByRole("button", { name: "Reverse Z Direction" }).click();
  await frames(page);
  await shot("add-snap-reversed");
  await add.getByRole("button", { name: "Reset to Snapped Orientation" }).click();
  await add.getByRole("button", { name: "OK" }).click();
  await row("pin").waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("li[data-component-id]")].some((each) => /,10$/.test(each.getAttribute("data-origin") ?? "")));
  const placed = await origin("pin");
  check(placed === snapped, `the pin should be placed where it was snapped (${snapped}), it is at ${placed}`);
  await settled(page);
  await shot("add-snap-placed");

  // New Component: an empty part, a component of the assembly at the origin.
  await button(page, "New Component").click();
  const created = page.getByRole("dialog", { name: "New Component" });
  await created.getByLabel("Name", { exact: true }).fill("cover");
  await shot("new-component-dialog");
  await created.getByRole("button", { name: "OK" }).click();
  await expectStatus(page, "New component cover");
  await row("cover").waitFor();
  check((await origin("cover")) === "0,0,0", `the new component should be at the origin, it is at ${await origin("cover")}`);
  check((await tree.getByRole("treeitem").count()) === 3, `the assembly should hold three components, it lists ${await tree.getByRole("treeitem").count()}`);
  await shot("new-component");

  // Saved with its three parts; the plate is in it unchanged.
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("bench");
  const download = page.waitForEvent("download");
  await button(page, "OK").click();
  const saved = await download;
  await expectStatus(page, "Assembly saved as bench.mprt");
  const content = JSON.parse(await readFile((await saved.path()) ?? "", "utf8"));
  check(content.format === "monge3d-assembly", "the file should be an assembly file");
  const names = content.parts.map((/** @type {{ name: string }} */ each) => each.name);
  check(["bench", "plate", "pin", "cover"].every((name) => names.includes(name)), `the file should hold bench, plate, pin and cover, it holds ${names.join(", ")}`);
  const plate = content.parts.find((/** @type {{ name: string }} */ each) => each.name === "plate");
  check(plate?.content.features?.length === 1, "the plate should keep its one feature");

  // With the cover as the work part, a pin added goes into the cover, and Undo takes that pin out again.
  const listed = async () => tree.getByRole("treeitem").count();
  await row("cover").dblclick();
  await expectStatus(page, "cover is the work part");
  const before = await listed();
  await button(page, "Add Component").click();
  await add.getByRole("option", { name: "pin", exact: true }).click();
  await add.getByLabel("Assembly Location").selectOption("absolute");
  await add.getByRole("button", { name: "OK" }).click();
  await expectStatus(page, "pin added to the assembly");
  // The cover has a child now, closed like every subassembly: its triangle shows the pin.
  await tree.getByRole("button", { name: "Expand cover" }).click();
  await page.waitForFunction((count) => document.querySelectorAll('[role="tree"][aria-label="Components"] [role="treeitem"]').length > count, before, { timeout: 10000 }).catch(() => {});
  check((await listed()) === before + 1, `the pin should be listed under the cover: ${before} rows before, ${await listed()} after`);
  await settled(page);
  await shot("added-to-work-part");
  await page.keyboard.press("Control+z");
  await page.waitForFunction((count) => document.querySelectorAll('[role="tree"][aria-label="Components"] [role="treeitem"]').length === count, before, { timeout: 10000 }).catch(() => {});
  check((await listed()) === before, `Undo should take the pin out of the cover: ${before} rows expected, ${await listed()} listed`);
  check((await origin("cover")) === "0,0,0", "Undo should leave the cover where it is");

  // Opened in a window of its own, the empty cover is a part: its tab carries the part icon, not the assembly one.
  await row("cover").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Open in Window" }).click();
  const coverTab = page.locator("[data-tab-window]").filter({ hasText: "cover" });
  await coverTab.first().waitFor();
  await settled(page);
  check((await coverTab.first().getAttribute("data-icon")) === "part", `the new component's tab should show the part icon, it shows ${await coverTab.first().getAttribute("data-icon")}`);
  await shot("new-component-tab");
}
