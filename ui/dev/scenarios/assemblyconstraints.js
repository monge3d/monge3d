// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { button, check, expectStatus, field, file, frames, hoverUntil, more, okAndWait, orient, probe, settled, typePoint } from "./helpers.js";

/**
 * Positioning parts by Assembly Constraints, the third step of Assemblies: a disc and a pin,
 * the pin put aside, then a Touch between the bottom of the pin and the top of the disc, a
 * Concentric between their circular edges, a Fix on the disc, the Touch suppressed and the
 * Concentric deleted from the Constraints folder, a Distance between the two top faces, each
 * checked by where the pin comes to, and the assembly saved and opened again with its constraints.
 * The pin, renamed, hidden and on its Entire Part, is then deleted with its constraints; Undo brings
 * it back as it was, Redo deletes it again, and the deletion is still undone after the engine restarts.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblyconstraints(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const constraint = (/** @type {RegExp} */ name) => folder.getByRole("treeitem").filter({ hasText: name });
  const origin = async (/** @type {string} */ name) => (await row(name).getAttribute("data-origin")) ?? "";
  const expectOrigin = async (/** @type {string} */ name, /** @type {string} */ expected) => {
    await page.waitForFunction((value) => [...document.querySelectorAll("li[data-component-id]")].some((each) => each.getAttribute("data-origin") === value), expected, { timeout: 10000 }).catch(() => {});
    check((await origin(name)) === expected, `${name} should be at ${expected}, it is at ${await origin(name)}`);
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const cylinder = async (/** @type {string} */ name, /** @type {string} */ diameter, /** @type {string} */ height) => {
    await more(page, "Cylinder");
    const dialog = page.getByRole("dialog", { name: "Cylinder" });
    await field(page, "Diameter", diameter);
    await field(page, "Height", height);
    await typePoint(page, "Specify Point", [null, null, null], dialog);
    await okAndWait(page, "Cylinder (1)");
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await cylinder("disc", "60", "10");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await cylinder("pin", "10", "30");

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["disc", "pin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name }).click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);

  // The pin put 50 mm aside, clear of the disc.
  await row("pin").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("50");
  await button(page, "OK").click();
  await expectOrigin("pin", "50,0,0");

  /** Clicks where the pointer is. */
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  /** From a point on a face, sideways pixel by pixel until an edge that matches is under the pointer. */
  const edgeFrom = async (/** @type {{x: number, y: number}} */ at, /** @type {RegExp} */ expected) => {
    for (let offset = 0; offset < 300; offset += 3) {
      for (const sign of [1, -1]) {
        await page.mouse.move(at.x + sign * offset, at.y);
        await frames(page);
        if (expected.test((await probe(page)) ?? "")) return;
      }
    }
    throw new Error(`no edge matching ${expected} beside ${at.x}, ${at.y}`);
  };
  const DISC_FACE = /^face:[1-3]$/;
  const PIN_FACE = /^face:[4-6]$/;

  // Touch Align, Prefer Touch: the bottom of the pin, seen from below, onto the top of the disc.
  await button(page, "Assembly Constraints").click();
  const dialog = page.getByRole("dialog", { name: "Assembly Constraints" });
  check((await dialog.getByRole("radio", { name: "Touch Align" }).getAttribute("aria-checked")) === "true", "Touch Align should be the type the dialog opens with");
  await orient(page, "Bottom");
  await settled(page);
  await hoverUntil(page, PIN_FACE, 16);
  await press();
  await dialog.getByText("Face of pin").waitFor();
  await orient(page, "Top");
  await settled(page);
  await hoverUntil(page, DISC_FACE, 16);
  await press();
  await dialog.getByText("Face of disc").waitFor();
  await frames(page);
  await shot("touch-picked");
  await button(page, "Apply").click();
  await expectOrigin("pin", "50,0,10");
  await constraint(/^Touch \(pin, disc\)/).waitFor();

  // Concentric: the bottom edge of the pin onto the top edge of the disc.
  await dialog.getByRole("radio", { name: "Concentric" }).click();
  await orient(page, "Bottom");
  await settled(page);
  await edgeFrom(await hoverUntil(page, PIN_FACE, 16), /^edge:[4-6]$/);
  await press();
  await orient(page, "Top");
  await settled(page);
  await edgeFrom(await hoverUntil(page, DISC_FACE, 16), /^edge:[1-3]$/);
  await press();
  await button(page, "Apply").click();
  await expectOrigin("pin", "0,0,10");
  await constraint(/^Concentric \(pin, disc\)/).waitFor();
  await orient(page, "Trimetric");
  await settled(page);
  await shot("concentric");

  // Center: its subtype says how many objects each side takes; Angle has Orient Angle, its axis picked first.
  await dialog.getByRole("radio", { name: "Center" }).click();
  await dialog.getByText("Select Object to Center").waitFor();
  await dialog.getByLabel("Subtype").selectOption("2to2");
  // The step label carries a screen-reader count: " (0)" while the slot is empty.
  for (const prompt of ["Select First Object to Center", "Select Second Object to Center", "Select First Object", "Select Second Object"]) await dialog.getByText(new RegExp(`^${prompt} \\(0\\)$`)).waitFor();
  await shot("center-2to2");
  await dialog.getByRole("radio", { name: "Angle" }).click();
  await dialog.getByLabel("Subtype").selectOption("orient");
  await dialog.getByText("Select Orient Axis").waitFor();
  await shot("orient-angle");

  // Fix on the disc: a click anywhere on it takes the component.
  await dialog.getByRole("radio", { name: "Fix" }).click();
  await orient(page, "Top");
  await settled(page);
  await hoverUntil(page, DISC_FACE, 16);
  await press();
  await dialog.getByText("Component disc").waitFor();
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await constraint(/^Fix \(disc\)/).waitFor();
  await expectOrigin("disc", "0,0,0");
  await expectOrigin("pin", "0,0,10");

  // The Touch suppressed from its check box, the Concentric deleted from its menu.
  await page.getByRole("checkbox", { name: /^Activate Touch \(pin, disc\)/ }).click();
  await expectStatus(page, "suppressed");
  check((await constraint(/^Touch/).getAttribute("data-status")) === "suppressed", "the Touch should be suppressed");
  await constraint(/^Concentric/).click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await constraint(/^Concentric/).waitFor({ state: "detached" });

  // Distance of 35 mm from the top of the disc, which is fixed, to the top of the pin: the pin rises 5 mm.
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Assembly Constraints").click();
  await dialog.getByRole("radio", { name: "Distance" }).click();
  await hoverUntil(page, DISC_FACE, 16);
  await press();
  await hoverUntil(page, PIN_FACE, 16);
  await press();
  await dialog.getByRole("textbox", { name: "Distance" }).fill("35");
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await expectOrigin("pin", "0,0,15");
  await constraint(/^Distance \(disc, pin\) = 35/).waitFor();
  check((await constraint(/^Distance/).getAttribute("data-status")) === "solved", `the Distance should be solved, it is ${await constraint(/^Distance/).getAttribute("data-status")}`);

  // Redefined by a double-click: 40 mm, the pin rises 5 mm more.
  const viewport = page.getByTestId("viewport");
  // Samples, frame by frame, the heights the components are drawn at, for the whole of a move.
  const watchHeights = () =>
    page.evaluate(() => {
      const host = document.querySelector('[data-testid="viewport"]');
      const seen = /** @type {number[]} */ ([]);
      const started = performance.now();
      /** @type {any} */ (window).__heights = seen;
      const sample = () => {
        for (const at of Object.values(JSON.parse(host?.getAttribute("data-component-positions") ?? "{}"))) seen.push(/** @type {number[]} */ (at)[2]);
        if (performance.now() - started < 2500) requestAnimationFrame(sample);
      };
      sample();
    });
  const heights = () => page.evaluate(() => /** @type {number[]} */ (/** @type {any} */ (window).__heights));
  const redefine = async (/** @type {string} */ value) => {
    await constraint(/^Distance/).dblclick();
    await dialog.getByRole("textbox", { name: "Distance" }).fill(value);
    return dialog;
  };
  check(await (await redefine("40")).getByRole("checkbox", { name: "Animate Component Motion" }).isChecked(), "Animate Component Motion should be on by default");
  await watchHeights();
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  // On a loaded machine the glide can end between two polls: the frames recorded by `watchHeights` are what is checked.
  const midway = await page.waitForFunction(() => {
    const host = document.querySelector('[data-testid="viewport"]');
    return host?.getAttribute("data-component-motion") === "true" && Object.values(JSON.parse(host.getAttribute("data-component-positions") ?? "{}")).some((at) => /** @type {number[]} */ (at)[2] > 15.5 && /** @type {number[]} */ (at)[2] < 19.5);
  }, undefined, { timeout: 5000 }).then(() => true, () => false);
  if (midway) await shot("gliding");
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-motion") === null, undefined, { timeout: 15000 });
  await expectOrigin("pin", "0,0,20");
  check((await heights()).some((z) => z > 15.5 && z < 19.5), "the pin should be drawn between its old and new height during the move");
  check(Math.abs(Math.max(...(await heights())) - 20) < 1e-3, "the pin should end at its new height");

  // With the option off the pin jumps: no frame shows it between the two heights.
  await redefine("45").then((opened) => opened.getByRole("checkbox", { name: "Animate Component Motion" }).uncheck());
  await watchHeights();
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await expectOrigin("pin", "0,0,25");
  await page.waitForTimeout(1200);
  check(await viewport.getAttribute("data-component-motion") === null, "no motion should run with Animate Component Motion off");
  check(!(await heights()).some((z) => z > 20.5 && z < 24.5), "the pin should jump, not glide, with Animate Component Motion off");
  await shot("jumped");

  // Back to 40 mm with the option on again, as the rest of the scenario expects.
  await redefine("40").then((opened) => opened.getByRole("checkbox", { name: "Animate Component Motion" }).check());
  await button(page, "OK").click();
  await dialog.waitFor({ state: "detached" });
  await expectOrigin("pin", "0,0,20");
  await orient(page, "Trimetric");
  await settled(page);
  await shot("constraints-folder");

  // Saved, and opened again from the file with its three constraints.
  await file(page, "Save As");
  await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill("mount");
  const download = page.waitForEvent("download");
  await button(page, "OK").click();
  const saved = await download;
  const content = await readFile((await saved.path()) ?? "", "utf8");
  await page.reload();
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "mount.mprt", mimeType: "application/json", buffer: Buffer.from(content) });
  // The assembly of the page before is back and open already: the file replaces it after the question.
  await page.getByRole("alertdialog", { name: "Open" }).getByRole("button", { name: "Replace" }).click();
  await settled(page);
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("pin").waitFor();
  await expectOrigin("pin", "0,0,20");
  await constraint(/^Distance \(disc, pin\) = 40/).waitFor();
  const listed = await folder.getByRole("treeitem").count();
  check(listed === 3, `the reopened assembly should hold three constraints, it holds ${listed}`);
  check((await constraint(/^Touch/).getAttribute("data-status")) === "suppressed", "the Touch should still be suppressed");
  await settled(page);
  await shot("reopened");

  // The pin renamed, shown as its Entire Part and hidden, then deleted: its two constraints go with it.
  const menu = page.getByRole("menu", { name: "Context menu" });
  await row("pin").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page.getByLabel("Component name").fill("long pin");
  await page.getByLabel("Component name").press("Enter");
  await row("long pin").waitFor();
  await row("long pin").click({ button: "right" });
  await menu.getByRole("menuitem", { name: /Replace Display Set/ }).hover();
  await page.getByRole("menu", { name: "Replace Display Set" }).getByRole("menuitem", { name: /Entire Part/ }).click();
  await expectStatus(page, "long pin shows Entire Part");
  // Controlled by the engine: the box changes once the engine has answered, which `uncheck` does not wait for.
  await page.getByRole("checkbox", { name: "Show long pin" }).click();
  await expectStatus(page, "long pin hidden");
  const expectPinBack = async (/** @type {string} */ when) => {
    await row("long pin").waitFor();
    await expectOrigin("long pin", "0,0,20");
    check(!(await page.getByRole("checkbox", { name: "Show long pin" }).isChecked()), `the pin should come back hidden ${when}`);
    check((await folder.getByRole("treeitem").count()) === 3, `the pin's constraints should come back with it ${when}: ${await folder.getByRole("treeitem").count()} listed`);
    await constraint(/^Distance \(disc, (long )?pin\) = 40/).waitFor();
    check((await constraint(/^Touch/).getAttribute("data-status")) === "suppressed", `the Touch should come back suppressed ${when}`);
    await row("long pin").click({ button: "right" });
    await menu.getByRole("menuitem", { name: /Replace Display Set/ }).hover();
    check((await page.getByRole("menu", { name: "Replace Display Set" }).getByRole("menuitem", { name: /Entire Part/ }).getAttribute("aria-checked")) === "true", `the pin should come back showing its Entire Part ${when}`);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
  };
  const expectPinGone = async () => {
    await row("long pin").waitFor({ state: "detached" });
    await constraint(/^Fix \(disc\)/).waitFor();
    check((await folder.getByRole("treeitem").count()) === 1, `only the Fix of the disc should stay, ${await folder.getByRole("treeitem").count()} constraints are listed`);
  };
  await row("long pin").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expectPinGone();
  await shot("component-deleted");

  // Undo brings it back as it was, Redo deletes it again.
  await page.keyboard.press("Control+z");
  await expectPinBack("after Undo");
  await page.keyboard.press("Control+y");
  await expectPinGone();

  // The engine restarts: the session comes back with its history, and the deletion can still be undone.
  await page.waitForTimeout(800);
  check((await page.evaluate(() => window.fetch("/engine/restart", { method: "POST" }).then((response) => response.status))) === 204, "the bench could not stop the engine");
  await page.keyboard.press("Control+z");
  const alert = page.getByRole("alertdialog", { name: "Alert" });
  await alert.getByText("The modelling engine was restarted").waitFor();
  await alert.getByRole("button", { name: "OK" }).click();
  await row("disc").waitFor();
  // The Undo that met the stopped engine is not replayed: the session came back as it was, without the pin.
  if ((await row("long pin").count()) === 0) await page.keyboard.press("Control+z");
  await expectPinBack("after the engine restarted");
  await settled(page);
  await shot("component-delete-undone");
}
