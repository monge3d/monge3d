// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { button, check, expectStatus, frames, hoverUntil, measure, orient, probeMeasureHover, settled } from "./helpers.js";

const PAIRS = 150;

/**
 * The rig of `stepassembly` with `PAIRS` more bolt pairs placed on a grid, written into the STEP text:
 * each pair adds a placement, its transformation and its usage of the bolt pair under the root.
 *
 * @param {string} rig
 * @param {number} [pairs]
 */
export function biggerRig(rig, pairs = PAIRS) {
  const lines = [];
  const placements = [];
  for (let k = 0; k < pairs; k++) {
    const at = 5000 + 9 * k;
    const [x, y] = [-200 + 30 * (k % 15), 100 + 30 * Math.floor(k / 15)];
    placements.push(`#${at}`);
    lines.push(
      `#${at} = AXIS2_PLACEMENT_3D('',#${at + 1},#${at + 2},#${at + 3});`,
      `#${at + 1} = CARTESIAN_POINT('',(${x}.,${y}.,0.));`,
      `#${at + 2} = DIRECTION('',(0.,0.,1.));`,
      `#${at + 3} = DIRECTION('',(1.,0.,0.));`,
      `#${at + 4} = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${at + 5},#${at + 7});`,
      `#${at + 5} = ( REPRESENTATION_RELATIONSHIP('','',#729,#10) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${at + 6}) SHAPE_REPRESENTATION_RELATIONSHIP() );`,
      `#${at + 6} = ITEM_DEFINED_TRANSFORMATION('','',#11,#${at});`,
      `#${at + 7} = PRODUCT_DEFINITION_SHAPE('Placement','Placement of an item',#${at + 8});`,
      `#${at + 8} = NEXT_ASSEMBLY_USAGE_OCCURRENCE('${100 + k}','=>[0:1:1:4]','',#5,#724,$);`,
    );
  }
  const root = "#10 = SHAPE_REPRESENTATION('',(#11,#15,#19,#23,#27)";
  check(rig.includes(root) && rig.includes("\nENDSEC;\nEND-ISO-10303-21;"), "the rig fixture changed: the generator no longer fits it");
  return rig.replace(root, `#10 = SHAPE_REPRESENTATION('',(#11,#15,#19,#23,#27,${placements.join(",")})`).replace("\nENDSEC;\nEND-ISO-10303-21;", `\n${lines.join("\n")}\nENDSEC;\nEND-ISO-10303-21;`);
}

/**
 * Logs the requests made since the last call, once the autosave that follows an action is through,
 * and gives the kilobytes exchanged by each method.
 *
 * @param {import("playwright").Page} page
 * @param {string} what
 * @returns {Promise<Map<string, { n: number, kB: number, ms: number }>>}
 */
async function traffic(page, what) {
  await page.waitForTimeout(1500);
  /** @type {{ operation: string, milliseconds: number, responseBytes: number, requestBytes: number }[]} */
  const exchanges = await page.evaluate(() => /** @type {any} */ (window).__monge3dView.exchanges());
  const sum = (/** @type {(e: typeof exchanges[number]) => number} */ of) => exchanges.reduce((total, each) => total + of(each), 0);
  const by = new Map();
  for (const each of exchanges) {
    const seen = by.get(each.operation) ?? { n: 0, kB: 0, ms: 0 };
    by.set(each.operation, { n: seen.n + 1, kB: seen.kB + (each.responseBytes + each.requestBytes) / 1000, ms: seen.ms + each.milliseconds });
  }
  const parts = [...by].sort((a, b) => b[1].kB - a[1].kB).slice(0, 6).map(([op, v]) => `${op} x${v.n} ${v.kB.toFixed(0)} kB ${v.ms.toFixed(0)} ms`);
  console.log(`  bench: ${what}: ${exchanges.length} requests, ${(sum((e) => e.responseBytes + e.requestBytes) / 1000).toFixed(0)} kB, ${sum((e) => e.milliseconds).toFixed(0)} ms (${parts.join("; ")})`);
  return by;
}

/**
 * A large assembly drawn without one object per occurrence. The rig opens, then the same rig with
 * 150 more bolt pairs (300 more bolts): the scene holds as many objects and makes as many draw calls
 * for both. Hovering a bolt makes no instanced object again; with the spacer the work part, hovering
 * a dimmed bolt does not either. The times of the last update of the drawing are logged.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function bigassembly(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  /** @returns {Promise<{ objects: number, drawCalls: number, componentDrawCalls: number, componentsMs: number, batchesMade: number }>} */
  const stats = async () => page.evaluate(() => /** @type {any} */ (window).__monge3dView.stats());
  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url), "utf8");
  const open = async (/** @type {string} */ name, /** @type {string} */ text) => {
    await page.getByRole("tab", { name: "File", exact: true }).click();
    await page.getByLabel("Part file").setInputFiles({ name, mimeType: "model/step", buffer: Buffer.from(text) });
    await page.getByLabel("Status", { exact: true }).getByText(new RegExp(`^${name.replace(".", "\\.")} opened as an assembly`)).waitFor({ timeout: 60000 });
    await orient(page, "Top");
    await settled(page);
  };

  await open("rig.step", rig);
  const small = await stats();
  await open("bigrig.step", biggerRig(rig));
  const tree = page.getByRole("tree", { name: "Components" });
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await tree.getByRole("treeitem").filter({ hasText: "spacer" }).waitFor();
  const background = async (/** @type {string} */ entry) => {
    await page.getByLabel("Assembly Navigator").getByTestId("navigator-columns").click({ button: "right" });
    await page.getByRole("menuitem", { name: new RegExp(`(^|\\s)${entry}$`) }).click();
  };
  const rowCount = () => tree.getByRole("treeitem").count();
  // The bolt pairs, all of one part under the root, are packed into one row that counts them.
  const packed = tree.getByRole("treeitem").filter({ hasText: /bolt pair x \d+/ });
  const packedText = (await packed.textContent()) ?? "";
  check((await rowCount()) === 3 && packedText.includes(`bolt pair x ${PAIRS + 2}`), `the bigger rig should open with the plate, the spacer and one packed row of ${PAIRS + 2} bolt pairs, it shows ${await rowCount()} rows, ${packedText}`);
  check((await packed.getAttribute("aria-expanded")) === null, "a packed row should not open");
  await packed.click();
  check((await packed.getAttribute("aria-selected")) === "true", "a click on the packed row should select it");
  await settled(page);
  await shot("big-assembly-packed");
  await page.keyboard.press("Escape");
  const menu = page.getByRole("menu", { name: "Context menu" });
  // The menu of a packed row: the entries that act on one component say to unpack, the others act on every member.
  await packed.click({ button: "right" });
  check(await menu.getByRole("menuitem", { name: /^Make Unique/ }).isDisabled(), "Make Unique should be disabled on a packed row");
  check(await menu.getByRole("menuitem", { name: /^Delete/ }).isDisabled(), "Delete should be disabled on a packed row");
  check(!(await menu.getByRole("menuitem", { name: "Unpack", exact: true }).isDisabled()), "Unpack should be offered on a packed row");
  await shot("big-assembly-packed-menu");
  await page.keyboard.press("Escape");
  await packed.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpack", exact: true }).click();
  check((await rowCount()) === PAIRS + 4, `Unpack should show the ${PAIRS + 4} top components, it shows ${await rowCount()} rows`);
  await background("Expand All");
  const pairsOfBolts = await tree.getByRole("treeitem").filter({ hasText: /bolt M6 x 2/ }).count();
  check(pairsOfBolts === PAIRS + 2, `each opened bolt pair should show its two bolts packed, ${pairsOfBolts} do`);
  await background("Unpack All");
  const bolts = await tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).count();
  check(bolts === 4 + 2 * PAIRS, `the bigger rig should hold ${4 + 2 * PAIRS} bolts, it holds ${bolts}`);
  const big = await stats();
  const loaded = await page.evaluate(() => /** @type {any} */ (window).__monge3dView.assemblyLoad());
  console.log(`  bench: rig ${JSON.stringify(small)}, bigger rig ${JSON.stringify(big)}, its load in ms ${JSON.stringify(loaded)}`);
  check(big.objects === small.objects, `the scene should hold as many objects for ${bolts} bolts as for 4: ${small.objects} then ${big.objects}`);
  // The frame's count also holds the coordinate system at the origin, in view or not as the rig is fitted.
  check(big.componentDrawCalls <= small.componentDrawCalls + 2, `the draw calls of the components should not grow with the bolts: ${small.componentDrawCalls} then ${big.componentDrawCalls}`);
  const probe = await page.evaluate(() => /** @type {any} */ (window).__monge3dView.probeFrames(20));
  console.log(`  bench: bigger rig, 20 frames ${JSON.stringify(probe)}`);
  check(probe.frames === 20 && probe.drawCalls > 0 && probe.triangles > 0, `the probe should draw the bigger rig: ${JSON.stringify(probe)}`);
  await probeMeasureHover(page, "bigger rig");
  await shot("big-assembly");
  await traffic(page, "open");

  // From above a bolt is a dot a few pixels wide whose rim edge wins the pick: an oblique view shows its faces.
  await orient(page, "Isometric");
  await settled(page);
  await hoverUntil(page, /^component:bolt pair:face:/, 6);
  await settled(page);
  const hovered = await stats();
  console.log(`  bench: hover ${JSON.stringify(hovered)}`);
  check(hovered.batchesMade === 0, `a hover should make no instanced object again, it made ${hovered.batchesMade}`);
  check(hovered.objects <= big.objects + 2, `a hover should add at most its face highlight: ${big.objects} then ${hovered.objects}`);
  await shot("big-assembly-hover");
  await traffic(page, "hover");

  // What an action costs in requests to the engine: a selection, then a Fix constraint on a bolt.
  await tree.getByRole("treeitem").filter({ hasText: "spacer" }).click();
  await settled(page);
  await traffic(page, "select");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "Assembly Constraints").click();
  const constraints = page.getByRole("dialog", { name: "Assembly Constraints" });
  await constraints.getByRole("radio", { name: "Fix" }).click();
  await hoverUntil(page, /^component:bolt pair:face:/, 6);
  await page.mouse.down();
  await page.mouse.up();
  await frames(page);
  await button(page, "OK").click();
  await constraints.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelectorAll('li[data-component-id] [data-position="fixed"]').length > 0, null, { timeout: 30000 });
  await settled(page);
  const fixed = await traffic(page, "fix constraint");
  // The session save writes again the assembly the constraint changed, not the parts it shows (237 kB before the save by revision, 118 after).
  const sessionKB = fixed.get("session.save")?.kB ?? 0;
  check(sessionKB < 180, `a Fix constraint should save again only the assembly in the session, it exchanged ${sessionKB.toFixed(0)} kB`);
  const held = await page.evaluate(() => /** @type {any} */ (window).__monge3dView.heldTexts());
  console.log(`  bench: imported texts held by the page ${held} characters`);
  check(held === 0, `the imported texts should be left to the browser storage once the autosave holds them, the page holds ${held} characters`);

  await page.mouse.move(5, 5);
  await tree.getByRole("treeitem").filter({ hasText: "spacer" }).dblclick();
  await expectStatus(page, /is the work part$/);
  await settled(page);
  const viewport = page.locator('[data-testid="viewport"]');
  const dimmed = Number(await viewport.getAttribute("data-dimmed-components"));
  check(dimmed > 2 * PAIRS, `every occurrence but the spacer should be dull, ${dimmed} are`);
  const working = await stats();
  await hoverUntil(page, /^component:bolt pair:face:/, 6);
  await settled(page);
  const dull = await stats();
  console.log(`  bench: work part ${JSON.stringify(working)}, hover of a dull bolt ${JSON.stringify(dull)}`);
  check(dull.batchesMade === 0, `hovering a dull occurrence should make no instanced object again, it made ${dull.batchesMade}`);
  check(dull.objects <= working.objects + 3, `hovering a dull occurrence should add its solid and its face highlight at most: ${working.objects} then ${dull.objects}`);
  await shot("big-assembly-dull-hover");

  // The tree as it was left, every pair open and unpacked but the bolts of one packed again, comes back after a reload of the page.
  await page.keyboard.press("Escape");
  await tree.getByRole("treeitem").filter({ hasText: "bolt M6" }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pack", exact: true }).click();
  await tree.getByRole("treeitem").filter({ hasText: /bolt M6 x 2/ }).waitFor();
  const before = await rowCount();
  check(before === PAIRS + 4 + 2 * (PAIRS + 2) - 1, `one pair packed again should leave ${PAIRS + 4 + 2 * (PAIRS + 2) - 1} rows, there are ${before}`);
  await page.reload();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await tree.getByRole("treeitem").filter({ hasText: /bolt M6 x 2/ }).waitFor({ timeout: 120000 });
  const after = await rowCount();
  check(after === before, `the reloaded navigator should show the ${before} rows it had, it shows ${after}`);
  await tree.getByRole("treeitem").filter({ hasText: /bolt M6 x 2/ }).scrollIntoViewIfNeeded();
  await settled(page);
  await shot("big-assembly-reloaded");

  // What the browser storage holds, by kind of text: the facets and the picture beside the imported texts and their stored forms.
  const sizes = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const opening = window.indexedDB.open("monge3d");
        opening.onsuccess = () => {
          const asked = opening.result.transaction("contents").objectStore("contents").getAll();
          asked.onsuccess = () => {
            opening.result.close();
            const kinds = { facets: 0, picture: 0, other: 0 };
            for (const text of /** @type {string[]} */ (asked.result)) kinds[text.startsWith("monge3d-facets ") ? "facets" : text.startsWith("monge3d-picture ") ? "picture" : "other"] += text.length;
            resolve(kinds);
          };
        };
      }),
  );
  console.log(`  bench: stored texts ${JSON.stringify(sizes)} characters`);
  check(/** @type {any} */ (sizes).facets > 0 && /** @type {any} */ (sizes).picture > 0, `the automatic save should hold the facets and the picture of the assembly: ${JSON.stringify(sizes)}`);

  // The engine forgets the assembly and the page is reloaded: the picture is drawn from the saved facets
  // before the engine has built any part, then replaced by the parts it built.
  check((await page.evaluate(() => window.fetch("/engine/restart", { method: "POST" }).then((response) => response.status))) === 204, "the bench could not stop the engine");
  await page.reload();
  const picture = () => page.evaluate(() => /** @type {any} */ (window).__monge3dView?.picture() ?? { facets: null, exact: null });
  await page.waitForFunction(() => /** @type {any} */ (window).__monge3dView?.picture().facets != null || /** @type {any} */ (window).__monge3dView?.picture().exact != null, null, { timeout: 120000 });
  const first = await picture();
  check(first.facets !== null, `the reload should draw the saved facets first: ${first.skipped || "not tried"}`);
  const early = await picture();
  if (early.exact === null) await shot("big-assembly-facets");
  await page.waitForFunction(() => /** @type {any} */ (window).__monge3dView?.picture().exact != null, null, { timeout: 120000 });
  const drawn = await picture();
  console.log(`  bench: reopened, picture from saved facets at ${drawn.facets.at.toFixed(0)} ms (${drawn.facets.occurrences} occurrences of ${drawn.facets.parts} parts), assembly built at ${drawn.exact.at.toFixed(0)} ms`);
  check(drawn.facets.at < drawn.exact.at, `the saved picture should be drawn before the built assembly replaces it: drawn at ${drawn.facets.at.toFixed(0)} ms, replaced at ${drawn.exact.at.toFixed(0)} ms`);
  check(drawn.exact.by === "drawn", `the saved picture should stay until the built parts are drawn, not go on a timeout: ${drawn.exact.by}`);
  check(drawn.facets.occurrences >= 2 * PAIRS && drawn.facets.parts >= 3, `the saved picture should show every bolt pair: ${JSON.stringify(drawn.facets)}`);
  // The tree state is kept per document of the engine: the restarted one gives the assembly anew.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await tree.getByRole("treeitem").filter({ hasText: "spacer" }).waitFor({ timeout: 120000 });
  await settled(page);
  await shot("big-assembly-reopened");

  // Reopened above the automatic size, the parts are lightweight: drawn and counted from their facets, picked
  // by face all the same, and built only when something needs their bodies, here Make Work Part and Show Exact.
  const navigatorHeader = page.getByLabel("Assembly Navigator").getByTestId("navigator-columns");
  await navigatorHeader.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Columns\s*▸/ }).hover();
  await page.getByRole("menu", { name: "Columns" }).getByRole("menuitem", { name: /(^|✓ ?)Representation$/ }).click();
  const loadStates = async () => {
    const states = await tree.locator('li[data-component-id] [data-column="representation"]').evaluateAll((cells) => cells.map((cell) => cell.getAttribute("data-representation") ?? ""));
    return { lightweight: states.filter((each) => each === "lightweight").length, exact: states.filter((each) => each === "exact").length, rows: states.length };
  };
  const reopenedStates = await loadStates();
  console.log(`  bench: load states after the reopening ${JSON.stringify(reopenedStates)}, interactive at ${drawn.exact.at.toFixed(0)} ms of the page clock`);
  check(reopenedStates.lightweight >= 2, `the reopened rig should show its parts lightweight: ${JSON.stringify(reopenedStates)}`);
  await hoverUntil(page, /^component:bolt pair:face:/, 6);
  await settled(page);
  await shot("big-assembly-lightweight-hover");
  await page.mouse.move(5, 5);
  const plateRow = tree.getByRole("treeitem").filter({ hasText: "base plate" }).first();
  check((await plateRow.locator('[data-column="representation"]').getAttribute("data-representation")) === "lightweight", "the base plate should open lightweight");
  // Load State is a column of its own: the lightweight plate is minimally loaded, and the column moves left of Representation.
  await navigatorHeader.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Columns\s*▸/ }).hover();
  await page.getByRole("menu", { name: "Columns" }).getByRole("menuitem", { name: /(^|✓ ?)Load State$/ }).click();
  check((await plateRow.locator('[data-column="loadState"]').getAttribute("data-load-state")) === "minimal", "the lightweight plate should read Minimally Loaded");
  await navigatorHeader.getByRole("button", { name: "Load State" }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Move Column\s*▸/ }).hover();
  await page.getByRole("menu", { name: "Move Column" }).getByRole("menuitem", { name: "Left" }).click();
  const headerOrder = await navigatorHeader.locator("[data-header-column]").evaluateAll((cells) => cells.map((cell) => cell.getAttribute("data-header-column")));
  check(headerOrder.indexOf("loadState") === headerOrder.indexOf("representation") - 1, `Load State should sit before Representation: ${headerOrder.join(",")}`);
  await settled(page);
  await shot("big-assembly-load-state-column");
  await plateRow.locator('[data-column="loadState"]').click();
  await menu.getByRole("menuitem", { name: /Open|Close/ }).first().waitFor();
  await page.keyboard.press("Escape");
  await plateRow.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Make Work Part", exact: true }).click();
  await expectStatus(page, /is the work part$/);
  await plateRow.locator('[data-column="representation"][data-representation="exact"]').waitFor();
  // Show Exact and Show Lightweight act on the part of a component, so on every pair that shows it.
  const pairRow = tree.getByRole("treeitem").filter({ hasText: /bolt pair/ }).first();
  await pairRow.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Show Exact", exact: true }).click();
  await expectStatus(page, /shown exact$/);
  await pairRow.locator('[data-column="representation"][data-representation="exact"]').first().waitFor();
  const exactStates = await loadStates();
  check(exactStates.exact >= 2, `Make Work Part and Show Exact should build the plate and the bolts: ${JSON.stringify(exactStates)}`);
  await settled(page);
  await shot("big-assembly-show-exact");
  await pairRow.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Show Lightweight", exact: true }).click();
  await expectStatus(page, /shown lightweight$/);
  await pairRow.locator('[data-column="representation"][data-representation="lightweight"]').first().waitFor();
  // The Assemblies tab gives both commands for the components selected.
  await pairRow.click();
  await page.getByRole("tab", { name: "Assemblies", exact: true }).click();
  await button(page, "More").first().click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Show Exact" }).click();
  await expectStatus(page, /\d+ components? shown exact$/);
  await pairRow.locator('[data-column="representation"][data-representation="exact"]').first().waitFor();
  await button(page, "More").first().click();
  check(await page.getByRole("menu").getByRole("menuitem", { name: "Show Exact" }).isDisabled(), "Show Exact should be unavailable for an exact component");
  await settled(page);
  await shot("big-assembly-ribbon-load-state");
  await page.getByRole("menu").getByRole("menuitem", { name: "Show Lightweight" }).click();
  await expectStatus(page, /\d+ components? shown lightweight$/);
  await pairRow.locator('[data-column="representation"][data-representation="lightweight"]').first().waitFor();
  await plateRow.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Show Lightweight", exact: true }).click();
  const refusal = page.getByRole("alertdialog", { name: "Alert" });
  await refusal.getByText(/is the work part, which is always shown exact/).waitFor();
  await shot("big-assembly-lightweight-refused");
  await refusal.getByRole("button").first().click();
  await settled(page);
  // Measuring a face of a lightweight component builds the part that holds it, and only that part.
  const measured = await measure(page, [/^component:bolt pair:face:/], /mm²/, 6);
  check(/Area/.test(measured), `a face of a lightweight bolt pair should measure an area: ${measured}`);
  await pairRow.locator('[data-column="representation"]:not([data-representation="lightweight"])').first().waitFor();
  const measuredStates = await loadStates();
  console.log(`  bench: load states after measuring a lightweight face ${JSON.stringify(measuredStates)}`);
  check(measuredStates.lightweight > 0, `measuring one face should leave other parts lightweight: ${JSON.stringify(measuredStates)}`);
  await settled(page);
  await shot("big-assembly-measured-lightweight");

  // Pack All gathers the pairs again; Hide, the check box and Show Only on the packed row act on every pair.
  await background("Pack All");
  check((await rowCount()) === 3, `Pack All should leave the plate, the spacer and one packed row, there are ${await rowCount()} rows`);
  const spacer = tree.getByRole("treeitem").filter({ hasText: "spacer" }).getByRole("checkbox");
  const members = packed.getByRole("checkbox");
  await packed.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Hide/ }).click();
  await expectStatus(page, new RegExp(`^${PAIRS + 2} bolt pair hidden`));
  check(!(await members.isChecked()), "the check box of a packed row should be clear when its members are hidden");
  await members.click();
  await expectStatus(page, new RegExp(`^${PAIRS + 2} components shown`));
  check(await members.isChecked(), "the check box of a packed row should show every member again");
  await packed.click({ button: "right" });
  await menu.getByRole("menuitem", { name: /^Show Only/ }).click();
  await expectStatus(page, /^Only bolt pair shown/);
  const plate = tree.getByRole("treeitem").filter({ hasText: "base plate" }).getByRole("checkbox");
  check(!(await spacer.isChecked()) && !(await plate.isChecked()) && (await members.isChecked()), "Show Only on a packed row should show its members and hide the plate and the spacer");
  for (const box of [spacer, plate]) {
    await box.click();
    await expectStatus(page, /shown$/);
  }
  await settled(page);
  await shot("big-assembly-show-only");

  // File > Open of the assembly while it is displayed: after the question it is replaced in its own
  // tab, drawn as it was until it is built again, with no saved picture over it.
  const file = await page.evaluate(() => /** @type {any} */ (window).__monge3dView.savedFile());
  const since = Math.max(drawn.facets.at, drawn.exact.at);
  const tabs = page.getByRole("tablist", { name: "Open parts" }).getByRole("tab");
  const tabsBefore = await tabs.count();
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "bigrig.mprt", mimeType: "application/json", buffer: Buffer.from(file) });
  const question = page.getByRole("alertdialog", { name: "Open" });
  await question.getByText("bigrig is open already. Replace it with the file?").waitFor();
  await shot("big-assembly-replace-question");
  await question.getByRole("button", { name: "Replace" }).click();
  await page.getByLabel("Status", { exact: true }).getByText("bigrig replaced by the file opened").waitFor({ timeout: 120000 });
  const replaced = await picture();
  check((replaced.facets?.at ?? 0) <= since, `no saved picture should be drawn over a replaced assembly: ${JSON.stringify(replaced)}`);
  check((await tabs.count()) === tabsBefore, "the assembly opened again should replace the open one, in its tab");
  check((await page.locator('section[aria-label="Saved picture"]').count()) === 0, "no saved picture should be left over the window");
  await settled(page);
  await shot("big-assembly-opened");
}
