// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, hoverUntil, more, okAndWait, orient, settled, tab } from "./helpers.js";

/**
 * The Geometry Linker: a pin standing through a plate, the plate made the work part. The pin is
 * linked into the plate as a body, picked in the Assembly Navigator and in the graphics window, then
 * subtracted from the plate. The pin made longer, the hole in the plate follows; the link broken,
 * the pin changed back, the hole stays as it was. Last, with the assembly as its own work part, the
 * plate is linked into the assembly.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function geometrylinker(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const volume = parts.getByTestId("volume");
  const expectVolume = async (/** @type {string} */ value) => {
    for (let tries = 0; tries < 60 && !(await volume.innerText().catch(() => "")).includes(value); tries++) await page.waitForTimeout(250);
    check((await volume.innerText()).includes(value), `the work part should be ${value} mm3, it is ${await volume.innerText()}`);
  };
  const workOn = async (/** @type {string} */ name) => {
    await page.getByRole("tab", { name: "Assembly Navigator" }).click();
    await row(name).dblclick();
    await expectStatus(page, `${name} is the work part`);
    await page.getByRole("tab", { name: "Part Navigator" }).click();
    await settled(page);
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string} */ name, /** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await okAndWait(page, "Block (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await block("lpin", ["10", "10", "30"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("lplate", ["40", "30", "10"]);

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  check(await button(page, "Geometry Linker").isDisabled(), "the linker needs components to link from");
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["lplate", "lpin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).last().click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  const move = page.getByRole("dialog", { name: "Move Component" });
  const moveBy = async (/** @type {string} */ vector, /** @type {string} */ distance) => {
    await row("lpin").click();
    await button(page, "Move Component").click();
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption(vector);
    await move.getByLabel("Distance").fill(distance);
    await button(page, "OK").click();
    await expectStatus(page, "lpin moved");
    await settled(page);
  };
  // The pin through the plate: x 15 to 25, y 10 to 20, z -10 to 20; 10 x 10 x 10 of it inside the plate.
  await moveBy("+X", "15");
  await moveBy("+Y", "10");
  await moveBy("-Z", "10");
  await orient(page, "Isometric");
  await page.keyboard.press("Control+f");
  await settled(page);

  await workOn("lplate");
  await expectVolume("12000");
  await tab(page, "Assemblies");
  await button(page, "Geometry Linker").click();
  const linker = page.getByRole("dialog", { name: "Geometry Linker" });
  await linker.waitFor();
  check((await linker.getByLabel("Type").inputValue()) === "body", "the linker starts on Body");
  // The pin from the Assembly Navigator, then one of its faces in the graphics window.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("lplate").click();
  await expectStatus(page, "lplate is in the work part: a link copies geometry of another component");
  await row("lpin").click();
  await linker.getByText("Select Body (1)").waitFor();
  // Ctrl-click takes the component off again.
  await row("lpin").click({ modifiers: ["Control"] });
  await linker.getByText("Select Body (0)").waitFor();
  await orient(page, "Isometric");
  await settled(page);
  const pin = await hoverUntil(page, /^component:lpin:face:\d+$/, 12);
  await shot("linker-body-preselected");
  await clickAt(page, pin.x, pin.y);
  await linker.getByText("Select Body (1)").waitFor();
  check((await linker.textContent()).includes("Body of lpin"), "a click on a face of the pin lists the body of lpin, not a face");
  await shot("linker-body-picked");
  await row("lpin").click();
  await linker.getByText("Select Body (2)").waitFor();
  check(await linker.getByRole("checkbox", { name: "Associative" }).isChecked(), "a link is associative by default");
  await orient(page, "Isometric");
  await settled(page);
  await shot("linker-dialog");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await okAndWait(page, "Linked Body (2)");
  await expectVolume("15000");

  // The linked pin subtracted from the plate, its bodies picked from the Part Navigator.
  await tab(page, "Home");
  await more(page, "Subtract");
  await parts.getByLabel("Timestamp Order").uncheck();
  await parts.locator('[data-body="1"]').click();
  await page.getByText("Select Body (1)").first().waitFor();
  await parts.locator('[data-body="2"]').click();
  await parts.getByLabel("Timestamp Order").check();
  await okAndWait(page, "Subtract (3)");
  await expectVolume("11000");
  await shot("linked-pin-subtracted");

  // The pin made twice as long: the hole in the plate follows, 2000 mm3 of it.
  await workOn("lpin");
  await parts.getByText("Block (1)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await field(page, "Length (XC)", "20");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Block" }).waitFor({ state: "detached" });
  await workOn("lplate");
  await expectVolume("10000");
  await shot("link-follows-source");

  // The Interpart Link Browser lists the link of the plate to the pin, up to date.
  const browser = page.getByRole("dialog", { name: "Interpart Link Browser" });
  const openBrowser = async () => {
    await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
    await button(page, "Interpart Link Browser").click();
    await browser.getByRole("table", { name: "Links" }).waitFor();
  };
  await openBrowser();
  check((await browser.getByRole("table", { name: "Links" }).innerText()).includes("Up to date"), "the link to the pin should be up to date");
  await shot("link-browser");
  await browser.getByRole("button", { name: "OK" }).click();
  await browser.waitFor({ state: "detached" });

  // Break Link from the menu of the linked feature, then the pin back to 10: the plate keeps its hole.
  await parts.getByText("Linked Body (2)", { exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Break Link" }).click();
  await expectStatus(page, /link broken/);
  // Undo makes it a link again, Redo breaks it again.
  const breakEntry = async () => {
    await page.keyboard.press("Escape");
    await parts.getByText("Linked Body (2)", { exact: true }).click({ button: "right" });
    const entry = page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Break Link" });
    const disabled = await entry.isDisabled();
    await page.keyboard.press("Escape");
    return disabled;
  };
  check(await breakEntry(), "a broken link has nothing more to break");
  await page.keyboard.press("Control+z");
  await expectStatus(page, "Undo");
  await settled(page);
  check(!(await breakEntry()), "Undo makes the link follow its source again");
  await page.keyboard.press("Control+y");
  await expectStatus(page, "Redo");
  await settled(page);
  check(await breakEntry(), "Redo breaks the link again");
  await workOn("lpin");
  await parts.getByText("Block (1)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await field(page, "Length (XC)", "10");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Block" }).waitFor({ state: "detached" });
  await workOn("lplate");
  await expectVolume("10000");
  // The broken link edited: Associative unchecked, its source kept.
  await parts.getByText("Linked Body (2)", { exact: true }).dblclick();
  await linker.waitFor();
  check(!(await linker.getByRole("checkbox", { name: "Associative" }).isChecked()), "a broken link shows Associative off");
  await linker.getByText(/Linked from lpin/).waitFor();
  await shot("broken-link-edited");
  await button(page, "Cancel").click();
  await linker.waitFor({ state: "detached" });
  await settled(page);
  await shot("link-broken");
  await openBrowser();
  await browser.getByText("Link broken by the user").waitFor();
  await shot("link-browser-broken");
  await browser.getByRole("button", { name: "OK" }).click();

  // The displayed assembly as the work part links a component's body into itself.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await page.getByTestId("assembly-root").dblclick();
  await expectStatus(page, "The assembly is the work part");
  await settled(page);
  await tab(page, "Assemblies");
  check(await button(page, "Geometry Linker").isEnabled(), "the linker links into the displayed assembly as its work part");
  await button(page, "Geometry Linker").click();
  await linker.waitFor();
  await row("lplate").click();
  await linker.getByText("Select Body (1)").waitFor();
  await shot("linker-into-assembly");
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await linker.waitFor({ state: "detached" });
  await expectStatus(page, "Linked Geometry created");
  await settled(page);
  await shot("linked-into-assembly");
}
