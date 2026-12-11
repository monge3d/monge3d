// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, file, frames, more, okAndWait, orient, settled, tab, unpackAll, typePoint } from "./helpers.js";

/**
 * The Render tab in an assembly. A part holds a block of glossy red plastic and a cylinder of
 * aluminium (a physical material, whose default look shows in Studio only); placed twice in an
 * assembly, both occurrences are drawn with those looks, as the part alone. Studio pressed again
 * goes back to the style it was entered from. High Resolution Image saves a PNG of the width and
 * height typed, rendered in Studio.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function rendertab(page, shot) {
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

  await tab(page, "Tools");
  await button(page, "Assign Materials").click();
  const assign = page.getByRole("dialog", { name: "Assign Materials" });
  await navigator.getByText("Cylinder (2)").click();
  await assign.getByText("Select Body (1)").waitFor();
  await assign.getByRole("row", { name: /Aluminium 6061-T6/ }).click();
  await assign.getByRole("button", { name: "OK" }).click();
  await assign.waitFor({ state: "detached" });

  await tab(page, "Render");
  await button(page, "Visual Material").click();
  const dialog = page.getByRole("dialog", { name: "Visual Material" });
  const swatches = dialog.getByRole("listbox", { name: "Visual Materials" });
  await swatches.getByRole("option", { name: "Brushed Steel" }).waitFor();
  await navigator.getByText("Block (1)").click();
  await dialog.getByText("Select Body (1)").waitFor();
  await dialog.getByLabel("Category").selectOption("Plastics");
  await swatches.getByRole("option", { name: "Glossy Plastic Red" }).click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-aspects") === "Glossy Plastic Red+0|+0", undefined, { timeout: 10000 });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });
  await settled(page);

  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("rtparts");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (let added = 0; added < 2; added++) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: "rtparts", exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  const rows = page.getByRole("tree", { name: "Components" }).locator("li[data-component-id]");
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
  await rows.nth(1).click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+Y");
  await move.getByLabel("Distance").fill("90");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);

  const attribute = async (/** @type {string} */ name, /** @type {string} */ expected) => {
    await page.waitForFunction(([key, want]) => document.querySelector('[data-testid="viewport"]')?.getAttribute(key) === want, [name, expected], { timeout: 10000 }).catch(() => {});
    const read = await viewport.getAttribute(name);
    check(read === expected, `${name} should be ${expected}, not ${read}`);
  };
  // The look given to a body shows in every shaded style; the aluminium's default look only in Studio.
  await attribute("data-render-style", "shadedEdges");
  await attribute("data-component-looks", "2xGlossy Plastic Red");
  await shot("assembly-shaded");

  await tab(page, "Render");
  await button(page, "Studio").click();
  await settled(page);
  await attribute("data-render-style", "studio");
  await attribute("data-component-looks", "2xGlossy Plastic Red+Raw Aluminium");
  await shot("assembly-studio");
  await page.getByRole("combobox", { name: "Scene", exact: true }).selectOption("Daylight");
  await settled(page);
  await attribute("data-studio-scene", "1|shadow|environment|sky|xy:under");
  await shot("assembly-daylight");
  await page.getByRole("combobox", { name: "Scene", exact: true }).selectOption("Grey Studio");
  await settled(page);

  // Studio pressed again leaves it, for the style it was entered from.
  await button(page, "Studio").click();
  await frames(page);
  await attribute("data-render-style", "shadedEdges");
  await tab(page, "View");
  await button(page, "Shaded").click();
  await tab(page, "Render");
  await button(page, "Studio").click();
  await frames(page);
  await attribute("data-render-style", "studio");
  await button(page, "Studio").click();
  await frames(page);
  await attribute("data-render-style", "shaded");
  await shot("studio-left");

  // High Resolution Image, in Studio: a frame of its own shape, larger than the window.
  await button(page, "Studio").click();
  await settled(page);
  const before = await viewport.boundingBox();
  await button(page, "High Resolution Image").click();
  const image = page.getByRole("dialog", { name: "High Resolution Image" });
  await image.getByLabel("File Name").fill("hires");
  await image.getByLabel("Image Size").selectOption("frame");
  await field(page, "Width", "1600");
  await field(page, "Height", "1600");
  await shot("high-resolution-dialog");
  const download = page.waitForEvent("download", { timeout: 60000 });
  await image.getByRole("button", { name: "OK" }).click();
  const png = await download;
  check(png.suggestedFilename() === "hires.png", `the image is named ${png.suggestedFilename()}`);
  const bytes = await readFile(await png.path());
  check(bytes.subarray(1, 4).toString("latin1") === "PNG", "a PNG file is saved");
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  check(width === 1600 && height === 1600, `1600 x 1600 expected, got ${width} x ${height}`);
  await image.waitFor({ state: "detached" });
  const after = await viewport.boundingBox();
  check(Math.round(after?.width ?? 0) === Math.round(before?.width ?? 0), "the graphics window should keep its size");
  await attribute("data-render-style", "studio");
  await shot("after-image");

  // Visual Material in the assembly: a component takes a look of its own, over the looks of its part.
  await button(page, "Visual Material").click();
  const looks = page.getByRole("dialog", { name: "Visual Material" });
  const balls = looks.getByRole("listbox", { name: "Visual Materials" });
  await balls.getByRole("option", { name: "Brushed Steel" }).waitFor();
  check((await looks.getByLabel("Type Filter").inputValue()) === "component", "in an assembly the Type Filter should start on Component");
  await rows.nth(1).click();
  await looks.getByText("Select Component (1)").waitFor();
  await balls.getByRole("option", { name: "Brushed Steel" }).click();
  await looks.getByRole("button", { name: "OK" }).click();
  await looks.waitFor({ state: "detached" });
  await page.mouse.move(5, 880);
  await settled(page);
  await attribute("data-component-looks", "1xBrushed Steel|1xGlossy Plastic Red+Raw Aluminium");
  await shot("assembly-component-look");

  // With a component as the work part, a body of it takes the look in its part.
  await rows.nth(0).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Make Work Part", exact: true }).click();
  await expectStatus(page, /is the work part$/);
  await settled(page);
  await button(page, "Visual Material").click();
  await balls.getByRole("option", { name: "Copper" }).waitFor();
  const offered = (await looks.getByLabel("Type Filter").locator("option").allInnerTexts()).join("|");
  check(offered === "Solid Body|Face", `with a work part the Type Filter should offer Solid Body and Face, not ${offered}`);
  await page.getByRole("tab", { name: "Part Navigator", exact: true }).click();
  await navigator.getByText("Cylinder (2)").click();
  await looks.getByText("Select Body (1)").waitFor();
  await balls.getByRole("option", { name: "Copper" }).click();
  await looks.getByRole("button", { name: "OK" }).click();
  await looks.waitFor({ state: "detached" });
  await page.mouse.move(5, 880);
  await settled(page);
  const drawn = (await viewport.getAttribute("data-component-looks")) ?? "";
  check(/Glossy Plastic Red\+Copper/.test(drawn) && /Brushed Steel/.test(drawn), `the work part's cylinder should be Copper, the other component Brushed Steel: ${drawn}`);
  await shot("work-part-body-look");

  await button(page, "Studio").click();
  await frames(page);
}
