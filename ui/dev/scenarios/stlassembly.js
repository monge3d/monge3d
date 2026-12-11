// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { button, check, expectStatus, file, settled } from "./helpers.js";

/** The box of the corners of a binary STL, [min x, min y, min z, max x, max y, max z], and its triangle count. */
function boxOf(/** @type {Buffer} */ stl) {
  const count = stl.readUInt32LE(80);
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let t = 0; t < count; t++) {
    for (let n = 0; n < 9; n++) {
      const value = stl.readFloatLE(84 + 50 * t + 12 + 4 * n);
      box[n % 3] = Math.min(box[n % 3], value);
      box[3 + (n % 3)] = Math.max(box[3 + (n % 3)], value);
    }
  }
  return { count, box };
}

/**
 * STL Export of an assembly: one file of every component where the assembly places it, then one file
 * per component, named after it, in the coordinates of its part, then the one component selected.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function stlassembly(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const content = await readFile(new URL("../fixtures/rig.step", import.meta.url));
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("STEP file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: content });
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components");
  await settled(page);

  const downloads = [];
  page.on("download", (download) => downloads.push(download));
  const exportStl = async (/** @type {string | null} */ output, /** @type {string | null} */ coordinates, /** @type {string} */ name) => {
    await file(page, "Export");
    await page.getByRole("menuitem", { name: "STL…" }).click();
    const dialog = page.getByRole("dialog", { name: "STL Export" });
    await dialog.getByText("Every component").waitFor();
    if (output) await dialog.getByLabel("Output", { exact: true }).selectOption(output);
    if (coordinates) await dialog.getByLabel("Coordinates").selectOption(coordinates);
    await shot(name);
    await button(page, "OK").click();
  };

  await exportStl(null, null, "stl-assembly-one-file");
  await expectStatus(page, "Assembly exported as rig.stl");
  check(downloads.length === 1 && downloads[0].suggestedFilename() === "rig.stl", "one file rig.stl should be written");
  const whole = boxOf(await readFile(await downloads[0].path()));
  check(whole.count > 100, `the assembly file should hold every component's triangles, not ${whole.count}`);
  check(Math.abs(whole.box[0]) < 0.05 && Math.abs(whole.box[3] - 120) < 0.05, `the file should span the plate, 0 to 120 along X, not ${whole.box.join(", ")}`);
  check(Math.abs(whole.box[5] - 22) < 0.05, `the bolts should rise to 22 in the file, not ${whole.box[5]}`);

  downloads.length = 0;
  await exportStl("perComponent", "part", "stl-assembly-per-component");
  await page.getByLabel("Status", { exact: true }).getByText(/Assembly exported as \d+ STL files/).waitFor();
  const said = Number(/(\d+) STL files/.exec(await page.getByLabel("Status", { exact: true }).innerText())?.[1]);
  await page.waitForTimeout(500);
  check(said > 1 && downloads.length === said, `${said} files should be written, not ${downloads.length}`);
  const names = downloads.map((download) => download.suggestedFilename());
  check(new Set(names).size === names.length && names.every((name) => name.startsWith("rig-") && name.endsWith(".stl")), `each file should be named after its component: ${names.join(", ")}`);
  const counts = [];
  for (const download of downloads) counts.push(boxOf(await readFile(await download.path())).count);
  const total = counts.reduce((sum, count) => sum + count, 0);
  check(total === whole.count, `the files of the components should hold the triangles of the assembly file, ${total} against ${whole.count}`);

  // One component selected in the Assembly Navigator: the file holds it alone.
  const component = names[0].slice("rig-".length, -".stl".length);
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await page.getByLabel("Assembly Navigator").getByText(component, { exact: true }).first().click();
  // A finer angular tolerance gives more triangles: the counts are compared at the same tolerance first.
  const exportChosen = async (/** @type {string | null} */ angular) => {
    downloads.length = 0;
    await file(page, "Export");
    await page.getByRole("menuitem", { name: "STL…" }).click();
    const chosen = page.getByRole("dialog", { name: "STL Export" });
    await chosen.getByText("Select Object (1)").waitFor();
    if (angular) {
      await chosen.getByLabel("Angular Tolerance").fill(angular);
      await shot("stl-assembly-selected");
    }
    await button(page, "OK").click();
    await expectStatus(page, "Assembly exported as rig.stl");
    return boxOf(await readFile(await downloads[0].path())).count;
  };
  const alone = await exportChosen(null);
  check(alone === counts[0] && alone < whole.count, `the file of one component should hold its triangles alone, ${alone} against ${counts[0]} in its own file and ${whole.count} in the assembly`);
  const finer = await exportChosen("10");
  check(finer > alone, `a finer angular tolerance should give more triangles, ${finer} against ${alone}`);
}
