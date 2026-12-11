// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, more, okAndWait, orient, pick, settled, tab, unpackAll, viewportBox } from "./helpers.js";

/**
 * Tools > Animation in a part: the block carried along one of its edges while its colour changes, then a
 * second study whose section sweeps across it; the studies are chosen, renamed and deleted in the dialog.
 * Then in an assembly without any expression driven: a plate lifted and turned by a move
 * effect while it fades, and a camera going from the view of the start to the top view. The frames
 * need no computing by the engine; a camera key changed keeps them; a bar stretched by its end on the
 * timeline lengthens its effect; closing gives back the view and the plate as they were.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function animationeffects(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "100");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");

  await orient(page, "Trimetric");
  await settled(page);
  const partBox = await viewportBox(page);
  await pick(page, /^edge:/, 8);
  await tab(page, "Tools");
  await button(page, "Animation").click();
  const studies = page.getByRole("dialog", { name: "Animation" });
  await studies.getByLabel("Frames per Second").fill("10");
  await studies.getByLabel("Effect", { exact: true }).selectOption("path");
  await studies.getByRole("button", { name: "Add Effect" }).click();
  check((await studies.getByRole("row", { name: "Effect 1" }).count()) === 1, "the selected edge makes the path of the block");
  await studies.getByLabel("Orientation 1").selectOption("follow");
  await studies.getByLabel("Effect", { exact: true }).selectOption("colour");
  await studies.getByRole("button", { name: "Add Effect" }).click();
  await studies.getByLabel("Effect Start 2").fill("0");
  const still = await page.screenshot({ clip: partBox });
  await studies.getByRole("button", { name: "Compute", exact: true }).click();
  await studies.getByRole("button", { name: "Compute Again" }).waitFor();
  await studies.getByRole("button", { name: "Go to End" }).click();
  await settled(page);
  const carried = await page.screenshot({ clip: partBox });
  check(!still.equals(carried), "the block is carried along its edge and coloured");
  await shot("animation-body-path");
  await studies.getByRole("button", { name: "Save" }).click();
  await expectStatus(page, "Animation Animation1 saved with the part");

  await studies.getByRole("button", { name: "New", exact: true }).click();
  check((await studies.getByLabel("Name", { exact: true }).inputValue()) === "Animation2", "a new study takes the next free name");
  check((await studies.getByRole("row", { name: "Effect 1" }).count()) === 0, "a new study has no effect");
  await studies.getByLabel("Effect", { exact: true }).selectOption("section");
  await studies.getByRole("button", { name: "Add Effect" }).click();
  await studies.getByRole("button", { name: "Compute", exact: true }).click();
  await studies.getByRole("button", { name: "Compute Again" }).waitFor();
  for (let k = 0; k < 5; k++) await studies.getByRole("button", { name: "Step", exact: true }).click();
  await settled(page);
  const cut = await page.screenshot({ clip: partBox });
  check(!cut.equals(still) && !cut.equals(carried), "halfway, the section cuts the block across the middle");
  await shot("animation-section");
  await studies.getByRole("button", { name: "Save" }).click();
  await expectStatus(page, "Animation Animation2 saved with the part");
  check((await studies.getByLabel("Study", { exact: true }).locator("option").count()) === 2, "both studies are kept with the part");

  await studies.getByLabel("Study", { exact: true }).selectOption("Animation1");
  await studies.getByLabel("Orientation 1").waitFor();
  check((await studies.getByLabel("Orientation 1").inputValue()) === "follow", "the first study comes back with its path");
  await studies.getByLabel("Name", { exact: true }).fill("Carried");
  await studies.getByRole("button", { name: "Rename" }).click();
  await expectStatus(page, "Animation Animation1 renamed Carried");
  check((await studies.getByLabel("Study", { exact: true }).inputValue()) === "Carried", "the study is renamed in the list");
  await shot("animation-studies");
  await studies.getByRole("button", { name: "Delete" }).click();
  await expectStatus(page, "Animation Carried deleted");
  check((await studies.getByLabel("Name", { exact: true }).inputValue()) === "Animation2", "the study left is opened");
  await studies.getByRole("button", { name: "Close", exact: true }).last().click();
  await studies.waitFor({ state: "detached" });
  await button(page, "Animation").click();
  await studies.getByRole("row", { name: "Effect 1" }).waitFor();
  check((await studies.getByLabel("Section From 1").count()) === 1, "the dialog opens the study chosen last");
  await studies.getByRole("button", { name: "Close", exact: true }).last().click();
  await studies.waitFor({ state: "detached" });
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("plate");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Add Component").click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  await add.getByRole("listbox", { name: "Loaded Parts" }).getByRole("option", { name: "plate", exact: true }).click();
  await button(page, "OK").click();
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 1);
  await orient(page, "Trimetric");
  await settled(page);
  const box = await viewportBox(page);
  const before = await page.screenshot({ clip: box });

  await tab(page, "Tools");
  await button(page, "Animation").click();
  const dialog = page.getByRole("dialog", { name: "Animation" });
  await dialog.getByLabel("Frames per Second").fill("10");
  await dialog.getByRole("button", { name: "Add Effect" }).click();
  await dialog.getByLabel("Spin 1").fill("90");
  await dialog.getByLabel("Effect Easing 1").selectOption("easeInOut");
  await dialog.getByLabel("Effect", { exact: true }).selectOption("translucency");
  await dialog.getByRole("button", { name: "Add Effect" }).click();
  await dialog.getByLabel("Effect Start 2").fill("0");
  await dialog.getByLabel("Duration", { exact: true }).fill("1");
  check((await dialog.getByText("11 frames").count()) === 1, "the effects last one second: eleven frames");

  await dialog.getByRole("button", { name: "Compute", exact: true }).click();
  await dialog.getByRole("button", { name: "Compute Again" }).waitFor();
  await dialog.getByRole("button", { name: "Add Key" }).click();
  check((await dialog.getByLabel("Key Time 1").inputValue()) === "0", "the first key is at the frame shown");
  await dialog.getByRole("button", { name: "Go to End" }).click();
  await orient(page, "Top");
  await settled(page);
  await dialog.getByRole("button", { name: "Add Key" }).click();
  check((await dialog.getByLabel("Key Time 2").inputValue()) === "1", "the second key is at the last frame");
  check((await dialog.getByRole("button", { name: "Compute Again" }).count()) === 1, "a camera key added keeps the frames");
  await settled(page);
  const end = await page.screenshot({ clip: box });
  check(!before.equals(end), "the plate lifted, turned and faded, seen from the top");
  await shot("animation-effects-end");

  for (let k = 0; k < 5; k++) await dialog.getByRole("button", { name: "Step Back" }).click();
  check((await dialog.getByLabel("Frame", { exact: true }).innerText()).startsWith("6 / 11"), "five steps back lead to the sixth frame");
  await settled(page);
  const middle = await page.screenshot({ clip: box });
  check(!middle.equals(end) && !middle.equals(before), "halfway, the camera and the plate are between their ends");
  await shot("animation-effects-middle");

  // The end of the move's bar dragged half the timeline to the right: the move lasts half as long again.
  const timeline = await dialog.getByRole("slider", { name: "Timeline" }).boundingBox();
  const handle = await dialog.getByLabel("End of Effect 1").boundingBox();
  if (!timeline || !handle) throw new Error("the timeline is not shown");
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + timeline.width / 4, handle.y + handle.height / 2, { steps: 4 });
  await page.mouse.move(handle.x + handle.width / 2 + timeline.width / 2, handle.y + handle.height / 2, { steps: 4 });
  await page.mouse.up();
  const stretched = Number(await dialog.getByLabel("Effect Duration 1").inputValue());
  check(stretched >= 1.3 && stretched <= 1.7, `the move is stretched to about 1.5 s, got ${stretched}`);
  check((await dialog.getByText("16 frames").count()) === 1, "the study is longer by the stretch");
  await shot("animation-effects-stretched");

  await dialog.getByRole("button", { name: "Save" }).click();
  await expectStatus(page, "Animation Animation1 saved with the part");
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });
  await settled(page);
  const after = await page.screenshot({ clip: box });
  check(!after.equals(end) && !after.equals(middle), "closing gives back the view and the plate as they were");
  await shot("animation-effects-closed");

  await tab(page, "Tools");
  await button(page, "Animation").click();
  await dialog.getByRole("row", { name: "Effect 2" }).waitFor();
  check((await dialog.getByLabel("Spin 1").inputValue()) === "90", "the saved study comes back with its effects");
  check((await dialog.getByRole("row", { name: "Key 2" }).count()) === 1, "and its camera keys");
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await dialog.waitFor({ state: "detached" });
}
