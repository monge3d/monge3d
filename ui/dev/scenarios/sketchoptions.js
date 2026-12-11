// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, frames, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * Options of the sketch curve commands: Polygon by its side length and by its inscribed radius, a
 * typed rotation held as typed, by the line from the centre to the first corner,
 * Chamfer Asymmetric and Offset and Angle, Offset Curve symmetric with several copies.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchoptions(page, shot) {
  await sketchOn(page, /^datum:XY/);
  const { cx, cy } = await viewportBox(page);
  /** @type {Steps} */
  const steps = {
    page,
    shot,
    at: (x, y) => [cx + x, cy - y],
    click: (x, y) => clickAt(page, cx + x, cy - y),
    move: async (x, y) => {
      await page.mouse.move(cx + x, cy - y);
      await frames(page);
    },
  };
  await polygonSizes(steps);
  await chamferMethods(steps);
  await offsetCopies(steps);
}

/**
 * @typedef {object} Steps
 * @property {import("playwright").Page} page
 * @property {(name: string) => Promise<void>} shot
 * @property {(x: number, y: number) => [number, number]} at
 * @property {(x: number, y: number) => Promise<void>} click
 * @property {(x: number, y: number) => Promise<void>} move
 */

/** @param {Steps} steps */
async function polygonSizes({ page, shot, click, move }) {
  await page.keyboard.press("p");
  const dialog = page.getByRole("dialog", { name: "Polygon" });
  await dialog.getByRole("combobox", { name: "Size" }).selectOption("side");
  await click(-250, 150);
  await page.keyboard.type("20");
  await move(-200, 170);
  await shot("polygon-side-length-preview");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Dimension 20", exact: true }).waitFor();

  await dialog.getByRole("combobox", { name: "Size" }).selectOption("inscribed");
  await click(-100, 150);
  await move(-60, 150);
  await shot("polygon-inscribed-preview");
  await click(-60, 150);

  await dialog.getByRole("combobox", { name: "Size" }).selectOption("circumscribed");
  await click(80, 150);
  await move(120, 170);
  await page.keyboard.type("4");
  await page.keyboard.press("Tab");
  await page.keyboard.type("30");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Dimension 30", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await settled(page);
  await shot("polygons");
}

/** @param {Steps} steps */
async function chamferMethods({ page, shot, click, move }) {
  await page.keyboard.press("r");
  await click(40, 200);
  await click(240, 60);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  await button(page, "Chamfer").click();
  const dialog = page.getByRole("dialog", { name: "Chamfer" });
  await dialog.getByRole("combobox", { name: "Chamfer" }).selectOption("asymmetric");
  await click(240, 200);
  await page.keyboard.type("5");
  await page.keyboard.press("Tab");
  await page.keyboard.type("10");
  await move(220, 180);
  await shot("chamfer-asymmetric-preview");
  await page.keyboard.press("Enter");
  await settled(page);

  await dialog.getByRole("combobox", { name: "Chamfer" }).selectOption("offsetAngle");
  await click(240, 60);
  await page.keyboard.type("8");
  await page.keyboard.press("Tab");
  await page.keyboard.type("30");
  await move(220, 80);
  await shot("chamfer-offset-angle-preview");
  await page.keyboard.press("Enter");
  await settled(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shot("chamfers");
}

/** @param {Steps} steps */
async function offsetCopies({ page, shot, click }) {
  await button(page, "Line").click();
  await click(-250, -60);
  await click(-50, -40);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  const tree = page.getByRole("region", { name: "Sketch Navigator" }).getByRole("tree", { name: "Sketch Objects" });
  const lines = () => tree.getByRole("treeitem", { name: /^Line \d+$/ }).count();
  const before = await lines();
  await click(-150, -50);
  await button(page, "Offset Curve").click();
  const offset = page.getByRole("dialog", { name: "Offset Curve" });
  await offset.getByText("Select Curve (1)").waitFor();
  await offset.getByLabel("Distance").fill("4");
  await offset.getByLabel("Symmetric Offset").check();
  await offset.getByLabel("Number of Copies").fill("3");
  await frames(page);
  await shot("offset-symmetric-copies-preview");
  await offset.getByRole("button", { name: "OK", exact: true }).click();
  await settled(page);
  const after = await lines();
  check(after === before + 6, `three copies on each side should add six lines, the Sketch Navigator went from ${before} to ${after}`);
  await shot("offset-symmetric-copies");
}
