// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, expectStatus, field, file, hoverUntil, more, orient, settled, tab, unpackAll } from "./helpers.js";

/**
 * Assembly Cut and Promote Body: two plates stacked, crossed by a pin. The assembly cut takes both
 * plates as targets from the Assembly Navigator and the pin as the tool from the graphics window; the
 * plates are promoted and cut in the assembly, their parts left whole. Undo and Redo, an edit from
 * the Assembly Features folder, the pin promoted alone, an exploded view moving the promoted bodies
 * with their components and highlighting one picked there, Assembly Cut leaving it, then the cut
 * deleted.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblycut(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const rows = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  const features = page.getByRole("tree", { name: "Assembly Features" });
  const volume = parts.getByTestId("volume");
  const expectVolume = async (/** @type {string} */ value) => {
    for (let tries = 0; tries < 60 && !(await volume.innerText().catch(() => "")).includes(value); tries++) await page.waitForTimeout(250);
    check((await volume.innerText()).includes(value), `the assembly should hold ${value} mm3, it holds ${await volume.innerText().catch(() => "nothing")}`);
  };
  const navigator = async () => {
    await page.getByRole("tab", { name: "Assembly Navigator" }).click();
    await settled(page);
  };
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string} */ name, /** @type {string[]} */ sizes) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await page.waitForTimeout(350);
    await button(page, "OK").click();
    await parts.getByText("Block (1)", { exact: true }).waitFor();
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  await block("cpin", ["6", "6", "30"]);
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await block("cplate", ["40", "20", "10"]);

  await file(page, "New Assembly");
  await unpackAll(page);
  await tab(page, "Assemblies");
  const add = page.getByRole("dialog", { name: "Add Component" });
  for (const name of ["cplate", "cplate", "cpin"]) {
    await button(page, "Add Component").click();
    await add.getByRole("option", { name, exact: true }).last().click();
    await button(page, "OK").click();
    await rows(name).last().waitFor();
    await settled(page);
  }
  const move = page.getByRole("dialog", { name: "Move Component" });
  const moveBy = async (/** @type {import("playwright").Locator} */ row, /** @type {string} */ vector, /** @type {string} */ distance) => {
    await row.click();
    await button(page, "Move Component").click();
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption(vector);
    await move.getByLabel("Distance").fill(distance);
    await button(page, "OK").click();
    await expectStatus(page, /moved/);
    await settled(page);
  };
  // The upper plate on the lower one; the pin x 17 to 23, y 7 to 13, z -5 to 25, through both.
  await moveBy(rows("cplate").nth(1), "+Z", "10");
  await moveBy(rows("cpin"), "+X", "17");
  await moveBy(rows("cpin"), "+Y", "7");
  await moveBy(rows("cpin"), "-Z", "5");
  await orient(page, "Isometric");
  await page.keyboard.press("Control+f");
  await settled(page);

  // Assembly Cut: the plates from the Assembly Navigator, the pin from the graphics window.
  await tab(page, "Assemblies");
  await page.getByRole("banner", { name: "Ribbon" }).getByRole("button", { name: "More" }).last().click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Assembly Cut", exact: true }).click();
  const cut = page.getByRole("dialog", { name: "Assembly Cut" });
  await cut.waitFor();
  await navigator();
  await rows("cplate").first().click();
  await cut.getByText("Select Body (1)").waitFor();
  await rows("cplate").nth(1).click();
  await cut.getByText("Select Body (2)").waitFor();
  await cut.getByText("Select Body (0)").click();
  await orient(page, "Top");
  await settled(page);
  const pin = await hoverUntil(page, /^component:cpin:face:\d+$/, 8);
  await clickAt(page, pin.x, pin.y);
  await cut.getByText("Select Body (1)").last().waitFor();
  await orient(page, "Isometric");
  await settled(page);
  await shot("assembly-cut-dialog");
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await cut.waitFor({ state: "detached" });
  await features.getByText("Assembly Cut (4)", { exact: true }).waitFor();
  check((await features.getByText("Promoted Body (1)", { exact: true }).count()) === 1, "the lower plate is promoted");
  check((await features.getByText("Promoted Body (2)", { exact: true }).count()) === 1, "the upper plate is promoted");
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  // 2 x (8000 - 6 x 6 x 10)
  await expectVolume("15280");
  await shot("assembly-cut");

  // One step of undo.
  await navigator();
  await page.keyboard.press("Control+z");
  await expectStatus(page, "Undo");
  await settled(page);
  await rows("cpin").waitFor();
  check((await features.count()) === 0, "Undo takes the promoted bodies and the cut away");
  await page.keyboard.press("Control+y");
  await expectStatus(page, "Redo");
  await features.getByText("Assembly Cut (4)", { exact: true }).waitFor();
  await settled(page);

  // The pin hidden: the holes are in the plates of the assembly.
  await navigator();
  await tree.getByRole("checkbox", { name: "Show cpin", exact: true }).first().click();
  await orient(page, "Top");
  await settled(page);
  await shot("assembly-cut-holes");
  await orient(page, "Isometric");
  await settled(page);
  await shot("assembly-cut-holes-iso");
  await tree.getByRole("checkbox", { name: "Show cpin", exact: true }).first().click();
  await expectStatus(page, "cpin shown");
  await settled(page);

  // Edited from the Assembly Features folder: the dialog shows the promoted plates and the linked pin.
  await features.getByText("Assembly Cut (4)", { exact: true }).dblclick();
  await cut.waitFor();
  await cut.getByText("Select Body (2)").waitFor();
  await shot("assembly-cut-edit");
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await cut.waitFor({ state: "detached" });
  await expectStatus(page, /updated/);
  await settled(page);

  // Promote Body: the pin, picked in the Assembly Navigator.
  await tab(page, "Assemblies");
  await page.getByRole("banner", { name: "Ribbon" }).getByRole("button", { name: "More" }).last().click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Promote Body", exact: true }).click();
  const promote = page.getByRole("dialog", { name: "Promote Body" });
  await promote.waitFor();
  await rows("cpin").click();
  await promote.getByText("Select Body (1)").waitFor();
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await promote.waitFor({ state: "detached" });
  await features.getByText("Promoted Body (5)", { exact: true }).waitFor();
  await expectStatus(page, "Promoted Body created");
  // Promoted again, it is refused in the dialog.
  await page.getByRole("banner", { name: "Ribbon" }).getByRole("button", { name: "More" }).last().click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Promote Body", exact: true }).click();
  await promote.waitFor();
  await rows("cpin").click();
  await promote.getByText("Select Body (1)").waitFor();
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await promote.getByText(/is promoted already/).waitFor();
  await shot("promote-refused");
  await button(page, "Cancel").click();
  await promote.waitFor({ state: "detached" });
  await settled(page);

  // An exploded view: every body shown is promoted, and each is drawn where its component is drawn.
  const bounds = async () => (await page.getByTestId("viewport").getAttribute("data-component-bounds")) ?? "";
  const exploded = async (/** @type {string} */ item) => {
    await button(page, "Exploded Views").click();
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: item }).click();
  };
  await page.keyboard.press("Escape");
  const assembled = await bounds();
  await exploded("New Explosion");
  await button(page, "OK").click();
  await expectStatus(page, "Explosion 1 created: the view shows it");
  await page.keyboard.press("Escape");
  await exploded("Auto-explode Components");
  const auto = page.getByRole("dialog", { name: "Auto-explode Components" });
  await auto.getByLabel("Distance").fill("40");
  await auto.getByLabel("Direction").selectOption("+Z");
  await button(page, "OK").click();
  await expectStatus(page, "Every component exploded");
  await settled(page);
  const top = async () => Number((await bounds()).split(",")[5] ?? "0");
  for (let tries = 0; tries < 40 && (await top()) < 45; tries++) await page.waitForTimeout(250);
  check((await top()) >= 45, `the promoted bodies should be drawn exploded along Z, they are drawn within ${await bounds()}`);
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("assembly-cut-exploded");

  // A promoted body selected while exploded is highlighted where it is drawn.
  const box = async (/** @type {string} */ attribute) => ((await page.getByTestId("viewport").getAttribute(attribute)) ?? "").split(",").filter(Boolean).map(Number);
  const target = await hoverUntil(page, /./, 16);
  await clickAt(page, target.x, target.y);
  await settled(page);
  const lit = await box("data-highlight-bounds");
  const drawn = await box("data-component-bounds");
  check(lit.length === 6 && [0, 1, 2].every((k) => (lit[k] ?? 0) >= (drawn[k] ?? 0) - 0.01 && (lit[k + 3] ?? 0) <= (drawn[k + 3] ?? 0) + 0.01) && (lit[5] ?? 0) > 25.01, `the promoted body picked should be highlighted where it is drawn exploded, above the assembly, it is highlighted within ${lit}`);
  await shot("assembly-cut-exploded-selected");
  await page.keyboard.press("Escape");

  // Edit Explosion by a distance: the promoted pin glides with its component, out and then back to where the pin is.
  const edit = page.getByRole("dialog", { name: "Edit Explosion" });
  const pinRow = rows("cpin");
  const drawnZ = async () => Number(((await pinRow.getAttribute("data-drawn-origin")) ?? "").split(",")[2]);
  // The glide is time-based, so on a loaded machine it can span one frame. The page clock is held and
  // advanced by hand, which makes the sampled positions independent of how fast frames are drawn.
  const holdClock = () =>
    page.evaluate(() => {
      const w = /** @type {any} */ (window);
      const real = performance.now.bind(performance);
      w.__offset = 0;
      w.__held = null;
      performance.now = () => w.__held ?? real() + w.__offset;
      w.__release = () => { const at = w.__held; w.__held = null; w.__offset = at - real(); };
      w.__held = performance.now();
    });
  const stepClock = (/** @type {number} */ ms) =>
    page.evaluate(
      (by) =>
        new Promise((resolve) => {
          const w = /** @type {any} */ (window);
          w.__held += by;
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(JSON.parse(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-positions") ?? "{}"))));
        }),
      ms,
    );
  const glideBy = async (/** @type {string} */ vector, /** @type {number} */ distance) => {
    const before = await drawnZ();
    await pinRow.click({ button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Explosion…" }).click();
    await edit.waitFor();
    await edit.getByLabel("Motion").selectOption("distance");
    await edit.getByLabel("Specify Vector").selectOption(vector);
    await edit.getByLabel("Distance").fill(String(distance));
    await holdClock();
    const frames = /** @type {Record<string, number[]>[]} */ ([]);
    await button(page, "OK").click();
    await expectStatus(page, "cpin moved in the explosion");
    frames.push(/** @type {any} */ (await stepClock(0)));
    for (let elapsed = 0; elapsed < 500; elapsed += 40) frames.push(/** @type {any} */ (await stepClock(40)));
    await page.evaluate(() => /** @type {any} */ (window).__release());
    await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-component-motion") === null, undefined, { timeout: 15000 });
    await settled(page);
    const [first, last] = [frames[0] ?? {}, frames.at(-1) ?? {}];
    const dz = vector === "+Z" ? distance : -distance;
    check(Math.abs((await drawnZ()) - before - dz) < 1e-3, `the pin should be drawn ${dz} higher, it went from ${before} to ${await drawnZ()}`);
    const component = Object.keys(last).find((key) => !key.includes(":b") && Math.abs((last[key]?.[2] ?? 0) - (first[key]?.[2] ?? 0) - dz) < 1e-3);
    const promoted = Object.keys(first).filter((key) => key.includes(":b"));
    check(component !== undefined, `the pin should be among the instances drawn, they moved from ${JSON.stringify(first)} to ${JSON.stringify(last)}`);
    // The promoted pin is the instance that moves by as much as the pin at every frame of the glide.
    const rise = (/** @type {Record<string, number[]>} */ frame, /** @type {string | undefined} */ key) => (key && frame[key] && first[key] ? (frame[key]?.[2] ?? 0) - (first[key]?.[2] ?? 0) : null);
    const carried = promoted.find((key) => frames.every((frame) => { const [own, its] = [rise(frame, key), rise(frame, component)]; return own === null || its === null || Math.abs(own - its) < 0.01; }));
    const partway = frames.filter((frame) => { const own = rise(frame, carried); return own !== null && rise(frame, component) !== null && Math.abs(own) > 1 && Math.abs(own) < Math.abs(dz) - 1; });
    check(carried !== undefined && partway.length > 0, `the promoted pin should be drawn partway with its component during the glide, it was drawn at ${JSON.stringify(frames.map((frame) => carried && frame[carried]?.[2]))}`);
    return { frames, carried };
  };
  const out = await glideBy("+Z", 30);
  check(Object.keys(out.frames[0] ?? {}).filter((key) => key.includes(":b")).length >= 2, `each promoted body should be an instance of its own, they are ${Object.keys(out.frames[0] ?? {})}`);
  // Back to where the pin is: the promoted pin glides home rather than jump there.
  const home = await glideBy("-Z", (await drawnZ()) + 5);
  const left = JSON.parse((await page.getByTestId("viewport").getAttribute("data-component-positions")) ?? "{}");
  check(home.carried !== undefined && !(home.carried in left), `the promoted pin should be drawn with the assembly again once it is home, instances drawn are ${Object.keys(left)}`);
  await shot("assembly-cut-pin-home");

  // Assembly Cut works where the components are: it leaves the exploded view.
  await page.getByRole("banner", { name: "Ribbon" }).getByRole("button", { name: "More" }).last().click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Assembly Cut", exact: true }).click();
  await cut.waitFor();
  await expectStatus(page, "Assembly Cut works where the components are: the view shows (No Explosion)");
  await settled(page);
  check((await bounds()) === assembled, `the promoted bodies should be drawn with the assembly again, components are drawn within ${await bounds()}`);
  await button(page, "Cancel").click();
  await cut.waitFor({ state: "detached" });
  await page.keyboard.press("Control+f");
  await settled(page);
  await shot("assembly-cut-unexploded");

  // The cut deleted from its menu: the plates are whole again in the assembly.
  await features.getByText("Assembly Cut (4)", { exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await features.getByText("Assembly Cut (4)", { exact: true }).waitFor({ state: "detached" });
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  // Two plates and the pin, promoted.
  await expectVolume("17080");
  await shot("assembly-cut-deleted");
}
