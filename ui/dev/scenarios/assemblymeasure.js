// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, frames, hoverUntil, measure, more, okAndWait, orient, pick, screenOf, settled, tab, viewportBox } from "./helpers.js";

/**
 * Picking and measuring across the parts of an assembly, the second step of Assemblies: a
 * plate and a pin placed where they clash, Simple Interference showing the solid in common and
 * its volume, the pin moved aside, the distance between a face of each measured, Assembly
 * Clearance finding the pair within its zone, then a face of the pin designated with the Face
 * filter and the Selection Scope narrowed to the assembly's own geometry. Last, the Snap Point bar
 * while Measure takes points, measured against a face and against each other, and while Move
 * Component takes its From and To Points, a type turned off on it no longer snapping, the move
 * applied by the snapped coordinates. Measure Body on the pin, Associative, makes its volume an
 * expression and its center of mass a point of the assembly.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblymeasure(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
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
  await block("plate", ["60", "40", "10"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  // A New pressed on an empty part leaves a document behind, which Loaded Parts does not list.
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("pin", ["10", "10", "30"]);

  await file(page, "New Assembly");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["plate", "pin"]) {
    await button(page, "Add Component").click();
    // Earlier scenarios of an `--all` run may have loaded a part of the same name; ours is the latest, listed last.
    await add.getByRole("option", { name, exact: true }).last().click();
    if (name === "plate") {
      const listed = await add.getByRole("listbox", { name: "Loaded Parts" }).getByRole("option").allInnerTexts();
      // Under `--all`, parts loaded by earlier scenarios stay listed, an untitled one among them;
      // the empty template part can only be told apart when this scenario runs alone.
      const alone = listed.every((n) => n === "plate" || n === "pin" || n.startsWith("Untitled part"));
      const ok = alone ? listed.join(",") === "plate,pin" : listed.includes("plate") && listed.includes("pin");
      check(ok, `Loaded Parts should list plate and pin, and no empty template part, it lists ${listed.join(", ")}`);
    }
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);

  // Simple Interference between the two components selected in the Assembly Navigator.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("plate").click();
  await row("pin").click({ modifiers: ["Control"] });
  await tab(page, "Analysis");
  await button(page, "Simple Interference").click();
  const interference = page.getByRole("dialog", { name: "Simple Interference" });
  await button(page, "Apply").click();
  await interference.getByText("1000 mm³ in common").waitFor();
  check((await interference.getByLabel("Results", { exact: true }).innerText()).includes("Hard"), "the plate and the pin should clash");
  await settled(page);
  await shot("interference-hard");
  await page.keyboard.press("Escape");
  await interference.waitFor({ state: "detached" });

  // The pin moved 80 mm along X: 20 mm beside the plate.
  await tab(page, "Assemblies");
  await row("pin").click();
  await button(page, "Move Component").click();
  const move = page.getByRole("dialog", { name: "Move Component" });
  await move.getByLabel("Motion").selectOption("distance");
  await move.getByLabel("Specify Vector").selectOption("+X");
  await move.getByLabel("Distance").fill("80");
  await button(page, "OK").click();
  await expectStatus(page, "pin moved");
  await settled(page);

  // From the top, the top face of the plate and that of the pin: 20 mm apart along X and along Z.
  await orient(page, "Top");
  const box = await viewportBox(page);
  await page.mouse.move(box.cx, box.cy);
  // Zoomed out so that both parts lie within the reach of `hoverUntil`.
  for (let turn = 0; turn < 2; turn++) await page.mouse.wheel(0, 400);
  await settled(page);
  const text = await measure(page, [/^face:[1-6]$/, /^face:([7-9]|1[0-2])$/], /28\.28/);
  check(/Minimum Distance\s*28\.28/.test(text) && /Angle\s*0/.test(text), `the two top faces should be 28.28 mm apart and parallel: ${text}`);

  // Measured again to see it: the faces highlighted, the distance drawn between them.
  await tab(page, "Analysis");
  await button(page, "Measure").click();
  await hoverUntil(page, /^face:[1-6]$/, 16).then(async (at) => page.mouse.click(at.x, at.y));
  await hoverUntil(page, /^face:([7-9]|1[0-2])$/, 16).then(async (at) => page.mouse.click(at.x, at.y));
  await page.getByRole("dialog", { name: "Measure" }).getByText(/28\.28/).first().waitFor();
  await frames(page);
  await shot("measure-across");
  await page.keyboard.press("Escape");

  // Assembly Clearance with a zone of 25 mm: the pair is Soft, 20 mm apart.
  await orient(page, "Trimetric");
  await tab(page, "Analysis");
  await button(page, "Assembly Clearance").click();
  const clearance = page.getByRole("dialog", { name: "Assembly Clearance" });
  await clearance.getByLabel("Default Clearance Zone").fill("25");
  await button(page, "Apply").click();
  await clearance.getByText("20 mm apart").waitFor();
  check((await clearance.getByLabel("Results", { exact: true }).innerText()).includes("Clearance Below"), "the pin should be within the clearance zone");
  await settled(page);
  await shot("clearance-soft");
  // An exception ignores the pair: analysed again, nothing is left to look at.
  await clearance.getByRole("button", { name: "Ignore" }).click();
  await clearance.getByLabel("Exceptions").getByText("Ignored").waitFor();
  await button(page, "Apply").click();
  await clearance.getByText("No interference").waitFor();
  await clearance.getByText(/1 left out by exceptions/).waitFor();
  await shot("clearance-exception");
  await page.keyboard.press("Escape");

  // The Face filter designates a face of the pin, named with its component.
  await page.getByLabel("Type Filter").selectOption("face");
  await hoverUntil(page, /^face:([7-9]|1[0-2])$/, 16);
  await expectStatus(page, /^Face of Block \(1\) in pin$/);
  await page.mouse.down();
  await page.mouse.up();
  await frames(page);
  await shot("face-of-pin");

  // Within Work Part Only, the assembly being the work part: its components are designated, being objects of it, their faces not.
  await page.getByLabel("Selection Scope").selectOption("workPart");
  await page.getByLabel("Type Filter").selectOption("none");
  await hoverUntil(page, /^face:([7-9]|1[0-2])$/, 16);
  await expectStatus(page, "Component pin");
  check(!(await page.getByText(/^Face of Block \(1\) in pin$/).isVisible()), "a face of a component should not be preselected within the work part only");

  // Points snapped from the Snap Point bar, aimed at where they are drawn: the middle of the plate's top front edge, the pin's top face, the middle of its top front edge.
  const plateMid = /** @type {[number, number, number]} */ ([30, 0, 10]);
  const pinMid = /** @type {[number, number, number]} */ ([85, 0, 30]);
  await page.getByLabel("Selection Scope").selectOption("entire");
  await orient(page, "Top");
  await tab(page, "Analysis");
  await button(page, "Measure").click();
  const measuring = page.getByRole("dialog", { name: "Measure" });
  const what = measuring.getByRole("group", { name: "Measure What" });
  const bar = page.getByRole("toolbar", { name: "Snap Point" });
  const results = () => measuring.getByLabel("Results", { exact: true }).innerText();
  // Selecting objects, the middle of an edge of a component in reach is taken as a point.
  await bar.waitFor();
  await snapAt(page, plateMid, "Mid Point");
  await measuring.getByText("1. Mid Point (30, 0, 10)").waitFor();
  await shot("measure-object-edge-snap");
  await measuring.getByRole("button", { name: "Remove 1", exact: true }).click();
  await what.getByRole("button", { name: "Point", exact: true }).click();
  await snapAt(page, plateMid, "Mid Point");
  await measuring.getByText("1. Mid Point (30, 0, 10)").waitFor();
  // A point against a face: the type buttons feed one List.
  await what.getByRole("button", { name: "Object", exact: true }).click();
  const pinTop = await screenOf(page, [85, 5, 30]);
  await clickAt(page, pinTop.x, pinTop.y);
  await measuring.getByText(/^2\. Face/).waitFor();
  await page.waitForFunction(() => /Minimum Distance\s*53\.85/.test(document.querySelector('[aria-label="Results"]')?.textContent ?? ""));
  await frames(page);
  await shot("measure-point-to-face");
  // A third item starts the List again; two points give their distance.
  await what.getByRole("button", { name: "Point", exact: true }).click();
  await snapAt(page, pinMid, "Mid Point");
  await measuring.getByText("1. Mid Point (85, 0, 30)").waitFor();
  await snapAt(page, plateMid, "Mid Point");
  await measuring.getByText("2. Mid Point (30, 0, 10)").waitFor();
  const between = await results();
  check(/Distance\s*58\.5235/.test(between) && /Delta X, Y, Z\s*-55, 0, -20/.test(between), `the two snapped points should be 58.5235 mm apart: ${between}`);
  await frames(page);
  await shot("measure-points-snap");
  await page.keyboard.press("Escape");
  await measuring.waitFor({ state: "detached" });

  // Move Component from the middle of the pin's top edge to that of the plate's, then applied.
  await tab(page, "Assemblies");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("pin").click();
  await button(page, "Move Component").click();
  const moving = page.getByRole("dialog", { name: "Move Component" });
  await moving.getByLabel("Motion").selectOption("pointToPoint");
  await bar.waitFor();
  await snapAt(page, pinMid, "Mid Point");
  await moving.getByText("From: Mid Point (85, 0, 30)").waitFor();
  await shot("move-from-snap");
  // Mid Point turned off on the bar: the To Point no longer snaps there.
  const target = await screenOf(page, plateMid);
  await bar.getByRole("button", { name: "Mid Point", exact: true }).click();
  await page.mouse.move(target.x + 1, target.y);
  await frames(page);
  await page.mouse.move(target.x, target.y);
  await frames(page);
  check((await page.getByRole("status", { name: "Snap: Mid Point" }).count()) === 0, "Mid Point turned off still snaps the To Point");
  await bar.getByRole("button", { name: "Mid Point", exact: true }).click();
  await snapAt(page, plateMid, "Mid Point");
  await moving.getByText("To: Mid Point (30, 0, 10)").waitFor();
  await button(page, "OK").click();
  await moving.waitFor({ state: "detached" });
  await expectStatus(page, "pin moved");
  const origin = async () => (await row("pin").getAttribute("data-origin")) ?? "";
  for (let attempt = 0; attempt < 50 && (await origin()) !== "25,0,-20"; attempt++) await page.waitForTimeout(200);
  check((await origin()) === "25,0,-20", `the pin should have moved by the two snapped points to 25,0,-20, it is at ${await origin()}`);
  check((await page.getByRole("status", { name: /^Snap:/ }).count()) === 0, "the snap glyph should go with the dialog");
  await settled(page);
  await shot("move-applied");

  // Measure Body on the pin, Associative: its volume an expression and its center of mass a point of the assembly.
  await tab(page, "Analysis");
  await button(page, "Measure Body").click();
  const body = page.getByRole("dialog", { name: "Measure Body" });
  await body.waitFor();
  await pick(page, /^component:pin:face:\d+$/);
  await body.getByText("Select Body (1)").waitFor();
  const bodyResults = body.getByLabel("Results", { exact: true });
  await bodyResults.getByText("Volume", { exact: true }).waitFor({ timeout: 8000 });
  await body.getByLabel("Associative").check();
  check((await body.getByLabel("Fix at Current Timestamp").count()) === 0, "a component body is measured as the assembly stands: no timestamp to fix");
  await bodyResults.getByRole("button", { name: "Create Expression Volume" }).click();
  await expectStatus(page, /^p\d+ = 3000/);
  await body.getByRole("button", { name: "Create Point at Center of Mass" }).click();
  await expectStatus(page, /^Point \(\d+\)$/);
  await settled(page);
  await shot("measure-component-associative");
  await page.keyboard.press("Escape");
  await body.waitFor({ state: "detached" });
}

/**
 * Hovers a point of the model where it is drawn, waits for the snap glyph of `type`, and clicks.
 *
 * @param {import("playwright").Page} page
 * @param {[number, number, number]} at
 * @param {string} type
 */
async function snapAt(page, at, type) {
  // A view change still animating would move the point after it is aimed at.
  await settled(page);
  const drawn = await screenOf(page, at);
  await page.mouse.move(drawn.x + 2, drawn.y + 2);
  await frames(page);
  await page.mouse.move(drawn.x, drawn.y);
  await page.getByRole("status", { name: `Snap: ${type}` }).waitFor({ timeout: 4000 });
  await clickAt(page, drawn.x, drawn.y);
}
