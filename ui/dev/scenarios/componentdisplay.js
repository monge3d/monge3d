// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, dialogAside, field, file, hoverUntil, more, okAndWait, orient, screenOf, settled, unpackAll, viewportBox, typePoint } from "./helpers.js";

/**
 * Edit Object Display on components, the display override of the assembly, the part untouched. Two
 * components of one pin. The first, clicked in the graphics window, is coloured red: the selection is let
 * go so that it shows red, and the dialog still holds it. The second, from the Assembly Navigator and
 * Ctrl+J, is given a dashed line font, a width and a translucency. Under the Component filter the first is
 * reset; Undo gives its red back. From the context menu of a row, Edit Display opens the dialog on it, and
 * Remove Component Display Override of Component Properties takes the second's lines away. With the dialog
 * opened first, on nothing, a pin picked in the view or the navigator fills its step, Shift takes it out. Last,
 * an assembly holding a pin beside that assembly as a subassembly: with the dialog opened first, the pin and then
 * a pin inside the subassembly are picked and recoloured, each alone drawn so; Reset and Undo on the latter;
 * Within Work Part Only, a pin of the subassembly stands for the subassembly. Under the Face filter, the top face
 * of a pin of the subassembly takes red from a swatch, which grows under the pointer; Undo takes it away.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function componentdisplay(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = tree.locator("li[data-component-id]");
  const dialog = page.getByRole("dialog", { name: "Edit Object Display" });
  const hexShown = () => dialog.getByLabel("Color Hex").inputValue();
  const close = async () => {
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await dialog.waitFor({ state: "detached" });
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  await more(page, "Cylinder");
  await field(page, "Diameter", "10");
  await field(page, "Height", "30");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("cdpin");
  const saved = page.waitForEvent("download");
  await button(page, "OK").click();
  await saved;

  await file(page, "New Assembly");
  await unpackAll(page);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (let added = 0; added < 2; added++) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: "cdpin", exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
  await rows.nth(1).click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);

  // The dialog opened first, with nothing selected: a pin picked in the view, then in the navigator, fills its step.
  const count = async (wanted, why) => {
    const shown = await dialog
      .getByText(`Select Objects (${wanted})`)
      .waitFor({ timeout: 5000 })
      .then(() => true, () => false);
    check(shown, `${why}: the step should count ${wanted}`);
  };
  await page.keyboard.press("Control+j");
  await dialog.waitFor();
  await count(0, "nothing selected");
  const first = await hoverUntil(page, /^component:cdpin:face:\d+$/, 12);
  await page.mouse.click(first.x, first.y);
  await count(1, "a pin picked in the view with the dialog open");
  check(await dialog.getByLabel("Line Font").isEnabled(), "the pin picked with the dialog open should be editable");
  await shot("dialog-first-view");
  // The cursor rested on the pin and its face long enough to hold QuickPick, which a click would open: moved away to drop it.
  await page.mouse.move(first.x + 20, first.y + 20);
  await page.mouse.move(first.x, first.y);
  await page.keyboard.down("Shift");
  await page.mouse.click(first.x, first.y);
  await page.keyboard.up("Shift");
  await count(0, "the pin Shift-clicked again");
  await rows.nth(0).click();
  await count(1, "a pin picked in the navigator with the dialog open");
  check(await dialog.getByLabel("Color Hex").isEnabled(), "the pin picked in the navigator should be editable");
  await shot("dialog-first-navigator");
  await close();
  await page.keyboard.press("Escape");
  await settled(page);

  // In the graphics window: a pin clicked, then Edit Object Display from the View tab.
  const on = await hoverUntil(page, /^component:cdpin:face:\d+$/, 12);
  await page.mouse.click(on.x, on.y);
  const picked = tree.locator("li[data-component-id][aria-selected=true]");
  await picked.waitFor();
  const redId = await picked.getAttribute("data-component-id");
  const red = tree.locator(`li[data-component-id="${redId}"]`);
  const other = tree.locator(`li[data-component-id]:not([data-component-id="${redId}"])`);
  await page.getByRole("tab", { name: "View", exact: true }).click();
  await page.locator('button[title^="Edit Object Display (Ctrl+J)"]').click();
  await dialog.waitFor();
  await dialog.getByText("Select Objects (1)").waitFor();
  await dialog.getByLabel("Color Hex").fill("#d62020");
  await dialog.getByLabel("Color Hex").press("Enter");
  await settled(page);
  await page.waitForFunction(() => document.querySelectorAll("li[data-component-id][aria-selected=true]").length === 0);
  await shot("view-red");
  check((await hexShown()) === "#d62020", `the dialog should still hold the red pin: ${await hexShown()}`);
  check(await dialog.getByLabel("Line Font").isEnabled(), "a component takes a line font");
  await close();

  // From the Assembly Navigator and Ctrl+J: the other pin dashed, wide and translucent.
  await other.click();
  await page.keyboard.press("Control+j");
  await dialog.waitFor();
  await dialog.getByText("Select Objects (1)").waitFor();
  await dialog.getByLabel("Line Font").selectOption("dashed");
  await settled(page);
  await dialog.getByLabel("Width").selectOption("1");
  await settled(page);
  await dialog.getByLabel("Translucency").fill("50");
  await settled(page);
  check((await dialog.getByLabel("Line Font").inputValue()) === "dashed", "the dashed font should be kept");
  await shot("navigator-dashed");
  await close();

  // Under the Component filter: the red pin picked and reset, then Undo gives its red back.
  await page.getByLabel("Type Filter").selectOption("component");
  const again = await hoverUntil(page, /^component:cdpin:face:\d+$/, 12);
  await page.mouse.click(again.x, again.y);
  await page.keyboard.press("Control+j");
  await dialog.waitFor();
  check((await picked.getAttribute("data-component-id")) === redId, "the same pin should be picked under the Component filter");
  check((await hexShown()) === "#d62020", `the pin picked under the Component filter should be the red one: ${await hexShown()}`);
  await dialog.getByRole("button", { name: "Reset", exact: true }).click();
  await settled(page);
  await shot("filter-reset");
  await close();
  await page.getByLabel("Type Filter").selectOption("none");
  await button(page, "Undo").click();
  await settled(page);

  // From the context menu of its row: Edit Display shows its red again.
  await red.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Display" }).click();
  await dialog.waitFor();
  check((await hexShown()) === "#d62020", `Undo should give the pin its red back: ${await hexShown()}`);
  await shot("menu-undone");
  await close();

  // Remove Component Display Override takes every override of the second pin away, its lines included.
  await other.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Properties" }).click();
  const properties = page.getByRole("dialog", { name: "Component Properties" });
  await properties.waitFor();
  await properties.getByRole("tab", { name: "Assembly", exact: true }).click();
  await properties.getByRole("button", { name: "Remove Component Display Override" }).click();
  await properties.getByRole("button", { name: "OK" }).click();
  await properties.waitFor({ state: "detached" });
  await settled(page);
  await other.click();
  await page.keyboard.press("Control+j");
  await dialog.waitFor();
  check((await dialog.getByLabel("Line Font").inputValue()) === "solid", "the override removed should take the dashed font away");
  await shot("override-removed");
  await close();

  // The assembly saved as a subassembly S of two pins, in a new assembly beside a first-level pin P, 50 to the left.
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("cdsub");
  const kept = page.waitForEvent("download");
  await button(page, "OK").click();
  await kept;
  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  for (const part of ["cdsub", "cdpin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: part, exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
  }
  const row = (/** @type {string} */ path) => tree.locator(`li[data-component-path="${path}"]`);
  await row("2").waitFor();
  await unpackAll(page);
  if (!(await row("1/1").isVisible())) await tree.getByRole("button", { name: /^Expand / }).first().click();
  await row("1/1").waitFor();
  await row("2").click();
  await button(page, "Move Component").click();
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("-X");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await move.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await orient(page, "Trimetric");
  await page.keyboard.press("Control+f");
  await settled(page);

  // The colour drawn on the axis of a pin, halfway up, the pointer out of the way.
  const pinP = [-50, 0, 15];
  const pinQ = [0, 0, 15];
  const pinOther = [50, 0, 15];
  const drawnAt = async (/** @type {number[][]} */ points) => {
    const box = await viewportBox(page);
    await page.mouse.move(box.x + box.width - 4, box.y + box.height - 4);
    await settled(page);
    const at = [];
    for (const point of points) at.push(await screenOf(page, point));
    const png = await page.screenshot();
    return page.evaluate(
      async ({ data, at }) => {
        const image = new window.Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [image.width, image.height];
        const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
        context.drawImage(image, 0, 0);
        const scale = image.width / window.innerWidth;
        return at.map(({ x, y }) => [...context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data].slice(0, 3));
      },
      { data: png.toString("base64"), at },
    );
  };
  const greenish = (/** @type {number[]} */ [r, g, b]) => g > r + 40 && g > b + 40;
  const bluish = (/** @type {number[]} */ [r, g, b]) => b > r + 40 && b > g + 20;
  const recolour = async (/** @type {string} */ hex) => {
    await dialog.getByLabel("Color Hex").fill(hex);
    await dialog.getByLabel("Color Hex").press("Enter");
    await settled(page);
  };

  // Ctrl+J with nothing selected; the first-level pin P picked in the view, then given green.
  await page.keyboard.press("Control+j");
  await dialog.waitFor();
  await count(0, "nothing selected in the upper assembly");
  await dialogAside(page, "Edit Object Display");
  const atP = await screenOf(page, pinP);
  await page.mouse.click(atP.x, atP.y);
  await count(1, "the first-level pin picked in the view with the dialog open");
  check(await dialog.getByLabel("Color Hex").isEnabled(), "the first-level pin should be editable");
  await recolour("#20c020");
  let drawn = await drawnAt([pinP, pinQ, pinOther]);
  check(greenish(drawn[0]), `the first-level pin should be drawn green: ${drawn[0]}`);
  check(!greenish(drawn[1]) && !greenish(drawn[2]), `the pins of the subassembly should not turn green: ${drawn[1]} ${drawn[2]}`);
  await shot("upper-first-level-green");

  // The pin Q inside the subassembly, picked in the view: that very pin, not the subassembly, turns blue.
  const atQ = await screenOf(page, pinQ);
  await page.mouse.click(atQ.x, atQ.y);
  await count(1, "a pin of the subassembly picked in the view with the dialog open");
  check(!(await dialog.getByText("cdsub", { exact: true }).isVisible()), "the pin, not the subassembly, should be the object listed");
  check(await dialog.getByLabel("Line Font").isEnabled(), "the pin of the subassembly should be editable");
  await recolour("#2040e0");
  drawn = await drawnAt([pinP, pinQ, pinOther]);
  check(bluish(drawn[1]), `the pin of the subassembly should be drawn blue: ${drawn[1]}`);
  check(greenish(drawn[0]) && !bluish(drawn[2]), `only that pin should change: ${drawn[0]} ${drawn[2]}`);
  await shot("upper-nested-blue");

  // The same pin from the navigator: one object, holding its blue; Reset takes it away, Undo gives it back.
  await row("1/1").click();
  await count(1, "a pin of the subassembly picked in the navigator with the dialog open");
  check((await hexShown()) === "#2040e0", `the navigator row should hold the pin's blue: ${await hexShown()}`);
  await dialog.getByRole("button", { name: "Reset", exact: true }).click();
  await settled(page);
  drawn = await drawnAt([pinQ]);
  check(!bluish(drawn[0]), `Reset should take the blue away: ${drawn[0]}`);
  await close();
  await button(page, "Undo").click();
  await settled(page);
  drawn = await drawnAt([pinQ]);
  check(bluish(drawn[0]), `Undo should give the blue back: ${drawn[0]}`);
  await shot("upper-nested-undone");

  // Within Work Part Only, the displayed assembly being the work part: a pin of the subassembly picked stands for the subassembly.
  await page.getByLabel("Selection Scope").selectOption("workPart");
  await page.keyboard.press("Control+j");
  await dialog.waitFor();
  await page.mouse.click(atQ.x, atQ.y);
  await count(1, "the subassembly taken within the work part only");
  check(await dialog.getByText("cdsub", { exact: true }).isVisible(), "within the work part only, the subassembly should be the object listed");
  await shot("upper-work-part-scope");
  await close();
  await page.getByLabel("Selection Scope").selectOption("entire");

  // A face of a component: the top of the pin of the subassembly at the right, picked under the Face filter, turns red alone.
  const reddish = (/** @type {number[]} */ [r, g, b]) => r > g + 60 && r > b + 60;
  const top = [50, 0, 30];
  await page.getByLabel("Type Filter").selectOption("face");
  await page.keyboard.press("Control+j");
  await dialog.waitFor();
  await dialogAside(page, "Edit Object Display");
  const atTop = await screenOf(page, top);
  await page.mouse.click(atTop.x, atTop.y);
  await count(1, "a face of a component picked with the dialog open");
  check(await dialog.getByText(/^Face of /).isVisible(), "the face of the component should be listed as a face");
  check(await dialog.getByLabel("Red", { exact: true }).isEnabled(), "the face of a component should take a colour");
  const swatch = dialog.getByLabel("Red", { exact: true });
  check((await swatch.getAttribute("title")) === "Red", "a swatch should be named in its tooltip");
  await swatch.hover();
  const grown = await page
    // The styling grows it by the `scale` property, which `transform` does not show: the drawn box does.
    .waitForFunction((element) => /** @type {HTMLElement} */ (element).getBoundingClientRect().width > /** @type {HTMLElement} */ (element).offsetWidth * 1.2, await swatch.elementHandle(), { timeout: 3000 })
    .then(() => true, () => false);
  check(grown, "a swatch under the pointer should grow");
  await shot("face-swatch-hover");
  await swatch.click();
  await settled(page);
  drawn = await drawnAt([top, pinOther]);
  check(reddish(drawn[0]), `the top face of the pin should be drawn red: ${drawn[0]}`);
  check(!reddish(drawn[1]), `the side of that pin should keep its colour: ${drawn[1]}`);
  await shot("component-face-red");
  await close();
  await button(page, "Undo").click();
  await settled(page);
  drawn = await drawnAt([top]);
  check(!reddish(drawn[0]), `Undo should take the red of the face away: ${drawn[0]}`);
  await page.getByLabel("Type Filter").selectOption("none");
}
