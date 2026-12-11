// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { button, check, clickAt, cue, field, frames, more, okAndWait, orient, probe, screenOf, settled, tab, typePoint } from "./helpers.js";

/**
 * A static study of a bracket, a plate of 120 x 40 x 10 with two bolt holes and a load hole, worked as a
 * user edits it: values typed with their unit, a Bearing load in the load hole, a load suppressed and
 * edited, its edit undone without losing the mesh, results kept out of date, the yield marked on the
 * legend, a study cloned and edited, a study refused naming every missing piece, and its report.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function simulationStudyEdits(page, shot) {
  const navigator = page.getByLabel("Simulation Navigator", { exact: true });
  const details = navigator.getByLabel("Simulation Details");
  const legend = page.getByRole("figure", { name: "Results legend" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  const group = (/** @type {string} */ name) => navigator.getByRole("button", { name, exact: true });
  const line = (/** @type {string} */ name) => navigator.getByRole("treeitem", { name, exact: true });
  const pickNear = async (/** @type {[number, number, number]} */ at, /** @type {RegExp} */ what) => {
    const centre = await screenOf(page, at);
    for (let ring = 0; ring <= 12; ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          const spot = { x: centre.x + i * 4, y: centre.y + j * 4 };
          await page.mouse.move(spot.x, spot.y);
          await frames(page);
          if (what.test((await probe(page)) ?? "")) return clickAt(page, spot.x, spot.y);
        }
      }
    }
    throw new Error(`nothing matching ${what} near ${at}`);
  };

  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "120");
  await field(page, "Width (YC)", "40");
  await field(page, "Height (ZC)", "10");
  await okAndWait(page, "Block (1)");
  let feature = 2;
  for (const [x, y, d] of [["15", "12", "10"], ["15", "28", "10"], ["105", "20", "12"]]) {
    await more(page, "Cylinder");
    const dialog = page.getByRole("dialog", { name: "Cylinder" });
    await field(page, "Diameter", d);
    await field(page, "Height", "10");
    await typePoint(page, "Specify Point", [x, y, "0"], dialog);
    await dialog.getByLabel("Boolean", { exact: true }).selectOption("subtract");
    await okAndWait(page, `Cylinder (${feature++})`);
  }
  await button(page, "Fit").click();
  await settled(page);
  await tab(page, "Application");
  await button(page, "Simulation").click();
  await navigator.getByText(/No study/).waitFor();
  await navigator.getByRole("button", { name: "New Study" }).click();
  const newStudy = page.getByRole("dialog", { name: "New Study" });
  await newStudy.getByRole("button", { name: "OK" }).click();
  await newStudy.waitFor({ state: "detached" });
  await settled(page);

  // Find a Command knows the Bearing load and the report.
  const search = page.getByPlaceholder(/Find a Command/);
  await search.click();
  await search.fill("bearing");
  await page.waitForTimeout(400);
  check((await page.getByRole("listbox").allInnerTexts()).join(" ").includes("Bearing"), "Find a Command lists Bearing");
  await search.fill("report");
  await page.waitForTimeout(400);
  check((await page.getByRole("listbox").allInnerTexts()).join(" ").includes("Create Report"), "Find a Command lists Create Report");
  await page.keyboard.press("Escape");

  // A study refused names every missing piece in the status line, under an open Solution.
  await button(page, "Solve").click();
  await group("Solution (failed)").waitFor();
  const statusLine = page.getByRole("status", { name: "Status" });
  await statusLine.filter({ hasText: "cannot be solved" }).waitFor({ timeout: 10000 }).catch(() => {});
  const refused = await statusLine.innerText();
  check(refused.includes("no constraint") && refused.includes("no load"), `the refusal names the constraint and the load missing, it reads "${refused}"`);
  check((await line("Solution (failed)").locator('[role="treeitem"]').count()) >= 2, "the Solution line lists each missing piece");

  // The automatic size says what a thin body takes; the cue does not ask for faces to be picked.
  await group("Mesh (missing)").click();
  const mesh = page.getByRole("dialog", { name: "3D Tetrahedral Mesh" });
  await mesh.waitFor();
  await page.waitForTimeout(300);
  const meshText = await mesh.innerText();
  check(/Default \([\d.]+ mm, [\d.]+ mm on thin bodies\)/.test(meshText), `the automatic size gives the study's and the thin plate's, the dialog reads ${meshText.replace(/\n/g, " / ")}`);
  const meshCue = await cue(page);
  check(meshCue.startsWith("Click OK or MB2"), `the mesh dialog's cue should ask for OK, not for faces, it reads "${meshCue}"`);
  await mesh.getByRole("button", { name: "OK" }).click();
  await group("Mesh (done)").waitFor({ timeout: 300000 });

  // The bolt holes pinned; the constraint made is selected in the navigator.
  await button(page, "Pinned").click();
  const pinned = page.getByRole("dialog", { name: "Pinned Constraint" });
  await pinned.waitFor();
  await pickNear([15, 12, 10], /^face:cylinder:2:wall/);
  await pickNear([15, 28, 10], /^face:cylinder:3:wall/);
  await pinned.getByRole("button", { name: "OK" }).click();
  await pinned.waitFor({ state: "detached" });
  await settled(page);
  check((await line("Pinned(1)").getAttribute("aria-selected")) === "true", "the constraint just made is selected in the navigator");
  check((await details.innerText()).includes("Pinned"), "Details shows the constraint just made");

  // A force typed with its unit: "1 kN" reads 1000 N.
  await button(page, "Force").click();
  const force = page.getByRole("dialog", { name: "Force" });
  await force.waitFor();
  await pickNear([105, 20, 10], /^face:cylinder:4:wall/);
  await force.getByLabel(/^Force \(/).fill("1 kN");
  await page.waitForTimeout(200);
  check((await force.getByLabel(/^Force \(/).getAttribute("aria-invalid")) === null, "1 kN is taken in a force field");
  check((await force.innerText()).includes("= 1000"), "1 kN shows what it comes to, 1000 N");
  await shot("force-typed-kN");
  await force.getByRole("button", { name: "OK" }).click();
  await force.waitFor({ state: "detached" });
  await settled(page);
  await line("Force(1)").click();
  check((await details.innerText()).includes("1000 N"), "the force kept is 1000 N");

  // A Bearing load in the load hole, pushing along +XC.
  await button(page, "Bearing").click();
  const bearing = page.getByRole("dialog", { name: "Bearing" });
  await bearing.waitFor();
  await pickNear([105, 20, 10], /^face:cylinder:4:wall/);
  await bearing.getByLabel(/^Force \(/).fill("2 kN");
  await bearing.getByLabel("Specify Vector Type").selectOption("xc");
  await bearing.getByRole("button", { name: "OK" }).click();
  await bearing.waitFor({ state: "detached" });
  await settled(page);
  check((await details.innerText()).includes("2000 N"), "the bearing load kept is 2000 N");

  // The force suppressed: kept, greyed, out of the solve.
  await line("Force(1)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Suppress", exact: true }).click();
  await settled(page);
  await line("Force(1)").click();
  check((await details.innerText()).includes("Suppressed"), "a suppressed load says so in Details");
  await line("Force(1)").click({ button: "right" });
  check((await menu.getByRole("menuitem", { name: "Unsuppress", exact: true }).count()) === 1, "a suppressed load offers Unsuppress");
  await page.keyboard.press("Escape");
  await orient(page, "Trimetric");
  await settled(page);
  await shot("symbols");

  // Simply Supported is offered among the constraints.
  await button(page, "Simply Supported").click();
  const support = page.getByRole("dialog", { name: "Simply Supported Constraint" });
  await support.waitFor();
  await support.getByRole("button", { name: "Cancel" }).click();
  await support.waitFor({ state: "detached" });

  await tab(page, "Home");
  await button(page, "Solve").click();
  await legend.waitFor({ timeout: 300000 });
  await group("Results (done)").waitFor({ timeout: 300000 });
  await settled(page);
  const solved = await legend.innerText();
  check(solved.includes("Yield"), `the von Mises legend marks the yield of the default steel, it reads ${solved.replace(/\n/g, " / ")}`);
  await shot("von-mises-yield");

  // An edit keeps the results, out of date; they are still shown on demand.
  await line("Bearing(1)").dblclick();
  await bearing.waitFor();
  check((await bearing.getByLabel(/^Force \(/).inputValue()) === "2000", "the bearing reopens with its value");
  await bearing.getByLabel(/^Force \(/).fill("3000");
  await bearing.getByRole("button", { name: "OK" }).click();
  await bearing.waitFor({ state: "detached" });
  await group("Results (out of date)").waitFor();
  check((await line("Stress - Nodal, Von Mises").count()) === 1, "the results of the earlier solve are still listed");
  await line("Stress - Nodal, Von Mises").click();
  await legend.waitFor();
  check((await legend.innerText()).includes("Out of date: solve again"), "results shown after an edit are marked out of date");
  await shot("results-out-of-date");

  // Undo gives back the load solved, with its mesh and its results; Redo the edit, the mesh kept.
  await button(page, "Undo").click();
  await group("Results (done)").waitFor();
  check((await group("Mesh (done)").count()) === 1, "Undo of a load edit keeps the mesh");
  await button(page, "Redo").click();
  await group("Results (out of date)").waitFor();
  check((await group("Mesh (done)").count()) === 1, "Redo of a load edit keeps the mesh");
  await shot("after-redo");

  await tab(page, "Home");
  await button(page, "Solve").click();
  await group("Results (done)").waitFor({ timeout: 300000 });
  await legend.waitFor();

  // The report: the model, its conditions and its results in one page.
  const downloading = page.waitForEvent("download");
  await tab(page, "Home");
  await button(page, "Create Report").click();
  const download = await downloading;
  check(download.suggestedFilename() === "Study 1.html", `the report is named after the study, not ${download.suggestedFilename()}`);
  const report = await readFile(/** @type {string} */ (await download.path()), "utf8");
  check(report.includes("Bearing(1)") && report.includes("Von Mises peak") && report.includes("data:image/png;base64,"), "the report holds the loads, the stress against the yield and pictures");
  check(report.includes("Suppressed"), "the report says the force is suppressed");

  // Clone: a study with the same constraints and loads; the study left on its results comes back on them.
  await navigator.getByRole("button", { name: "Clone Study" }).click();
  await settled(page);
  check((await navigator.getByLabel("Study", { exact: true }).first().inputValue()) === "Study 2", "the clone is shown");
  check((await line("Pinned(1)").count()) === 1 && (await line("Bearing(1)").count()) === 1, "the clone keeps the constraints and the loads");
  await group("Solution (missing)").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Edit Solution Attributes", exact: true }).click();
  await newStudy.waitFor();
  check((await newStudy.getByLabel("Analysis Type", { exact: true }).count()) === 0 && (await newStudy.innerText()).includes("Linear Statics"), "the type of a study is shown, not changed");
  await newStudy.getByRole("button", { name: "Cancel" }).click();
  await newStudy.waitFor({ state: "detached" });
  await navigator.getByLabel("Study", { exact: true }).first().selectOption("Study 1");
  await legend.waitFor();
  await settled(page);
  await shot("back-to-study-1");
}
