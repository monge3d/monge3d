// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { button, check, expectStatus, file, probeMeasureHover, settled, tab } from "./helpers.js";

/**
 * A binary STL of the 12 triangles of a 10 by 20 by 30 box, each counterclockwise seen from outside; `open`
 * leaves out the top; `copies` boxes side by side along x, each touching the next.
 */
function boxStl(open = false, copies = 1) {
  const [x, y, z] = [10, 20, 30];
  const box = [
    [[0, 0, 0], [0, y, 0], [x, y, 0]], [[0, 0, 0], [x, y, 0], [x, 0, 0]],
    [[0, 0, 0], [x, 0, 0], [x, 0, z]], [[0, 0, 0], [x, 0, z], [0, 0, z]],
    [[x, 0, 0], [x, y, 0], [x, y, z]], [[x, 0, 0], [x, y, z], [x, 0, z]],
    [[x, y, 0], [0, y, 0], [0, y, z]], [[x, y, 0], [0, y, z], [x, y, z]],
    [[0, y, 0], [0, 0, 0], [0, 0, z]], [[0, y, 0], [0, 0, z], [0, y, z]],
    [[0, 0, z], [x, 0, z], [x, y, z]], [[0, 0, z], [x, y, z], [0, y, z]],
  ].slice(0, open ? 10 : 12);
  const triangles = Array.from({ length: copies }, (_, k) => box.map((triangle) => triangle.map(([px, py, pz]) => [px + x * k, py, pz]))).flat();
  const buffer = Buffer.alloc(84 + 50 * triangles.length);
  buffer.writeUInt32LE(triangles.length, 80);
  triangles.forEach((triangle, k) => triangle.flat().forEach((value, n) => buffer.writeFloatLE(value, 84 + 50 * k + 12 + 4 * n)));
  return buffer;
}

/**
 * File > Import > STL: the dialog asks the units and whether to convert; a facet body is drawn and measured
 * on its triangles with edges only where it folds, an open one has no volume, a closed one converted is a
 * solid; STL Export in inches, one file per body; two touching boxes in one file are two bodies; a mesh of many triangles keeps them all, drawn simplified.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function stlimport(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  const importStl = async (/** @type {string} */ name, /** @type {Buffer} */ buffer, /** @type {boolean} */ convert, /** @type {string} */ status) => {
    await tab(page, "File");
    await page.getByLabel("STL file").setInputFiles({ name, mimeType: "model/stl", buffer });
    const dialog = page.getByRole("dialog", { name: "Import STL" });
    await dialog.getByText(name).waitFor();
    if (convert) await dialog.getByLabel("Convert to Solid when Closed").check();
    await shot(`dialog-${name.replace(".stl", "")}`);
    await button(page, "OK").click();
    await expectStatus(page, status);
    await settled(page);
  };

  await importStl("box.stl", boxStl(), false, "box.stl imported as a facet body of 12 triangles");
  await button(page, "Fit").click();
  await settled(page);
  await shot("facet-body");

  // Measure Body: the volume and area of the triangles, the box.
  await tab(page, "Analysis");
  await button(page, "Measure Body").click();
  // The only body of the part is measured at once.
  const results = page.getByRole("dialog", { name: "Measure Body" }).getByLabel("Results", { exact: true });
  await results.getByText(/Facet: 12 triangles, closed/).waitFor();
  check((await results.innerText()).includes("6000"), "the facet box should measure 6000 mm³");
  await shot("facet-measure");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Measure Body" }).waitFor({ state: "detached" });

  await importStl("open.stl", boxStl(true), false, "open.stl imported as a facet body of 10 triangles, not closed: it has no volume");
  await shot("open-facet-body");

  await importStl("solid.stl", boxStl(), true, "solid.stl imported as a solid from 12 triangles");
  await shot("converted-solid");

  // STL Export in inches, a file for each of the three bodies.
  await file(page, "Export");
  await page.getByRole("menuitem", { name: "STL…" }).click();
  const stl = page.getByRole("dialog", { name: "STL Export" });
  await stl.getByLabel("Units").selectOption("in");
  await stl.getByLabel("One File per Body").check();
  await stl.getByLabel("Angular Tolerance").fill("15");
  await shot("stl-export-options");
  const downloads = [];
  page.on("download", (download) => downloads.push(download));
  await button(page, "OK").click();
  await expectStatus(page, "Part exported as 3 STL files");
  check(downloads.length === 3, `three STL files should be written, not ${downloads.length}`);
  const first = await readFile(await downloads[0].path());
  check(first.readUInt32LE(80) === 12, "the facet box should be written with its 12 triangles");
  const corners = Array.from({ length: 12 * 9 }, (_, n) => first.readFloatLE(84 + 50 * Math.floor(n / 9) + 12 + 4 * (n % 9)));
  check(Math.abs(Math.max(...corners) - 30 / 25.4) < 1e-4, "the box written in inches should reach 30 / 25.4");

  // Two boxes touching on a face, in one file: a closed body for each.
  await importStl("twin.stl", boxStl(false, 2), false, "twin.stl imported as 2 facet bodies of 24 triangles");
  await shot("touching-bodies");

  // More triangles than the display takes: the body keeps them all, the display is simplified.
  await tab(page, "File");
  await page.getByLabel("STL file").setInputFiles({ name: "grid.stl", mimeType: "model/stl", buffer: gridStl(330) });
  await page.getByRole("dialog", { name: "Import STL" }).getByText("grid.stl").waitFor();
  await button(page, "OK").click();
  await page.getByLabel("Status", { exact: true }).getByText(/grid\.stl imported as a facet body of 217800 triangles, not closed: it has no volume, display simplified/).waitFor({ timeout: 180000 });
  await settled(page);
  await button(page, "Fit").click();
  await settled(page);
  const probe = await page.evaluate(() => /** @type {any} */ (window).__monge3dView.probeFrames(20));
  console.log(`  bench: heavy facet body, 20 frames ${JSON.stringify(probe)}`);
  check(probe.frames === 20 && probe.triangles > 0 && probe.triangles < 217800, `the simplified display should draw fewer triangles than the body holds: ${probe.triangles}`);
  await probeMeasureHover(page, "heavy facet body");
  await shot("simplified-facet-body");
}

/** A binary STL of a flat square of `cells` by `cells` unit cells, two triangles each, facing +z. */
function gridStl(cells) {
  const buffer = Buffer.alloc(84 + 50 * 2 * cells * cells);
  buffer.writeUInt32LE(2 * cells * cells, 80);
  let at = 84;
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      for (const triangle of [[i, j, i + 1, j, i + 1, j + 1], [i, j, i + 1, j + 1, i, j + 1]]) {
        for (let k = 0; k < 3; k++) {
          buffer.writeFloatLE(triangle[2 * k], at + 12 + 12 * k);
          buffer.writeFloatLE(triangle[2 * k + 1], at + 16 + 12 * k);
        }
        at += 50;
      }
    }
  }
  return buffer;
}
