// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, expectVolume, settled, tab, viewportBox } from "./helpers.js";

const PLATE = `export const dialog = {
  title: "Plate",
  fields: [
    { name: "length", label: "Length", type: "length", default: 80 },
    { name: "width", label: "Width", type: "length", default: 60 },
    { name: "thickness", label: "Thickness", type: "length", default: 10 },
  ],
};
await part.addFeature("block", { boolean: "none", dx: params.length, dy: params.width, dz: params.thickness, origin: [0, 0, 0] });
print("plate", params.length, params.width, params.thickness);
`;

const HOSTILE = `export const dialog = { title: fetch("/engine"), fields: [] };
print("ran");
`;

/**
 * Macros: a journal with a dialog added as a button in Customize, renamed, given an icon, placed on
 * the Tools tab, the shortcut bar and the menu; its button opens the journal's dialog, OK runs it
 * with the values typed, the menu of the empty space lists it; a journal whose dialog holds code is
 * refused at its click, and both buttons are removed.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function macros(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await tab(page, "Tools");
  await button(page, "Customize").click();
  const customize = page.getByRole("dialog", { name: "Customize" });
  await customize.waitFor();
  await customize.getByLabel("Journal File").setInputFiles({ name: "plate.js", mimeType: "text/javascript", buffer: Buffer.from(PLATE) });
  const list = customize.getByRole("listbox", { name: "Macro Buttons" });
  await list.getByRole("option", { name: "plate" }).waitFor();
  await customize.getByLabel("Name", { exact: true }).fill("Make Plate");
  await customize.getByRole("radio", { name: "block", exact: true }).click();
  await customize.getByLabel("Shortcut Bar").check();
  await customize.getByLabel("Menu", { exact: true }).check();
  await list.getByRole("option", { name: "Make Plate" }).waitFor();
  await page.getByRole("group", { name: "Macros" }).getByRole("button", { name: "Make Plate", exact: true }).waitFor();
  await shot("customize");
  await customize.getByRole("button", { name: "Close", exact: true }).last().click();

  await page.getByRole("group", { name: "Macros" }).getByRole("button", { name: "Make Plate", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Plate" });
  await dialog.waitFor();
  check((await dialog.getByLabel("Width", { exact: true }).inputValue()) === "60", "the dialog should open on the journal's defaults");
  await dialog.getByLabel("Length", { exact: true }).fill("100");
  await dialog.getByLabel("Thickness", { exact: true }).fill("5");
  await shot("dialog");
  await dialog.getByRole("button", { name: "OK" }).click();
  await expectStatus(page, "Journal ran");
  await dialog.waitFor({ state: "detached" });
  await navigator.getByText("Block (1)", { exact: true }).waitFor();
  await expectVolume(page, 100 * 60 * 5, 0.001);
  await page.getByText("plate 100 60 5", { exact: true }).waitFor();
  await settled(page);
  await shot("ran");

  // The menu of the empty space lists the macro under one cascade.
  const box = await viewportBox(page);
  await page.mouse.click(box.x + box.width - 60, box.y + 60, { button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  await menu.getByRole("menuitem", { name: "Macros" }).waitFor();
  await shot("menu");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await clickAt(page, box.x + box.width - 60, box.y + 60);
  const toolbox = page.getByRole("toolbar", { name: "View toolbox" });
  await toolbox.getByRole("button", { name: "Make Plate" }).waitFor();
  await page.keyboard.press("Escape");
  await toolbox.waitFor({ state: "detached" });

  await tab(page, "Tools");
  await button(page, "Customize").click();
  await customize.getByLabel("Journal File").setInputFiles({ name: "hostile.js", mimeType: "text/javascript", buffer: Buffer.from(HOSTILE) });
  await list.getByRole("option", { name: "hostile" }).waitFor();
  await customize.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByRole("group", { name: "Macros" }).getByRole("button", { name: "hostile", exact: true }).click();
  await expectStatus(page, "Journal failed at line 1: dialog: a dialog holds literal values only");
  check((await page.getByRole("dialog", { name: "Plate" }).count()) === 0, "a refused dialog should not open");
  await shot("refused");

  await button(page, "Customize").click();
  for (const name of ["hostile", "Make Plate"]) {
    await list.getByRole("option", { name }).click();
    await customize.getByRole("button", { name: "Remove", exact: true }).click();
    await list.getByRole("option", { name }).waitFor({ state: "detached" });
  }
  await customize.getByRole("button", { name: "Close", exact: true }).last().click();
  check((await page.getByRole("group", { name: "Macros" }).count()) === 0, "the Macros group should go with its last button");
}
