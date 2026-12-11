// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { button, check, expectStatus, field, file, finishSketch, hoverUntil, more, okAndWait, pick, settled, sketchOn } from "./helpers.js";

/**
 * Copy and Paste of bodies: a block copied with Ctrl+C pastes into another open part as a Body
 * feature without parameters, and into its own part as a copy where it stands. The pasted body is
 * copied again from its context menu. Each part keeps its own Type Filter, a new one starts on none,
 * and Create Sketch still takes a datum plane under the Solid Body filter. Under the Feature priority,
 * import features offer Copy on the body under the cursor, and Ctrl+C on the features selected copies their bodies.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function bodyclipboard(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tabs = page.getByRole("tablist", { name: "Open parts" });
  const volume = parts.getByTestId("volume");
  const filter = page.getByLabel("Type Filter");
  const expectFilter = async (/** @type {string} */ value) => check((await filter.inputValue()) === value, `the Type Filter should be ${value}, it is ${await filter.inputValue()}`);
  const expectVolume = async (/** @type {string} */ value) => {
    for (let tries = 0; tries < 60 && !(await volume.innerText().catch(() => "")).includes(value); tries++) await page.waitForTimeout(250);
    check((await volume.innerText()).includes(value), `the part should be ${value} mm3, it is ${await volume.innerText()}`);
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");

  await page.getByLabel("Type Filter").selectOption("body");
  await pick(page, /^face:box:1:zmax/);
  await expectStatus(page, 'Solid Body "Block (1)"');
  await page.keyboard.press("Control+c");
  await expectStatus(page, "Body copied: Paste (Ctrl+V) puts a copy into the work part");

  // Into another part: a body without parameters.
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  check((await tabs.getByRole("tab").count()) === 2, "two parts are open");
  await expectFilter("none");
  await page.keyboard.press("Control+v");
  await parts.getByText("Body (1)", { exact: true }).waitFor();
  await expectStatus(page, /^Body of .+ pasted into .+$/);
  await expectVolume("12000");
  await settled(page);
  await shot("body-pasted-into-other-part");

  // Copied again from its context menu, and pasted back into the first part beside its original.
  await page.getByLabel("Type Filter").selectOption("body");
  const face = await hoverUntil(page, /^face:/, 16);
  await page.mouse.click(face.x, face.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: /^Copy/ }).click();
  await expectStatus(page, "Body copied: Paste (Ctrl+V) puts a copy into the work part");
  await filter.selectOption("edge");
  await tabs.getByRole("tab").first().click();
  await parts.getByText("Block (1)", { exact: true }).waitFor();
  await settled(page);
  await expectFilter("body");
  await page.keyboard.press("Control+v");
  await parts.getByText("Body (2)", { exact: true }).waitFor();
  await expectVolume("24000");
  await settled(page);
  await shot("body-pasted-into-first-part");

  // In its own part, a copy where it stands.
  await page.getByLabel("Type Filter").selectOption("body");
  const top = await hoverUntil(page, /^face:/, 16);
  await page.mouse.click(top.x, top.y);
  await page.keyboard.press("Control+c");
  await expectStatus(page, "Body copied: Paste (Ctrl+V) puts a copy into the work part");
  await page.keyboard.press("Control+v");
  await parts.getByText("Body (3)", { exact: true }).waitFor();
  await expectStatus(page, "Body pasted where it stands");
  await expectVolume("36000");
  await page.keyboard.press("Control+z");
  await expectVolume("24000");
  await shot("body-paste-undone");

  // Create Sketch ignores a filter that would leave nothing it takes: a base datum plane is picked under Solid Body.
  await expectFilter("body");
  await sketchOn(page, /^datum:XY/);
  await shot("sketch-on-datum-under-solid-body");
  await finishSketch(page);
  await tabs.getByRole("tab").nth(1).click();
  await settled(page);
  await expectFilter("edge");
  await tabs.getByRole("tab").first().click();
  await parts.getByText("Block (1)", { exact: true }).waitFor();
  await settled(page);

  // The two bodies exported and imported into a new part as two Body features: IGES, since a STEP of several bodies written here opens as an assembly.
  await file(page, "Export");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "IGES…" }).click();
  const download = page.waitForEvent("download");
  await button(page, "OK").click();
  const exported = await readFile(await (await download).path());
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("IGES file").setInputFiles({ name: "pair.igs", mimeType: "model/iges", buffer: exported });
  await expectStatus(page, /^pair\.igs imported as 2 bodies/);
  await expectVolume("24000");
  await settled(page);
  await page.getByLabel("Type Filter").selectOption("none");
  await page.getByLabel("Selection Priority").selectOption("feature");

  const body = await hoverUntil(page, /^face:/, 16);
  await page.mouse.click(body.x, body.y, { button: "right" });
  await menu.getByRole("menuitem", { name: /^Copy/ }).waitFor();
  await shot("import-feature-menu-copy");
  await menu.getByRole("menuitem", { name: /^Copy/ }).click();
  await expectStatus(page, "Body copied: Paste (Ctrl+V) puts a copy into the work part");
  await page.keyboard.press("Control+v");
  await expectStatus(page, "Body pasted where it stands");
  await expectVolume("36000");
  await page.keyboard.press("Control+z");
  await expectVolume("24000");

  // Ctrl+C on the import features selected in the Part Navigator copies their bodies.
  await parts.getByText("Body (2)", { exact: true }).click();
  await page.keyboard.press("Control+c");
  await expectStatus(page, "Body copied: Paste (Ctrl+V) puts a copy into the work part");
  await parts.getByText("Body (1)", { exact: true }).click({ modifiers: ["Control"] });
  await page.keyboard.press("Control+c");
  await expectStatus(page, "2 bodies copied: Paste (Ctrl+V) puts a copy into the work part");
  await page.keyboard.press("Control+v");
  await expectStatus(page, "2 bodies pasted where they stand");
  await expectVolume("48000");
  await page.keyboard.press("Control+z");
  await expectVolume("24000");

  // And on an import feature's row.
  await parts.getByText("Body (1)", { exact: true }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Copy/ }).click();
  await expectStatus(page, "Body copied: Paste (Ctrl+V) puts a copy into the work part");
  await settled(page);
  await shot("import-bodies-copied");
}
