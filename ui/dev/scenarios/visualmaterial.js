// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, frames, more, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Visual Material, Render tab: a block given anodized blue aluminium, one of its faces glossy red
 * plastic, a cylinder apart a brass edited into a satin brass of the part; the part keeps the three.
 * A physical aluminium gives the cylinder no look in Shaded until Studio shows its default aspect,
 * and the look assigned wins over it. Undo takes the last assignment away.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function visualmaterial(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const viewport = page.locator('[data-testid="viewport"]');
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "30");
  await field(page, "Height", "40");
  const create = page.getByRole("dialog");
  await typePoint(page, "Specify Point", ["130", "30", null], create);
  await create.getByLabel("Boolean", { exact: true }).selectOption("none");
  await okAndWait(page, "Cylinder (2)");
  await button(page, "Fit").click();
  await settled(page);
  const aspects = async (/** @type {string} */ expected) => {
    await page.waitForFunction(([want]) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-aspects") === want, [expected], { timeout: 10000 }).catch(() => {});
    const drawn = await viewport.getAttribute("data-aspects");
    check(drawn === expected, `the bodies should be drawn as ${expected}, not ${drawn}`);
  };
  await aspects("+0|+0");

  // A physical material: no look of its own in Shaded with Edges.
  await tab(page, "Tools");
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await navigator.getByText("Cylinder (2)").click();
  await assign.getByText("Select Body (1)").waitFor();
  await assign.getByRole("row", { name: /Aluminium 6061-T6/ }).click();
  await assign.getByRole("button", { name: "OK" }).click();
  await assign.waitFor({ state: "detached" });
  await settled(page);
  await aspects("+0|+0");

  await tab(page, "Render");
  await button(page, "Visual Material").click();
  const dialog = page.getByRole("dialog", { name: "Visual Material" });
  await dialog.waitFor();
  // To the right edge, leaving the block and the Part Navigator free.
  const header = await dialog.getByTestId("dialog-title").boundingBox();
  const size = await dialog.boundingBox();
  if (!header || !size) throw new Error("the Visual Material dialog is not shown");
  await page.mouse.move(header.x + 60, header.y + 10);
  await page.mouse.down();
  await page.mouse.move(1440 - size.width + 60, header.y + 10, { steps: 5 });
  await page.mouse.up();
  const swatches = dialog.getByRole("listbox", { name: "Visual Materials" });
  await swatches.getByRole("option", { name: "Brushed Steel" }).waitFor();
  check((await swatches.getByRole("option").count()) === 34, "the system materials should be the 34 shipped");
  await navigator.getByText("Block (1)").click();
  await dialog.getByText("Select Body (1)").waitFor();
  await dialog.getByLabel("Category").selectOption("Metals");
  await swatches.getByRole("option", { name: "Anodized Aluminium Blue" }).click();
  await shot("system-metals");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await aspects("Anodized Aluminium Blue+0|+0");

  // The Top Border Bar's Type Filter offers only what the dialog's own takes: never an edge.
  const topFilter = page.getByRole("toolbar", { name: "Top Border Bar" }).getByLabel("Type Filter");
  const offered = async () => (await topFilter.locator("option").allInnerTexts()).join("|");
  check((await offered()) === "Solid Body", `selecting bodies, the Type Filter should offer Solid Body alone, not ${await offered()}`);

  // A face of the block: its own look wins over the body's.
  await dialog.getByLabel("Type Filter").selectOption("face");
  await frames(page);
  check((await offered()) === "Face", `selecting faces, the Type Filter should offer Face alone, not ${await offered()}`);
  await pick(page, /^face:box:1/);
  await dialog.getByText("Select Face (1)").waitFor();
  await dialog.getByLabel("Category").selectOption("Plastics");
  await swatches.getByRole("option", { name: "Glossy Plastic Red" }).click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await aspects("Anodized Aluminium Blue+1|+0");
  await shot("face-red");

  // A system brass edited into a material of the part, on the cylinder.
  await dialog.getByLabel("Type Filter").selectOption("body");
  await navigator.getByText("Cylinder (2)").click();
  await dialog.getByText("Select Body (1)").waitFor();
  await dialog.getByLabel("Category").selectOption("Metals");
  await swatches.getByRole("option", { name: "Brass" }).click();
  await dialog.getByLabel("Roughness").fill("0.6");
  await dialog.getByLabel("Visual Material Name").fill("Satin Brass");
  await shot("edited-brass");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await aspects("Anodized Aluminium Blue+1|Satin Brass+0");
  await dialog.getByLabel("Palette").selectOption("part");
  for (const name of ["Anodized Aluminium Blue", "Glossy Plastic Red", "Satin Brass"]) await swatches.getByRole("option", { name }).waitFor();
  check((await swatches.getByRole("option").count()) === 3, "the part should keep the three materials given");
  await shot("materials-in-part");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });

  // Undo: the cylinder loses its look, and Studio shows its aluminium's default aspect.
  await page.keyboard.press("Control+z");
  await aspects("Anodized Aluminium Blue+1|+0");
  await tab(page, "View");
  await button(page, "Studio").click();
  await frames(page);
  await aspects("Anodized Aluminium Blue+1|Raw Aluminium+0");
  await shot("studio");
  await button(page, "Shaded with Edges").click();
  await frames(page);
}
