// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, finishSketch, more, okAndWait, pick, settled, sketchOn, tab, viewportBox } from "./helpers.js";

/**
 * Edit Object Display beyond bodies: one face of a block coloured red from the colour chooser, a
 * sketch dashed and wide, a datum plane made translucent, a body given the face's display by Inherit, and
 * its translucency dragged and undone in one step.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function objectdisplay(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const row = (/** @type {string} */ name) => navigator.getByRole("list", { name: "Model History" }).getByText(name, { exact: true });
  const dialog = page.getByRole("dialog", { name: "Edit Object Display" });
  const open = async () => {
    await tab(page, "View");
    await button(page, "Edit Object Display").click();
    await dialog.waitFor();
  };
  const close = () => dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Block");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await sketchOn(page, /^face:box:1:zmax/);
  const { cx, cy } = await viewportBox(page);
  await button(page, "Rectangle").click();
  await clickAt(page, cx - 60, cy - 40);
  await clickAt(page, cx + 60, cy + 20);
  await finishSketch(page);
  await button(page, "Datum Plane").click();
  await page.getByRole("dialog").getByLabel("Type", { exact: true }).selectOption("byCoefficients");
  await field(page, "d", "35");
  await okAndWait(page, "Datum Plane (3)");

  // One face red, typed in the colour chooser: the rest of the block keeps its colour.
  await page.getByLabel("Type Filter").selectOption("face");
  await pick(page, /^face:box:1:xmin|^face:box:1:ymin/);
  await open();
  await dialog.getByText("Face of Solid Body").first().waitFor();
  await dialog.getByLabel("Color Hex").fill("#ff0000");
  await dialog.getByLabel("Color Hex").press("Enter");
  await settled(page);
  await shot("face-red");
  await close();

  // The sketch dashed, 2 mm wide.
  await row("Sketch (2)").click();
  await open();
  await dialog.getByLabel("Line Font").selectOption("dashed");
  await settled(page);
  await dialog.getByLabel("Width").selectOption("2");
  await settled(page);
  await shot("sketch-dashed");
  await close();

  // The datum plane translucent.
  await row("Datum Plane (3)").click();
  await open();
  await dialog.getByLabel("Translucency").fill("80");
  await settled(page);
  await shot("datum-translucent");
  await close();

  // Inherit: the block takes the display of the red face.
  await row("Block (1)").click();
  await open();
  await dialog.getByText('Solid Body "Block (1)"').waitFor();
  await dialog.getByRole("button", { name: "Inherit" }).click();
  await dialog.getByText("Select Object to Inherit From").waitFor();
  await pick(page, /^face:box:1:xmin|^face:box:1:ymin/);
  await expectStatus(page, "Display inherited from Face of");
  await settled(page);
  await shot("inherit-from-face");
  await close();

  // Translucency dragged on the block, still selected by Inherit: a second click on its row would start renaming it
  // mid-drag. Previewed while the pointer moves, one step of undo where it is let go.
  await open();
  await dialog.getByText('Solid Body "Block (1)"').waitFor();
  const slider = dialog.getByLabel("Translucency");
  const box = await slider.boundingBox();
  if (!box) throw new Error("the Translucency slider should be shown");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  for (let step = 1; step <= 20; step++) await page.mouse.move(box.x + 2 + ((box.width * 0.6 - 2) * step) / 20, y);
  await shot("translucency-dragging");
  await page.mouse.up();
  await settled(page);
  const released = Number(await slider.inputValue());
  check(released > 40 && released < 80, `the slider should be let go near 60, it is at ${released}`);
  await shot("translucency-released");
  await close();
  await page.keyboard.press("Control+z");
  await settled(page);
  await row("Block (1)").click();
  await open();
  check((await slider.inputValue()) === "0", `one Undo should take the whole drag away, the slider is at ${await slider.inputValue()}`);
  await close();
  await page.getByLabel("Type Filter").selectOption("none");
}
