// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab, viewportBox, typePoint } from "./helpers.js";

/**
 * The names of the PMI drawn in the retained colour.
 *
 * @param {import("playwright").Page} page
 */
async function drawnRetained(page) {
  // Away from any PMI, which the pointer would preselect and draw in the preselection colour.
  const box = await viewportBox(page);
  await page.mouse.move(box.x + box.width - 4, box.y + box.height - 4);
  await settled(page);
  const names = (await page.locator('[data-testid="viewport"]').getAttribute("data-pmi-retained")) ?? "";
  return names ? names.split(",").sort() : [];
}

/**
 * Retained PMI on a block of 40 x 25 x 20 with a cylinder of diameter 10 standing on its top. A
 * diameter on the cylinder, a frame stacked under it and a datum feature symbol on its wall are made;
 * the cylinder suppressed, all three are retained: drawn where they were in the retained colour, the
 * diameter still reading 10, and listed under Retained in the PMI Navigator. Undone, they are live
 * again by themselves. Suppressed again, the symbol is reassociated to the top of the block by a
 * double-click, which makes it live; undone, it is retained again.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pmiretained(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "25");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "10");
  await typePoint(page, "Specify Point", ["20", "12.5", "20"], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (2)");
  await orient(page, "Isometric");
  await settled(page);
  await tab(page, "Application");
  await button(page, "PMI").click();
  const navigator = page.getByLabel("PMI Navigator", { exact: true });
  await navigator.getByText("Trimetric (Work)").waitFor();

  await tab(page, "PMI");
  await button(page, "Rapid").click();
  const rapid = page.getByRole("dialog", { name: "Rapid Dimension" });
  await pick(page, /^face:cylinder:2:wall/, 8);
  await page.waitForFunction(() => document.querySelector('[role="dialog"] [aria-label="Measured value"]')?.textContent?.trim() === "Ø10");
  await rapid.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: /^Radial \(1\) \(Ø10\)/ }).waitFor();

  await tab(page, "PMI");
  await button(page, "Feature Control Frame").click();
  const frame = page.getByRole("dialog", { name: "Feature Control Frame" });
  await frame.getByLabel("Stack Under").selectOption("Radial (1)");
  await frame.getByLabel("Characteristic").selectOption("cylindricity");
  await frame.getByLabel("Tolerance Value").fill("0.02");
  await frame.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: /^Feature Control Frame \(1\)/ }).waitFor();

  await tab(page, "PMI");
  await button(page, "Datum Feature Symbol").click();
  const datum = page.getByRole("dialog", { name: "Datum Feature Symbol" });
  await pick(page, /^face:cylinder:2:wall/, 8);
  await datum.getByLabel("Annotation plane").waitFor();
  await datum.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: /^Datum Feature Symbol \(1\) \(A\)/ }).waitFor();
  await settled(page);
  await shot("live");

  const retainedGroup = navigator.getByRole("group", { name: "Retained" });
  const suppress = async () => {
    await page.getByRole("tab", { name: "Part Navigator" }).click();
    await page.getByLabel("Suppress Cylinder (2)", { exact: true }).click();
    await page.getByLabel("Unsuppress Cylinder (2)", { exact: true }).waitFor();
    await page.getByRole("tab", { name: "PMI Navigator" }).click();
  };
  await suppress();
  await retainedGroup.getByRole("treeitem", { name: /^Radial \(1\) \(Ø10\)/ }).waitFor();
  await retainedGroup.getByRole("treeitem", { name: /^Feature Control Frame \(1\)/ }).waitFor();
  await retainedGroup.getByRole("treeitem", { name: /^Datum Feature Symbol \(1\) \(A\)/ }).waitFor();
  await settled(page);
  const drawn = await drawnRetained(page);
  check(drawn.join(",") === "Datum Feature Symbol (1),Feature Control Frame (1),Radial (1)", `the three PMI should be drawn retained, not ${drawn.join(",")}`);
  await shot("retained");

  await page.keyboard.press("Control+z");
  await retainedGroup.waitFor({ state: "detached" });
  await navigator.getByRole("treeitem", { name: /^Radial \(1\) \(Ø10\)/ }).waitFor();
  await settled(page);
  check((await drawnRetained(page)).length === 0, "undone, no PMI should be drawn retained");

  await suppress();
  await retainedGroup.getByRole("treeitem", { name: /^Datum Feature Symbol \(1\) \(A\)/ }).dblclick();
  const reassociate = page.getByRole("dialog", { name: "Reassociate Datum Feature Symbol (1)" });
  await reassociate.waitFor();
  await pick(page, /^face:box:1:zmax/, 8);
  await reassociate.getByRole("button", { name: "OK" }).click();
  await reassociate.waitFor({ state: "detached" });
  await retainedGroup.getByRole("treeitem", { name: /^Datum Feature Symbol \(1\)/ }).waitFor({ state: "detached" });
  await navigator.getByRole("treeitem", { name: /^Datum Feature Symbol \(1\) \(A\)/ }).waitFor();
  await settled(page);
  const after = await drawnRetained(page);
  check(after.join(",") === "Feature Control Frame (1),Radial (1)", `reassociated, the symbol should be live, the retained are ${after.join(",")}`);
  await shot("reassociated");

  await page.keyboard.press("Control+z");
  await retainedGroup.getByRole("treeitem", { name: /^Datum Feature Symbol \(1\) \(A\)/ }).waitFor();
  await tab(page, "Home");
}
