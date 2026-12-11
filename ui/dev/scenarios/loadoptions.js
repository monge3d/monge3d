// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { check, expectStatus, file, settled } from "./helpers.js";

/**
 * Opening an assembly. File > Assembly Load Options says how the next files open: Save as Default and Restore
 * Default keep and give back a set of options. An assembly then opens part by part: the meshes of its parts are
 * held back after the first one, which is drawn, framed, with the share drawn in the busy panel; the rest comes
 * into the same view. With Structure Only a copy of it opens as its tree alone, every piece part unloaded, and
 * Open > Component loads one from the file it came with. Partially Load leaves unloaded a part only a hidden
 * component shows. Minimally Load opens every piece part lightweight, those a constraint holds by a face too.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function loadoptions(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const dialog = page.getByRole("dialog", { name: "Assembly Load Options" });
  const scope = dialog.getByLabel("Load", { exact: true }).last();
  const loadAs = dialog.getByLabel("Load as", { exact: true });

  await file(page, "Assembly Load Options");
  await dialog.waitFor();
  check((await dialog.getByText("Part Versions").count()) === 0, "Part Versions belongs to work folders, which a browser has not");
  check((await scope.inputValue()) === "all" && (await loadAs.inputValue()) === "automatic", "a first start should load every component, lightweight from a size");
  await loadAs.selectOption({ label: "Fully Load" });
  await dialog.getByRole("button", { name: "Save as Default" }).click();
  await dialog.getByText("Saved as the default options").waitFor();
  await scope.selectOption({ label: "Structure Only" });
  check((await scope.inputValue()) === "structure", "Structure Only should be the scope chosen");
  await shot("load-options");
  await dialog.getByRole("button", { name: "Restore Default" }).click();
  check((await scope.inputValue()) === "all" && (await loadAs.inputValue()) === "exact", "Restore Default should give back the options saved as default");
  await dialog.getByRole("button", { name: "OK", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });

  // The meshes after the first request are held back: the assembly is shown half loaded.
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((resolve) => (release = () => resolve(undefined)));
  let meshings = 0;
  await page.route("**/engine", async (route) => {
    const body = route.request().postDataBuffer();
    if (!body || body.length < 6 || body.readUInt16LE(4) !== 11 || ++meshings < 2) return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url));
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: rig });
  const busy = page.getByTestId("engine-busy");
  await busy.getByLabel("Stage").getByText(/^Drawing parts: 1 of \d+$/).waitFor({ timeout: 60000 });
  const drawn = () => page.evaluate(() => /** @type {any} */ (window).__monge3dView.componentsDrawn());
  const half = await drawn();
  check(half.drawn > 0 && half.drawn < half.occurrences, `some occurrences, not all, should be drawn: ${JSON.stringify(half)}`);
  const project = () => page.evaluate(() => /** @type {any} */ (window).__monge3dView.project([0, 0, 0]));
  const framed = await project();
  check(framed !== null, "the window should be framed on the first parts");
  await shot("assembly-half-loaded");

  release();
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await busy.waitFor({ state: "hidden" });
  await settled(page);
  await page.unroute("**/engine");
  const whole = await drawn();
  check(whole.drawn > half.drawn, `the rest should have come: ${JSON.stringify(whole)} after ${JSON.stringify(half)}`);
  const after = await project();
  check(Math.hypot(after[0] - framed[0], after[1] - framed[1]) < 1, `the view should not jump once the rest is drawn: ${JSON.stringify(framed)} then ${JSON.stringify(after)}`);
  await shot("assembly-loaded");

  // A copy of the assembly, under identities no open part has, opened with the structure only.
  const saved = /** @type {string} */ (await page.evaluate(() => /** @type {any} */ (window).__monge3dView.savedFile()));
  const packed = JSON.parse(saved);
  /** @param {string} mark */
  const copyAs = (mark) => {
    let copy = saved;
    for (const id of new Set([packed.root, ...packed.parts.map((/** @type {any} */ part) => part.content.id)].filter(Boolean))) {
      copy = copy.split(id).join(`${id.slice(0, -4)}${mark}`);
    }
    return copy;
  };
  const copy = copyAs("c0de");
  await file(page, "Assembly Load Options");
  await scope.selectOption({ label: "Structure Only" });
  await dialog.getByRole("button", { name: "OK", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "rigcopy.mprt", mimeType: "application/json", buffer: Buffer.from(copy) });
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const tree = page.getByRole("tree", { name: "Components" });
  const unloaded = tree.locator('li[data-loaded="false"]');
  await unloaded.first().waitFor({ timeout: 60000 });
  await settled(page);
  // The bolt pairs, a subassembly, load to show their structure; packed and closed, they hide their bolts, so the
  // rows of piece parts shown are the plate and the spacer.
  const before = await unloaded.count();
  check(before >= 2, `every piece part should be unloaded, ${before} rows are`);
  check((await tree.locator('li[data-packed]:not([data-loaded="false"])').count()) === 1, "the bolt pairs should be loaded, as a subassembly");
  check((await page.getByText(/could not be found/).count()) === 0, "a part of the file opened should not be said not found");
  check((await tree.locator('[data-missing="true"]').count()) === 0, "no row should read not found: each part is in the file opened");
  const kept = JSON.parse(/** @type {string} */ (await page.evaluate(() => /** @type {any} */ (window).__monge3dView.savedFile())));
  check(kept.parts.length === packed.parts.length, `a save should keep the parts left unloaded, as read: ${kept.parts.length} of ${packed.parts.length}`);
  await shot("structure-only");

  await unloaded.first().click({ button: "right", position: { x: 40, y: 8 } });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: /^Open\s*▸/ }).hover();
  await page.getByRole("menu", { name: "Open" }).getByRole("menuitem", { name: "Component", exact: true }).click();
  await page.getByLabel("Status", { exact: true }).getByText(/ loaded$/).waitFor({ timeout: 60000 });
  await settled(page);
  const left = await unloaded.count();
  check(left < before, `Open > Component should load the part from the file opened, ${left} rows of ${before} still unloaded`);
  await shot("structure-only-one-loaded");

  // Cancel Load on Failure does not count a part left unloaded as one not found.
  await file(page, "Assembly Load Options");
  await dialog.getByLabel("Cancel Load on Failure").check();
  await dialog.getByRole("button", { name: "OK", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "rigother.mprt", mimeType: "application/json", buffer: Buffer.from(copyAs("c1de")) });
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  // The copy before had one part loaded: the new file shows every piece part unloaded again.
  for (const start = Date.now(); (await unloaded.count()) < before && Date.now() - start < 60000; ) await page.waitForTimeout(250);
  await settled(page);
  check((await page.getByText(/was not opened/).count()) === 0, "Cancel Load on Failure should not cancel an opening with the structure only");
  check((await unloaded.count()) >= before, `the file should open with its piece parts unloaded, ${await unloaded.count()} rows of ${before} are`);
  await shot("structure-only-cancel-on-failure");

  await file(page, "Assembly Load Options");
  await scope.selectOption({ label: "All Components" });
  await dialog.getByLabel("Cancel Load on Failure").uncheck();
  await dialog.getByRole("button", { name: "OK", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });

  // Partially Load: a copy with a piece part hidden opens without it, the rest loaded.
  const hidden = JSON.parse(copyAs("c2de"));
  const root = hidden.parts.find((/** @type {any} */ part) => part.content.id === hidden.root).content;
  const pieces = new Set(hidden.parts.filter((/** @type {any} */ part) => !(part.content.assembly?.components?.length > 0)).map((/** @type {any} */ part) => part.content.id));
  const lone = root.assembly.components.find(
    (/** @type {any} */ component) => pieces.has(component.part) && root.assembly.components.filter((/** @type {any} */ other) => other.part === component.part).length === 1,
  );
  check(lone !== undefined, "the rig should hold a piece part shown once");
  lone.visible = false;
  await file(page, "Assembly Load Options");
  await loadAs.selectOption({ label: "Partially Load" });
  check((await loadAs.inputValue()) === "partial", "Partially Load should be the load chosen");
  await dialog.getByRole("button", { name: "OK", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "righidden.mprt", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(hidden)) });
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  for (const start = Date.now(); (await unloaded.count()) !== 1 && Date.now() - start < 60000; ) await page.waitForTimeout(250);
  await settled(page);
  check((await unloaded.count()) === 1, `only the hidden part should be left unloaded, ${await unloaded.count()} rows are`);
  await shot("partially-loaded");

  // Minimally Load: the rig, its piece parts held by a constraint on their faces, opens with every one lightweight.
  // Facets are kept against the part as saved, its identity included: a copy under new identities would have none,
  // so the rig itself is opened again in place of the one open.
  const constrained = JSON.parse(saved);
  const top = constrained.parts.find((/** @type {any} */ part) => part.content.id === constrained.root).content;
  const pieceParts = new Set(constrained.parts.filter((/** @type {any} */ part) => !(part.content.assembly?.components?.length > 0)).map((/** @type {any} */ part) => part.content.id));
  const [first, second] = top.assembly.components.filter((/** @type {any} */ component) => pieceParts.has(component.part) && component.visible !== false);
  check(first !== undefined && second !== undefined, "the rig should show two piece parts at its top level");
  const face = (/** @type {any} */ component) => ({ occurrence: [component.id], ref: { type: "face", id: 1 } });
  top.assembly.constraints.push({ id: top.assembly.nextConstraint, type: "touchAlign", orientation: "align", a: face(first), b: face(second) });
  top.assembly.nextConstraint += 1;
  await file(page, "Assembly Load Options");
  await loadAs.selectOption({ label: "Minimally Load - Lightweight" });
  await dialog.getByRole("button", { name: "OK", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });
  const contextMenu = page.getByRole("menu", { name: "Context menu" });
  const header = page.getByLabel("Assembly Navigator").getByTestId("navigator-columns");
  for (const column of ["Representation", "Load State"]) {
    if ((await header.getByRole("button", { name: column }).count()) > 0) continue;
    await header.click({ button: "right" });
    await contextMenu.getByRole("menuitem", { name: /^Columns\s*▸/ }).hover();
    await page.getByRole("menu", { name: "Columns" }).getByRole("menuitem", { name: new RegExp(`(^|✓ ?)${column}$`) }).click();
  }
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "rigminimal.mprt", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(constrained)) });
  await page.getByRole("alertdialog", { name: "Open" }).getByRole("button", { name: "Replace" }).click();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const cells = tree.locator('li[data-component-id] [data-column="representation"]');
  const read = () => cells.evaluateAll((each) => each.map((cell) => cell.getAttribute("data-representation") ?? ""));
  for (const start = Date.now(); !(await read()).includes("lightweight") && Date.now() - start < 30000; ) await page.waitForTimeout(250);
  await settled(page);
  const representations = await read();
  check(representations.includes("lightweight") && !representations.includes("exact"), `every piece part should open lightweight, constrained ones too: ${representations.join(",")}`);
  const states = await tree.locator('li[data-component-id] [data-column="loadState"]').evaluateAll((cells) => cells.map((cell) => cell.getAttribute("data-load-state") ?? ""));
  check(states.includes("minimal") && !states.includes("full"), `every piece part should read Minimally Loaded: ${states.join(",")}`);
  await shot("minimally-loaded-constrained");

  await file(page, "Assembly Load Options");
  await loadAs.selectOption({ label: "Automatic" });
  await dialog.getByRole("button", { name: "OK", exact: true }).last().click();
}
