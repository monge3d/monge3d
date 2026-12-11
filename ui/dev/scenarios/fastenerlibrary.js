// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, frames, more, okAndWait, screenOf, settled, status, tab, typePoint, unpackAll } from "./helpers.js";

/**
 * The fastener library: a plate 100 x 60 x 10 with a through hole of 6.6 at its centre and a blind
 * M4 threaded hole 8 deep, placed in an assembly; the Reuse Library narrowed to ISO 4762 M6; Insert
 * Fastener on the through hole adds a screw, a washer and a nut, on the threaded one the screw alone,
 * in a hole countersunk for ISO 10642 M6 a countersunk screw and a nut, no washer.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function fastenerlibrary(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const history = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", [50, 30, 10]);
  await okAndWait(page, "Point (2)");
  await tab(page, "Home");
  await page.keyboard.press("Escape");
  await history("Point (2)").click();
  await button(page, "Hole").click();
  const hole = page.getByRole("dialog", { name: "Hole" });
  await hole.getByText("Specify Point (1)").waitFor();
  await field(page, "Diameter", "6.6");
  await hole.getByLabel("Depth Limit").selectOption("throughBody");
  await okAndWait(page, "Simple Hole (3)");
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", [20, 30, 10]);
  await okAndWait(page, "Point (4)");
  await tab(page, "Home");
  await page.keyboard.press("Escape");
  await history("Point (4)").click();
  await button(page, "Hole").click();
  await hole.getByText("Specify Point (1)").waitFor();
  await hole.getByLabel("Type", { exact: true }).selectOption("threaded");
  await hole.getByLabel("Size", { exact: true }).selectOption("M4");
  await hole.getByLabel("Depth Limit").selectOption("value");
  await field(page, "Depth", "8");
  await okAndWait(page, "Threaded Hole (5)");
  await tab(page, "Curve");
  await button(page, "Point").click();
  await typePoint(page, "Specify Point", [80, 30, 10]);
  await okAndWait(page, "Point (6)");
  await tab(page, "Home");
  await page.keyboard.press("Escape");
  await history("Point (6)").click();
  await button(page, "Hole").click();
  await hole.getByText("Specify Point (1)").waitFor();
  await hole.getByLabel("Type", { exact: true }).selectOption("screwClearance");
  await hole.getByLabel("Form", { exact: true }).selectOption("countersunk");
  await hole.getByLabel("Screw Type").selectOption("ISO 10642");
  await hole.getByLabel("Screw Size").selectOption("M6");
  await hole.getByLabel("Depth Limit").selectOption("throughBody");
  await settled(page);
  await shot("countersunk-hole-dialog");
  await okAndWait(page, "Screw Clearance Hole (7)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("plate");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await tab(page, "Assemblies");
  const tree = page.getByRole("tree", { name: "Components" });
  await button(page, "Add Component").click();
  await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name: "plate" }).click();
  await button(page, "OK").click();
  await tree.getByRole("treeitem").filter({ hasText: "plate" }).waitFor();
  await settled(page);

  await page.getByRole("tab", { name: "Reuse Library" }).click();
  const library = page.getByLabel("Reuse Library", { exact: true });
  await library.getByLabel("Category").selectOption("Screws");
  await library.getByLabel("Standard").selectOption("ISO 4762");
  await library.getByLabel("Size").selectOption("M6");
  const members = library.getByRole("listbox", { name: "Members" }).getByRole("option");
  await members.first().waitFor();
  const names = await members.allInnerTexts();
  check(names.length > 1 && names.every((name) => /^ISO 4762 M6x\d+$/.test(name)), `the library should list ISO 4762 M6 screws only, it lists ${names.join(", ")}`);
  await shot("library-iso4762-m6");

  // A hole wall, looked for around where the hole meets the top face.
  await page.getByLabel("Type Filter").selectOption("face");
  const pickWall = async (/** @type {number[]} */ at, /** @type {string} */ feature) => {
    const centre = await screenOf(page, at);
    const wanted = `Face of ${feature} in plate`;
    let found = false;
    for (let radius = 0; radius <= 30 && !found; radius += 3) {
      for (let turn = 0; turn < 16 && !found; turn++) {
        const angle = (turn / 16) * 2 * Math.PI;
        await page.mouse.move(centre.x + radius * Math.cos(angle), centre.y + radius * Math.sin(angle));
        await frames(page);
        found = (await status(page)) === wanted;
      }
    }
    check(found, `the wall of ${feature} should be found near its top edge`);
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  await pickWall([50, 30, 10], "Simple Hole (3)");

  await tab(page, "Assemblies");
  const insertFastener = page.locator('button[title^="Insert Fastener"]');
  await insertFastener.click();
  const dialog = page.getByRole("dialog", { name: "Insert Fastener" });
  await dialog.waitFor();
  check((await dialog.getByLabel("Size").inputValue()) === "M6", `a hole of 6.6 should propose M6, it proposes ${await dialog.getByLabel("Size").inputValue()}`);
  const length = await dialog.getByLabel("Length").inputValue();
  check(Number(length) > 10, `the screw proposed should pass the 10 mm plate, it is ${length} long`);
  await dialog.getByRole("button", { name: "OK" }).click();
  await expectStatus(page, new RegExp(`^ISO 4762 M6x${length} inserted$`));
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  for (const name of [`ISO 4762 M6x${length}`, "ISO 7089 6", "ISO 4032 M6"]) await tree.getByRole("treeitem").filter({ hasText: name }).first().waitFor();
  await settled(page);
  await shot("fastener-inserted");

  await page.keyboard.press("Escape");
  await pickWall([20, 30, 10], "Threaded Hole (5)");
  await insertFastener.click();
  await dialog.waitFor();
  const offered = (await dialog.getByLabel("Size").locator("option").allInnerTexts()).join(",");
  check(offered === "M4", `a threaded M4 hole should offer M4 only, it offers ${offered}`);
  check((await dialog.getByLabel("Washer").count()) === 0 && (await dialog.getByLabel("Nut").count()) === 0, "a blind hole takes no washer and no nut");
  // The longest screw within the 8 mm of thread.
  check((await dialog.getByLabel("Length").inputValue()) === "8", `a blind M4 hole 8 deep should propose 8, it proposes ${await dialog.getByLabel("Length").inputValue()}`);
  await dialog.getByRole("button", { name: "OK" }).click();
  await expectStatus(page, /^ISO 4762 M4x8 inserted$/);
  await dialog.waitFor({ state: "detached" });
  await tree.getByRole("treeitem").filter({ hasText: "ISO 4762 M4x8" }).first().waitFor();
  await settled(page);
  await shot("fastener-blind");

  await page.keyboard.press("Escape");
  // Below the countersink, so that the wall is hit rather than the cone.
  await pickWall([80, 30, 3], "Screw Clearance Hole (7)");
  await insertFastener.click();
  await dialog.waitFor();
  check((await dialog.getByLabel("Screw").inputValue()) === "ISO 10642", `a countersunk hole should offer ISO 10642, it offers ${await dialog.getByLabel("Screw").inputValue()}`);
  check((await dialog.getByLabel("Washer").count()) === 0, "a countersunk hole takes no washer");
  check((await dialog.getByLabel("Nut").count()) === 1, "a countersunk through hole still takes a nut");
  await settled(page);
  await shot("fastener-countersunk-dialog");
  await dialog.getByRole("button", { name: "OK" }).click();
  await expectStatus(page, /^ISO 10642 M6x\d+ inserted$/);
  await dialog.waitFor({ state: "detached" });
  await tree.getByRole("treeitem").filter({ hasText: "ISO 10642 M6x" }).first().waitFor();
  await settled(page);
  await shot("fastener-countersunk");

  // The bar is as wide as its navigator, whatever tabs it holds: narrowed and widened by its grip.
  const bar = page.getByRole("tablist", { name: "Navigators" }).locator("xpath=..");
  const navigatorBox = () => page.locator('aside[aria-label="Assembly Navigator"]').boundingBox();
  const grip = await page.getByRole("separator", { name: "Resize Navigator" }).boundingBox();
  if (!grip) throw new Error("the resize handle has no box");
  for (const shift of [-200, 160]) {
    const from = (await page.getByRole("separator", { name: "Resize Navigator" }).boundingBox()) ?? grip;
    const before = await navigatorBox();
    await page.mouse.move(from.x + from.width / 2, from.y + 300);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + shift, from.y + 300, { steps: 6 });
    await page.mouse.up();
    await frames(page);
    const [panel, column, main] = [await navigatorBox(), await bar.boundingBox(), await page.locator("main").boundingBox()];
    if (!before || !panel || !column || !main) throw new Error("the resource bar has no box");
    check(shift < 0 ? panel.width < before.width - 20 : panel.width > before.width + 20, `the grip should ${shift < 0 ? "narrow" : "widen"} the navigator, it went from ${before.width} to ${panel.width}`);
    check(Math.abs(column.width - panel.width) <= 2, `the bar should be as wide as its navigator, ${column.width} against ${panel.width}`);
    check(Math.abs(main.x - (column.x + column.width)) <= 2, `the graphics window should start at the bar's edge, ${main.x} against ${column.x + column.width}`);
  }
  await page.getByRole("separator", { name: "Resize Navigator" }).dblclick();

  // Edit Reusable Component swaps the member in place, its constraints held.
  const editScrew = async (/** @type {string} */ name, /** @type {{ size?: string, length?: string }} */ change) => {
    await tree.getByRole("treeitem").filter({ hasText: name }).first().click({ button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Reusable Component…" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Reusable Component" });
    await edit.waitFor();
    check((await edit.getByLabel("Standard").inputValue()) === "ISO 4762", "the dialog should open on the screw's standard");
    if (change.size) await edit.getByLabel("Size").selectOption(change.size);
    if (change.length) await edit.getByLabel("Length").selectOption(change.length);
    const size = await edit.getByLabel("Size").inputValue();
    const chosen = await edit.getByLabel("Length").inputValue();
    if (change.length === undefined) await shot("edit-reusable");
    await edit.getByRole("button", { name: "OK" }).click();
    const next = `ISO 4762 ${size}x${chosen}`;
    await expectStatus(page, new RegExp(`^${name} replaced by ${next}$`));
    await edit.waitFor({ state: "detached" });
    await tree.getByRole("treeitem").filter({ hasText: next }).first().waitFor();
    check((await tree.getByRole("treeitem").filter({ hasText: name }).count()) === 0, `${name} should be replaced`);
    return next;
  };
  const lengths = await (async () => {
    await tree.getByRole("treeitem").filter({ hasText: `ISO 4762 M6x${length}` }).first().click({ button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Reusable Component…" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Reusable Component" });
    check((await edit.getByLabel("Size").inputValue()) === "M6" && (await edit.getByLabel("Length").inputValue()) === length, "the dialog should open on the screw's size and length");
    const offered = await edit.getByLabel("Length").locator("option").allInnerTexts();
    await edit.getByRole("button", { name: "Cancel" }).click();
    return offered;
  })();
  const longer = lengths[lengths.indexOf(length) + 1];
  check(longer !== undefined, `a longer M6 screw than ${length} should be offered`);
  const swapped = await editScrew(`ISO 4762 M6x${length}`, { length: longer });
  await editScrew(swapped, { size: "M5" });
  await page.getByRole("tab", { name: "Constraint Navigator" }).click();
  const constraints = page.locator('aside[aria-label="Constraint Navigator"]');
  await constraints.waitFor();
  check((await constraints.getByText("Error", { exact: true }).count()) === 0, "the screw's constraints should be held on the new member");
  await settled(page);
  await shot("fastener-edited");

  // A pattern of the screw: edited from an instance, the seed changes and the instance follows.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const final = await tree.getByRole("treeitem").filter({ hasText: "ISO 4762 M5x" }).first().innerText();
  const seedName = /ISO 4762 M5x\d+/.exec(final)?.[0] ?? "";
  check(seedName !== "", `the screw should show an M5 member: ${final}`);
  await tree.getByRole("treeitem").filter({ hasText: seedName }).first().click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Pattern Component…" }).click();
  const pattern = page.getByRole("dialog", { name: "Pattern Component" });
  await pattern.getByLabel("Direction 1 Vector").selectOption("+X");
  await pattern.getByLabel("Direction 1 Count").fill("2");
  await pattern.getByLabel("Direction 1 Pitch Distance").fill("30");
  await button(page, "OK").click();
  await pattern.waitFor({ state: "detached" });
  await unpackAll(page);
  const instance = tree.locator("li[data-pattern]").filter({ hasText: seedName }).first();
  await instance.waitFor();
  await instance.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Reusable Component…" }).click();
  const fromInstance = page.getByRole("dialog", { name: "Edit Reusable Component" });
  const instanceLengths = await fromInstance.getByLabel("Length").locator("option").allInnerTexts();
  const other = instanceLengths.find((each) => `ISO 4762 M5x${each}` !== seedName);
  check(other !== undefined, "another M5 length should be offered");
  await fromInstance.getByLabel("Length").selectOption(other ?? "");
  await shot("edit-reusable-instance");
  await fromInstance.getByRole("button", { name: "OK" }).click();
  await expectStatus(page, new RegExp(`^2 components: ${seedName} replaced by ISO 4762 M5x${other}$`));
  await fromInstance.waitFor({ state: "detached" });
  await tree.locator("li[data-pattern]").filter({ hasText: `ISO 4762 M5x${other}` }).first().waitFor();
  check((await tree.getByRole("treeitem").filter({ hasText: seedName }).count()) === 0, `the seed and its instance should both leave ${seedName}`);
  await settled(page);
  await shot("fastener-pattern-edited");
}
