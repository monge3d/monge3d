// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, dialogAside, field, frames, more, okAndWait, pick, probe, screenOf, settled, tab, typePoint } from "./helpers.js";

/**
 * Waits until the element of the open dialog with this label reads a text.
 *
 * @param {import("playwright").Page} page
 * @param {string} label
 * @param {string | RegExp} text
 */
async function reads(page, label, text) {
  const wanted = typeof text === "string" ? { exact: text } : { source: text.source };
  await page.waitForFunction(
    ([name, want]) => {
      const read = document.querySelector(`[role="dialog"] [aria-label="${name}"]`)?.textContent?.trim() ?? "";
      return want.exact !== undefined ? read === want.exact : new RegExp(want.source).test(read);
    },
    [label, wanted],
  );
}

/**
 * Clicks what matches `what` close to where the model point `at` is drawn, looking outwards from it.
 *
 * @param {import("playwright").Page} page
 * @param {number[]} at
 * @param {RegExp} what
 */
async function pickNear(page, at, what) {
  const centre = await screenOf(page, at);
  for (let ring = 0; ring <= 10; ring++) {
    for (let i = -ring; i <= ring; i++) {
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        await page.mouse.move(centre.x + i * 3, centre.y + j * 3);
        await frames(page);
        if (what.test((await probe(page)) ?? "")) return clickAt(page, centre.x + i * 3, centre.y + j * 3);
      }
    }
  }
  throw new Error(`nothing matching ${what} near ${at.join(", ")}`);
}

/**
 * The PMI dimensions beyond linear and radial on a block of 40 x 25 x 20 with a chamfer on its top
 * right edge, a blend on its front left edge and a through hole of diameter 8 in its top: Angular
 * between the top and the chamfer reads 135 degrees, Chamfer reads its leg times 45 degrees,
 * Thickness from the top to the bottom front edge reads 20, Arc Length on the blend's top edge,
 * Ordinate from the front face to the hole, and the Hole and Thread Callout of the hole. A datum
 * target is put where its face is picked. Add View in the PMI Navigator makes a model view from the
 * work view, which shows the PMI it shows.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pmidimensions(page, shot) {
  const history = page.getByLabel("Part Navigator");
  await history.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "25");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await button(page, "Chamfer").click();
  await pick(page, /^edge:edge\((box:1:xmax\|box:1:zmax|box:1:zmax\|box:1:xmax)\)/, 8);
  await page.waitForTimeout(500);
  await okAndWait(page, "Chamfer (2)");
  await button(page, "Edge Blend").click();
  await pick(page, /^edge:edge\((box:1:xmin\|box:1:ymin|box:1:ymin\|box:1:xmin)\)/, 8);
  await page.waitForTimeout(500);
  await okAndWait(page, "Edge Blend (3)");
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", [20, 12.5, 20]);
  await okAndWait(page, "Point (4)");
  await tab(page, "Home");
  await page.keyboard.press("Escape");
  await history.getByRole("list", { name: "Model History" }).getByText("Point (4)", { exact: true }).click();
  await button(page, "Hole").click();
  const holeDialog = page.getByRole("dialog", { name: "Hole" });
  await field(page, "Diameter", "8");
  await holeDialog.getByLabel("Depth Limit").selectOption("throughBody");
  await okAndWait(page, "Simple Hole (5)");
  await settled(page);

  await tab(page, "Application");
  await button(page, "PMI").click();
  const navigator = page.getByLabel("PMI Navigator", { exact: true });
  await navigator.getByText("Trimetric (Work)").waitFor();
  const keep = async (/** @type {import("playwright").Locator} */ dialog, /** @type {RegExp} */ row) => {
    await dialog.getByRole("button", { name: "OK" }).click();
    await navigator.getByRole("treeitem", { name: row }).waitFor();
  };

  await button(page, "Angular").click();
  const angular = page.getByRole("dialog", { name: "Angular Dimension" });
  await pick(page, /^face:box:1:zmax/, 8);
  await pick(page, /^face:chamfer/, 8);
  await reads(page, "Measured value", "135°");
  await settled(page);
  await shot("angular");
  await keep(angular, /Angular \(1\) \(135°\)/);

  await button(page, "Chamfer").click();
  const chamfer = page.getByRole("dialog", { name: "Chamfer Dimension" });
  await pick(page, /^face:chamfer/, 8);
  await reads(page, "Measured value", /× 45°$/);
  check((await chamfer.getByLabel("Tolerance Type").count()) === 0, "a chamfer dimension should have no tolerance");
  await settled(page);
  await shot("chamfer");
  await keep(chamfer, /Chamfer \(1\)/);

  await button(page, "Thickness").click();
  const thickness = page.getByRole("dialog", { name: "Thickness Dimension" });
  await pick(page, /^face:box:1:zmax/, 8);
  await pick(page, /^edge:edge\((box:1:ymin\|box:1:zmin|box:1:zmin\|box:1:ymin)\)/, 8);
  await reads(page, "Measured value", "20");
  await settled(page);
  await shot("thickness");
  await keep(thickness, /Thickness \(1\) \(20\)/);

  await button(page, "Arc Length").click();
  const arc = page.getByRole("dialog", { name: "Arc Length Dimension" });
  // The top edge of the blend is a few pixels long, by the corner the dialog opens over.
  await dialogAside(page, "Arc Length Dimension");
  await pickNear(page, [1, 1, 20], /^edge:edge\(.*(zmax.*fillet|fillet.*zmax)/);
  await reads(page, "Measured value", /^\d+(\.\d+)?$/);
  await settled(page);
  await shot("arc-length");
  await keep(arc, /Arc Length \(1\)/);

  await button(page, "Ordinate").click();
  const ordinate = page.getByRole("dialog", { name: "Ordinate Dimension" });
  await pick(page, /^face:box:1:ymin/, 8);
  await pick(page, /^face:hole/, 6);
  await reads(page, "Measured value", /^-?\d+(\.\d+)?$/);
  await ordinate.getByLabel("Method").selectOption("vertical");
  await reads(page, "Measured value", /^-?\d+(\.\d+)?$/);
  await settled(page);
  await shot("ordinate");
  await keep(ordinate, /Ordinate \(1\)/);

  await button(page, "Hole and Thread Callout").click();
  const callout = page.getByRole("dialog", { name: "Hole and Thread Callout" });
  await pick(page, /^face:hole/, 6);
  await callout.getByLabel("Callout line").first().waitFor();
  check((await callout.getByLabel("Callout line").first().innerText()).trim() === "Ø8 THRU", "the callout of a through hole of diameter 8 should read Ø8 THRU");
  await settled(page);
  await shot("hole-callout");
  await keep(callout, /Hole Callout \(1\) \(Ø8 THRU\)/);

  await button(page, "Datum Target").click();
  const target = page.getByRole("dialog", { name: "Datum Target" });
  await pick(page, /^face:box:1:zmax/, 20);
  await target.getByText("Specify Point (1)").waitFor();
  await settled(page);
  await shot("datum-target-point");
  await keep(target, /Datum Target \(1\)/);
  await settled(page);
  await shot("all-dimensions");

  await navigator.getByText("Model Views", { exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Add View" }).click();
  await navigator.getByText("View 1 (Work)").waitFor();
  await navigator.getByText("Top", { exact: true }).dblclick();
  await navigator.getByText("Top (Work)").waitFor();
  await navigator.getByText("View 1", { exact: true }).dblclick();
  await navigator.getByText("View 1 (Work)").waitFor();
  const shown = await navigator.getByRole("treeitem", { name: /Angular \(1\)/ }).getAttribute("title");
  check(shown === "Double-click: Edit", `a view added from the work view should show its PMI, the row reads ${shown}`);
  await settled(page);
  await shot("added-view");
  await tab(page, "Home");
}
