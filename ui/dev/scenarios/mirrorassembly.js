// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, more, okAndWait, orient, settled, unpackAll, typePoint } from "./helpers.js";

/**
 * Mirror Assembly. A block, symmetric, and a handle (a block with a pin on one corner), symmetric about no
 * plane, placed on the +X side of an assembly. The Command Search opens the dialog, which is cancelled. From
 * the ribbon, both components are chosen in the Assembly Navigator and the YZ plane of the assembly from the
 * datum list: Mirror Setup proposes Reuse and Reposition for the block and Associative Mirror for the handle,
 * whose new part is named with the mirror_ prefix; Reuse, chosen for the handle, warns that its symmetry is
 * not confirmed. OK adds a component of the block's own part and one of
 * mirror_mhandle where their mirror images are. Undo takes both away, Redo brings them back.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function mirrorassembly(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.locator("li[data-component-id]").filter({ has: page.getByRole("checkbox", { name: `Show ${name}`, exact: true }) });
  const dialog = page.getByRole("dialog", { name: "Mirror Assembly" });
  const names = async () => (await tree.locator("li[data-component-id] input[type=checkbox]").evaluateAll((each) => each.map((box) => box.getAttribute("aria-label")?.slice(5)))).sort().join(",");
  const count = (/** @type {number} */ n) => page.waitForFunction((n) => document.querySelectorAll("li[data-component-id]").length === n, n);
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const save = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  const block = async (/** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await okAndWait(page, "Block (1)");
  };
  await block(["20", "10", "10"]);
  await save("mblock");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block(["40", "20", "10"]);
  await more(page, "Cylinder");
  await field(page, "Diameter", "8");
  await field(page, "Height", "12");
  const cylinder = page.getByRole("dialog", { name: "Cylinder" });
  await typePoint(page, "Specify Point", ["5", "5", "10"], cylinder);
  await cylinder.getByLabel("Boolean", { exact: true }).selectOption("unite");
  await okAndWait(page, "Cylinder (2)");
  await save("mhandle");

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["mblock", "mhandle"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).last().click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
    await row(name).waitFor();
  }
  const move = page.getByRole("dialog", { name: "Move Component" });
  const moveBy = async (/** @type {string} */ name, /** @type {string} */ vector, /** @type {string} */ distance) => {
    await row(name).click();
    await button(page, "Move Component").click();
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption(vector);
    await move.getByLabel("Distance").fill(distance);
    await button(page, "OK").click();
    await expectStatus(page, `${name} moved`);
    await settled(page);
  };
  await moveBy("mblock", "+X", "40");
  await moveBy("mhandle", "+X", "40");
  await moveBy("mhandle", "+Y", "30");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);

  // From the Command Search, cancelled.
  const finder = page.getByRole("combobox", { name: "Command Search" });
  await finder.click();
  await finder.fill("opposite hand");
  await page.getByRole("listbox", { name: "Commands found" }).getByRole("option", { name: "Mirror Assembly" }).first().click();
  await dialog.waitFor();
  await dialog.getByText("Select Components").first().waitFor();
  await button(page, "Cancel").click();
  await dialog.waitFor({ state: "detached" });
  check((await names()) === "mblock,mhandle", `nothing should have changed: ${await names()}`);

  // From the ribbon: components from the navigator, the plane from the datum list.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Mirror Assembly").click();
  await dialog.waitFor();
  await row("mblock").click();
  await row("mhandle").click();
  await dialog.getByText("2 components").waitFor();
  await dialog.getByRole("button", { name: /Select Planar Face or Datum Plane/ }).click();
  await dialog.getByLabel("Datum List").selectOption({ label: "YZ Plane of DCS (0)" });
  await dialog.getByText("YZ Plane of DCS (0)").first().waitFor();
  const typeOf = (/** @type {string} */ name) => dialog.getByLabel(`Mirror type of ${name}`);
  await typeOf("mhandle").waitFor();
  check((await typeOf("mblock").inputValue()) === "reuse", `the block should be reused, it is ${await typeOf("mblock").inputValue()}`);
  check((await typeOf("mhandle").inputValue()) === "associative", `the handle should be an associative mirror, it is ${await typeOf("mhandle").inputValue()}`);
  await dialog.getByText("New part mirror_mhandle").waitFor();
  // Reuse may still be chosen for the handle, with a warning; the default is taken back.
  await typeOf("mhandle").selectOption("reuse");
  await dialog.getByText(/Symmetry not confirmed/).waitFor();
  await typeOf("mhandle").selectOption("associative");
  await dialog.getByText("New part mirror_mhandle").waitFor();
  await settled(page);
  await shot("dialog");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await count(4);
  check((await names()) === "mblock,mblock,mhandle,mirror_mhandle", `a reused block and a mirrored handle should be added: ${await names()}`);
  const opposite = await row("mirror_mhandle").getAttribute("data-origin");
  check(opposite === "-40,30,0", `the opposite hand should stand where the mirror puts the handle's origin, it is at ${opposite}`);
  await expectStatus(page, "2 components mirrored: 1 reused, 1 into mirror_mhandle");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("mirrored");

  // Undo takes both away, Redo brings them back.
  await page.keyboard.press("Control+z");
  await count(2);
  await settled(page);
  await shot("undone");
  await page.keyboard.press("Control+y");
  await count(4);
  check((await names()) === "mblock,mblock,mhandle,mirror_mhandle", `Redo should bring the mirrored components back: ${await names()}`);
}
