// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, finishSketch, frames, hoverUntil, more, okAndWait, orient, settled, sketchOn, tab, typeDimension, viewportBox } from "./helpers.js";

/**
 * Design in context, continued: a pin above a plate, the pin the work part. An extrusion of the pin
 * stops on the top face of the plate (Until Selected) and follows the plate when it moves; the pin's
 * block edited from the Part Navigator, rolled back where the pin is; and the rest of the assembly
 * de-emphasised on the light theme.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function workpart2(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const viewport = page.locator('[data-testid="viewport"]');
  const volume = parts.getByTestId("volume");
  const expectVolume = async (/** @type {string} */ value) => {
    for (let tries = 0; tries < 60 && !(await volume.innerText().catch(() => "")).includes(value); tries++) await page.waitForTimeout(250);
    check((await volume.innerText()).includes(value), `the work part should be ${value} mm3, it is ${await volume.innerText()}`);
  };
  const PLATE_FACE = /^component:ctxplate:face:\d+$/;
  const PIN_FACE = /^component:ctxpin:face:\d+$/;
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
  await block("ctxplate", ["60", "40", "10"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("ctxpin", ["10", "10", "30"]);

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["ctxplate", "ctxpin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).last().click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  const move = page.getByRole("dialog", { name: "Move Component" });
  const moveBy = async (/** @type {string} */ name, /** @type {string} */ vector, /** @type {string} */ distance) => {
    await page.getByRole("tab", { name: "Assembly Navigator" }).click();
    await row(name).click();
    await tab(page, "Assemblies");
    await button(page, "Move Component").click();
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption(vector);
    await move.getByLabel("Distance").fill(distance);
    await button(page, "OK").click();
    await expectStatus(page, `${name} moved`);
    await settled(page);
  };
  // The pin above the middle of the plate: a Fit in the Top view puts it at the centre of the graphics window.
  await moveBy("ctxpin", "+X", "25");
  await moveBy("ctxpin", "+Y", "15");
  await moveBy("ctxpin", "+Z", "30");

  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("ctxpin").dblclick();
  await expectStatus(page, "ctxpin is the work part");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await parts.getByText("Block (1)", { exact: true }).waitFor();
  await tab(page, "Home");

  // A circle on the top of the pin, extruded down until the top face of the plate: 20 mm below the pin.
  await orient(page, "Top");
  await page.keyboard.press("Control+f");
  await settled(page);
  await sketchOn(page, PIN_FACE);
  const face = await viewportBox(page);
  await button(page, "Circle").click();
  await clickAt(page, face.cx, face.cy);
  await page.mouse.move(face.cx + 10, face.cy + 4);
  await frames(page);
  await clickAt(page, face.cx + 14, face.cy);
  await button(page, "Quick Dimension").click();
  await clickAt(page, face.cx + 14, face.cy);
  await clickAt(page, face.cx + 80, face.cy - 60);
  await typeDimension(page, "6");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await finishSketch(page);
  await parts.getByText("Sketch (2)", { exact: true }).click();
  await button(page, "Extrude").click();
  await page.getByText("Select Curve (1)").waitFor();
  await page.getByLabel("Reverse Direction").check();
  await page.getByLabel("Boolean").selectOption("unite");
  await page.getByLabel("End", { exact: true }).selectOption("untilSelected");
  await orient(page, "Top");
  await settled(page);
  const plateTop = await hoverUntil(page, PLATE_FACE, 16);
  await clickAt(page, plateTop.x, plateTop.y);
  await page.getByText("Select Object (1)").waitFor();
  await page.waitForTimeout(500);
  await shot("until-selected-preview");
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  // The face of the plate comes into the pin by a link made before the extrusion.
  await parts.getByText(/^Extrude \(\d+\)$/).waitFor();
  check((await parts.getByText(/Link/).count()) > 0,`the face of the plate should come into the pin by a link: ${await parts.innerText()}`);
  // 10 x 10 x 30, and a cylinder 6 across from the pin down to the plate: 3000 + 9 pi x 20.
  await expectVolume("3565.49");
  await shot("until-selected-made");

  // The plate 5 lower: the cylinder, still down to its top face, 25 below the pin: 3000 + 9 pi x 25. And back.
  await moveBy("ctxplate", "-Z", "5");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await expectVolume("3706.86");
  await shot("link-follows-plate");
  await moveBy("ctxplate", "+Z", "5");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  await expectVolume("3565.49");

  // The pin's block edited from the Part Navigator: the pin rolled back where it is, the block previewed there, 40 high.
  const bounds = async () => (await viewport.getAttribute("data-component-bounds")) ?? "";
  await parts.getByText("Block (1)", { exact: true }).dblclick();
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await field(page, "Height (ZC)", "40");
  await page.waitForTimeout(800);
  await shot("edit-block-of-work-part");
  await button(page, "OK").click();
  await page.getByRole("dialog", { name: "Block" }).waitFor({ state: "detached" });
  // 10 x 10 x 40 and the cylinder, still down to the plate, 20 below it: 4000 + 9 pi x 20.
  await expectVolume("4565.49");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-bounds")?.split(",")[5] === "70");
  check((await bounds()).split(",")[2] === "0", `the plate should stay where it is: the assembly spans ${await bounds()}`);
  await settled(page);
  await shot("block-of-work-part-edited");


  // A constraint in context: the front of the pin aligned with the front of the plate, then undone.
  // The pin's link to the plate's top face is not drawn over that face: a face of the plate is taken as the plate's.
  const origin = async (/** @type {string} */ name) => (await row(name).getAttribute("data-origin")) ?? "";
  const expectOrigin = async (/** @type {string} */ name, /** @type {string} */ expected) => {
    await page.waitForFunction((value) => [...document.querySelectorAll("li[data-component-id]")].some((each) => each.getAttribute("data-origin") === value), expected, { timeout: 10000 }).catch(() => {});
    check((await origin(name)) === expected, `${name} should be at ${expected}, it is at ${await origin(name)}`);
  };
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await expectOrigin("ctxpin", "25,15,30");
  await tab(page, "Assemblies");
  await button(page, "Assembly Constraints").click();
  const constraints = page.getByRole("dialog", { name: "Assembly Constraints" });
  await constraints.getByLabel("Orientation").selectOption("align");
  await orient(page, "Front");
  await settled(page);
  // The pin's extrusion runs down to its link of the plate and follows it: only its block's faces take a constraint.
  const status = page.getByLabel("Status", { exact: true });
  const hoverFace = async (/** @type {RegExp} */ face, /** @type {RegExp} */ named) => {
    const box = await viewportBox(page);
    for (let ring = 0; ring < 20; ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          await page.mouse.move(box.cx + i * 16, box.cy + j * 16);
          await frames(page);
          const hovered = `component:${(await page.locator('[data-testid="viewport"]').getAttribute("data-hover-component")) ?? ""}`;
          if (face.test(hovered) && named.test(await status.innerText())) return;
        }
      }
    }
    throw new Error(`no face matching ${named} under the pointer`);
  };
  for (const [face, named, name] of /** @type {[RegExp, RegExp, string][]} */ ([
    [PIN_FACE, /^Face of Block \(1\) in ctxpin$/, "ctxpin"],
    [PLATE_FACE, /^Face of (Block \(1\)|Extrude \(\d+\)) in ctxplate$/, "ctxplate"],
  ])) {
    await hoverFace(face, named);
    await page.mouse.down();
    await page.mouse.up();
    await constraints.getByText(`Face of ${name}`).waitFor();
  }
  await shot("constraint-in-context-picked");
  await button(page, "OK").click();
  await constraints.waitFor({ state: "detached" });
  await expectOrigin("ctxpin", "25,0,30");
  await expectOrigin("ctxplate", "0,0,0");
  await page.keyboard.press("Control+z");
  await expectOrigin("ctxpin", "25,15,30");
  await expectOrigin("ctxplate", "0,0,0");
  check((await page.getByRole("tree", { name: "Constraints" }).getByRole("treeitem").count()) === 0, "the constraint should be undone");
  await tab(page, "Home");

  // The light theme: the plate, de-emphasised, still reads against the light background.
  await file(page, "Preferences");
  const preferences = page.getByRole("dialog", { name: "Preferences" });
  await preferences.getByLabel("Theme").selectOption("light");
  await preferences.getByRole("button", { name: "Close" }).last().click();
  await tab(page, "View");
  await button(page, "Isometric").click();
  await tab(page, "Home");
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("light-theme-work-part");
}
