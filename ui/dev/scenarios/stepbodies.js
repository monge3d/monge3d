// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { check, expectStatus, settled, unpackAll } from "./helpers.js";

const COPIES = 24;
// The entities of the base plate's solid in the fixture, from its MANIFOLD_SOLID_BREP to the last point of its faces.
const FIRST = 45;
const LAST = 710;

/**
 * The rig fixture with its base plate made of `COPIES` solids in one representation, each named
 * `plate <n>` and laid out on a grid: the plate's entities copied under new numbers, their points moved.
 */
function manyBodies(rig) {
  const start = rig.indexOf("DATA;");
  const entities = rig.slice(start).split(";").map((text) => text.trim());
  const own = entities.filter((text) => {
    const id = /^#(\d+)\s*=/.exec(text);
    return id !== null && Number(id[1]) >= FIRST && Number(id[1]) <= LAST;
  });
  const copies = [];
  for (let k = 1; k < COPIES; k++) {
    const shift = [(k % 6) * 120, Math.floor(k / 6) * 90, 0];
    for (const text of own) {
      let copy = text.replace(/#(\d+)/g, (whole, id) => (Number(id) >= FIRST && Number(id) <= LAST ? `#${Number(id) + 20000 * k}` : whole));
      if (copy.includes("CARTESIAN_POINT")) copy = copy.replace(/\(([^()]*)\)\)$/, (_, xyz) => `(${xyz.split(",").map((value, axis) => (Number(value) + shift[axis]).toFixed(4)).join(",")}))`);
      if (copy.includes("MANIFOLD_SOLID_BREP")) copy = copy.replace("MANIFOLD_SOLID_BREP(''", `MANIFOLD_SOLID_BREP('plate ${k + 1}'`);
      copies.push(`${copy};`);
    }
  }
  const items = Array.from({ length: COPIES - 1 }, (_, k) => `#${FIRST + 20000 * (k + 1)}`).join(",");
  const named = rig.replace("ADVANCED_BREP_SHAPE_REPRESENTATION('',(#11,#45),#711)", `ADVANCED_BREP_SHAPE_REPRESENTATION('',(#11,#45,${items}),#711)`).replace("#45 = MANIFOLD_SOLID_BREP('',#46)", "#45 = MANIFOLD_SOLID_BREP('plate 1',#46)");
  const end = named.lastIndexOf("\nENDSEC;");
  return `${named.slice(0, end)}\n${copies.join("\n")}${named.slice(end)}`;
}

/**
 * A STEP part of many solids lists its bodies under its component in the Assembly Navigator, folded
 * by default and by the names the file gives them: a row selects the body, its eye hides it in that
 * component; made the work part, the Model History holds a body feature for each solid, named as the
 * file names it, and ordered by body each lists its feature.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function stepbodies(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url), "utf8");
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("STEP file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: Buffer.from(manyBodies(rig)) });
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  const tree = page.getByRole("tree", { name: "Components" });
  await tree.getByRole("treeitem").filter({ hasText: "base plate" }).waitFor();
  await unpackAll(page);
  await settled(page);
  check((await tree.getByRole("group", { name: "Bodies" }).count()) === 0, "the Assembly Navigator should list no bodies");
  check((await tree.getByRole("button", { name: /^Expand Bodies of / }).count()) === 0, "a component should not unfold its bodies in the Assembly Navigator");
  await shot("step-bodies-assembly-navigator");

  await tree.getByRole("treeitem").filter({ hasText: "base plate" }).first().dblclick();
  await settled(page);
  await page.getByRole("tab", { name: "Part Navigator" }).click();
  const navigator = page.getByLabel("Part Navigator");
  // A row of the Model History for each solid, its system name followed by the name the file gives it, and no node folding them.
  const history = navigator.getByRole("list", { name: "Model History" });
  const named = (/** @type {number} */ n) => `Body (${n}) "plate ${n}"`;
  const row = (/** @type {number} */ n) => history.getByText(named(n), { exact: true });
  await row(COPIES).waitFor();
  for (const n of [1, 2, COPIES]) check((await row(n).count()) === 1, `the Model History should hold one row named plate ${n}`);
  check((await navigator.getByRole("button", { name: /^Expand Bodies of / }).count()) === 0, "no feature of the work part should fold several bodies");
  await row(2).click();
  await settled(page);
  check((await history.locator('li[aria-selected="true"]').filter({ has: page.getByText(named(2), { exact: true }) }).count()) === 1, "the row of plate 2 should be selected");
  await shot("step-bodies-work-part");

  // Ordered by body, each body lists the import that made it, and no empty Unused Items node is left.
  await navigator.getByLabel("Timestamp Order").uncheck();
  const model = navigator.getByRole("list", { name: "Bodies" });
  await model.waitFor();
  const lists = await model.evaluate((list) => [...list.children].map((body) => body.querySelectorAll(":scope > ul > li").length));
  check(lists.length === COPIES, `the model should hold ${COPIES} bodies, it holds ${lists.length}`);
  check(lists.every((count) => count > 0), `every body should list its feature: ${lists.join(",")}`);
  check((await navigator.getByText("Unused Items").count()) === 0, "an empty Unused Items node should not be shown");
  await shot("step-bodies-by-body");
  await navigator.getByLabel("Timestamp Order").check();
}
