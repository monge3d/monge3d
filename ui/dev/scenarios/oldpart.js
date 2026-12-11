// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, frames, hoverUntil, settled, sketchOn, viewportBox } from "./helpers.js";

/**
 * A browser that still holds the part autosaved by the first version of the application: its
 * sketches have no coordinate-system entities and no id counter, and anchor themselves to point 0,
 * the origin of their plane. Such a part must open, show its sketch, extrude it, and let the
 * sketch be edited and a new one started.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function oldpart(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  const old = {
    format: "monge3d-part",
    version: 1,
    nextFeature: 2,
    features: [
      {
        id: 1,
        type: "sketch",
        suppressed: false,
        params: {
          plane: { type: "datum", name: "XY" },
          entities: [
            { id: 1, type: "point", x: 0, y: 0 },
            { id: 2, type: "point", x: 60, y: 0 },
            { id: 3, type: "point", x: 60, y: 40 },
            { id: 4, type: "point", x: 0, y: 40 },
            { id: 5, type: "line", p1: 1, p2: 2 },
            { id: 6, type: "line", p1: 2, p2: 3 },
            { id: 7, type: "line", p1: 3, p2: 4 },
            { id: 8, type: "line", p1: 4, p2: 1 },
          ],
          constraints: [
            { id: 1, type: "coincident", refs: [1, 0] },
            { id: 2, type: "horizontal", refs: [5] },
            { id: 3, type: "vertical", refs: [6] },
            { id: 4, type: "horizontal", refs: [7] },
            { id: 5, type: "vertical", refs: [8] },
            { id: 6, type: "distance", refs: [1, 2], value: 60 },
            { id: 7, type: "distance", refs: [2, 3], value: 40 },
          ],
        },
      },
    ],
  };
  // The storage is replaced before the application starts: the running page saves its open tabs
  // on every change, and would write them back between a clear and the reload.
  await page.addInitScript((content) => {
    if (window.sessionStorage.getItem("oldpart")) return;
    window.sessionStorage.setItem("oldpart", "1");
    window.localStorage.clear();
    // A version before IndexedDB, and before the rename, kept the part in `localStorage` alone; IndexedDB opens after the deletion.
    window.indexedDB.deleteDatabase("monge3d");
    window.localStorage.setItem("forge3d.part", content);
  }, JSON.stringify(old));
  await page.reload();
  await navigator.getByText("Sketch (1)", { exact: true }).waitFor();
  await settled(page);
  await shot("old-part-opened");
  check((await page.getByRole("alertdialog").count()) === 0, "the old part was refused");

  await button(page, "Extrude").click();
  await page.getByText("Select Curve (0)").waitFor();
  const curve = await hoverUntil(page, /^sketch:1/, 10);
  await clickAt(page, curve.x, curve.y);
  await page.getByText("Select Curve (1)").waitFor();
  await button(page, "OK").click();
  await navigator.getByText("Extrude (2)", { exact: true }).waitFor();
  await navigator.getByTestId("volume").getByText("60000.00").waitFor();
  await settled(page);
  await shot("old-sketch-extruded");

  // The old sketch opens in the sketch environment, can be changed, and the solid follows.
  await navigator.getByText("Sketch (1)", { exact: true }).dblclick();
  await button(page, "Finish Sketch").waitFor();
  await settled(page);
  await shot("old-sketch-edited");
  await page.getByRole("button", { name: "Dimension 60" }).dblclick();
  await page.getByLabel("Dimension value").fill("80");
  await page.getByLabel("Dimension value").press("Enter");
  await frames(page);
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await navigator.getByTestId("volume").getByText("80000.00").waitFor();
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed after the old sketch was edited");

  await sketchOn(page, /^face:extrude:2:end/);
  const face = await viewportBox(page);
  await button(page, "Circle").click();
  await clickAt(page, face.cx + 10, face.cy + 10);
  await clickAt(page, face.cx + 40, face.cy + 10);
  await page.keyboard.press("Escape");
  await button(page, "Finish Sketch").click();
  await navigator.getByText("Sketch (3)", { exact: true }).waitFor();
  await settled(page);
  await shot("new-sketch-on-the-old-part");
}
