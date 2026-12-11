// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, frames, more, okAndWait, orient, screenOf, settled, tab, typePoint, unpackAll } from "./helpers.js";

/**
 * Four assembly commands on a plate and a pin: Assembly Constraints (Fix, Touch, a conflicting Touch,
 * Move Component on the fixed plate and on the pin its Touch holds, which must say it did not move),
 * Pattern Component, Replace Component and Simple Interference. Every step is caught and logged, so
 * that one failure does not hide the rest; any failed step fails the scenario at its end.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function assemblycommandsreview(page, shot) {
  page.setDefaultTimeout(8000);
  const log = (/** @type {string} */ text) => console.log(`ASSEMBLY: ${text}`);
  const parts = page.getByLabel("Part Navigator");
  const tree = page.getByRole("tree", { name: "Components" });
  const folder = page.getByRole("tree", { name: "Constraints" });
  const patterns = page.getByRole("tree", { name: "Component Patterns" });
  const rows = (/** @type {string} */ name) => tree.locator("li[data-component-id]").filter({ has: page.getByRole("checkbox", { name: `Show ${name}`, exact: true }) });
  const origins = async () => (await tree.locator("li[data-component-id]").evaluateAll((all) => all.map((each) => `${each.querySelector("input[type=checkbox]")?.getAttribute("aria-label")?.slice(5)}@${each.getAttribute("data-origin")}`))).join(" ");
  const constraintsText = async () => (await folder.getByRole("treeitem").evaluateAll((all) => all.map((each) => `${each.textContent?.replace(/\s+/g, " ").trim()} [${each.getAttribute("data-status")}]`)).catch(() => ["none"])).join(" | ");
  const statusText = async () => (await page.getByLabel("Status", { exact: true }).innerText().catch(() => "?")).replace(/\s+/g, " ");
  const alerts = async () => (await page.getByRole("alertdialog").allInnerTexts()).join(" / ").replace(/\s+/g, " ");
  const text = async (/** @type {import("playwright").Locator} */ where, n = 700) => (await where.innerText().catch(() => "closed")).replace(/\s+/g, " ").slice(0, n);
  const assemblyNavigator = async () => {
    const navTab = page.getByRole("tab", { name: "Assembly Navigator" });
    if ((await navTab.count()) > 0) await navTab.click().catch(() => {});
  };
  const recover = async () => {
    for (let i = 0; i < 3; i++) {
      const alert = page.getByRole("alertdialog");
      if ((await alert.count()) > 0) {
        const cancel = alert.first().getByRole("button", { name: /Cancel|OK|No/ });
        await ((await cancel.count()) > 0 ? cancel.first() : alert.first().getByRole("button").last()).click().catch(() => {});
      }
      await page.keyboard.press("Escape");
      await frames(page);
    }
  };
  /** @type {string[]} */
  const failed = [];
  const step = async (/** @type {string} */ name, /** @type {() => Promise<void>} */ body) => {
    try {
      await body();
      log(`ok ${name}`);
    } catch (error) {
      failed.push(name);
      log(`FAIL ${name}: ${String(error).split("\n")[0].slice(0, 300)}`);
      await shot(`fail-${name}`).catch(() => {});
      await recover();
    }
  };
  const press = async () => {
    await page.mouse.down();
    await page.mouse.up();
    await frames(page);
  };
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };
  const cylinder = async (/** @type {string} */ name, /** @type {string} */ height) => {
    await file(page, "New");
    await parts.getByText("The part is empty").waitFor();
    await more(page, "Cylinder");
    await field(page, "Diameter", "10");
    await field(page, "Height", height);
    await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
    await okAndWait(page, "Cylinder (1)");
    await saveAs(name);
  };
  const viewport = page.locator('[data-testid="viewport"]');
  /** Hovers near where a model point is drawn until the component entity under the pointer matches. */
  const hoverNear = async (/** @type {[number, number, number]} */ at, /** @type {RegExp} */ expected) => {
    const centre = await screenOf(page, at);
    for (let ring = 0; ring < 12; ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          await page.mouse.move(centre.x + i * 4, centre.y + j * 4);
          await frames(page);
          if (expected.test(`component:${(await viewport.getAttribute("data-hover-component")) ?? ""}`)) return;
        }
      }
    }
    throw new Error(`nothing matching ${expected} near ${at.join(",")}`);
  };
  const originOf = async (/** @type {string} */ name) => /** @type {[number, number, number]} */ (((await rows(name).first().getAttribute("data-origin")) ?? "0,0,0").split(",").map(Number));
  const plus = (/** @type {number[]} */ a, /** @type {number[]} */ b) => /** @type {[number, number, number]} */ (a.map((each, k) => each + (b[k] ?? 0)));
  const move = page.getByRole("dialog", { name: "Move Component" });
  const moveBy = async (/** @type {import("playwright").Locator} */ row, /** @type {string} */ vector, /** @type {string} */ distance) => {
    await assemblyNavigator();
    await row.click();
    await tab(page, "Assemblies");
    await button(page, "Move Component").click();
    await move.waitFor();
    await move.getByLabel("Motion").selectOption("distance");
    await move.getByLabel("Specify Vector").selectOption(vector);
    await move.getByLabel("Distance").fill(distance);
    await move.getByRole("button", { name: "OK" }).click();
    await page.waitForTimeout(1200);
  };
  await parts.getByText("The part is empty").waitFor({ timeout: 30000 });
  await settled(page);

  await step("parts", async () => {
    await more(page, "Block");
    await field(page, "Length (XC)", "100");
    await field(page, "Width (YC)", "60");
    await field(page, "Height (ZC)", "10");
    await okAndWait(page, "Block (1)");
    await saveAs("plate");
    await cylinder("pin", "30");
    await cylinder("tallpin", "50");
  });

  await step("assembly", async () => {
    await file(page, "New Assembly");
    await unpackAll(page);
    await tab(page, "Assemblies");
    const add = page.getByRole("dialog", { name: "Add Component" });
    for (const name of ["plate", "pin"]) {
      await button(page, "Add Component").click();
      await add.getByRole("option", { name, exact: true }).click();
      await add.getByLabel("Assembly Location").selectOption("absolute");
      await button(page, "OK").click();
      await add.waitFor({ state: "detached" });
    }
    await page.waitForFunction(() => document.querySelectorAll("li[data-component-id]").length === 2);
    await moveBy(rows("pin").first(), "+X", "150");
    log(`placed: ${await origins()}`);
  });

  const constraints = page.getByRole("dialog", { name: "Assembly Constraints" });
  await step("fix-and-touch", async () => {
    await tab(page, "Assemblies");
    await button(page, "Assembly Constraints").click();
    await constraints.waitFor();
    await constraints.getByRole("radio", { name: "Fix" }).click();
    await orient(page, "Top");
    await settled(page);
    await hoverNear(plus(await originOf("plate"), [50, 30, 10]), /^component:plate:face:\d+$/);
    await press();
    await constraints.getByRole("button", { name: "Apply" }).click();
    await page.waitForTimeout(800);
    log(`after fix: ${await origins()}; constraints ${await constraintsText()}`);
    await constraints.getByRole("radio", { name: "Touch Align" }).click();
    await orient(page, "Bottom");
    await settled(page);
    await hoverNear(await originOf("pin"), /^component:pin:face:\d+$/);
    await press();
    await orient(page, "Top");
    await settled(page);
    await hoverNear(plus(await originOf("plate"), [50, 30, 10]), /^component:plate:face:\d+$/);
    await press();
    log(`touch dialog before apply: ${await text(constraints, 500)}`);
    await constraints.getByRole("button", { name: "Apply" }).click();
    await page.waitForTimeout(1200);
    log(`after touch (pin bottom on plate top): ${await origins()}; status ${await statusText()}; constraints ${await constraintsText()}`);
    await orient(page, "Trimetric");
    await settled(page);
    await shot("touch");
  });

  await step("conflict", async () => {
    await constraints.getByRole("radio", { name: "Touch Align" }).click();
    await orient(page, "Top");
    await settled(page);
    await hoverNear(plus(await originOf("pin"), [0, 0, 30]), /^component:pin:face:\d+$/);
    await press();
    await hoverNear(plus(await originOf("plate"), [50, 30, 10]), /^component:plate:face:\d+$/);
    await press();
    log(`conflict picks: ${await text(constraints, 400)}`);
    await constraints.getByRole("button", { name: "Apply" }).click();
    await page.waitForTimeout(1500);
    log(`after conflicting touch (pin top on plate top): ${await origins()}; status ${await statusText()}; alerts ${await alerts()}; dialog open ${await constraints.isVisible()}`);
    log(`constraints after conflict: ${await constraintsText()}`);
    await orient(page, "Trimetric");
    await settled(page);
    await shot("conflict");
    await recover();
    log(`after closing: status ${await statusText()}; constraints ${await constraintsText()}`);
    const position = await tree.locator("li[data-component-id]").evaluateAll((all) => all.map((each) => each.innerText.replace(/\s+/g, " ")));
    log(`navigator rows: ${position.join(" || ")}`);
    await shot("conflict-navigator");
  });

  await step("undo-conflict", async () => {
    if ((await folder.getByRole("treeitem").count()) < 3) return log("no conflicting constraint kept, no undo");
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(1000);
    log(`undo: ${await origins()}; constraints ${await constraintsText()}`);
  });

  await step("move-fixed", async () => {
    await moveBy(rows("plate").first(), "+X", "20");
    log(`move fixed plate +X 20: ${await origins()}; status ${await statusText()}; alerts ${await alerts()}; move dialog ${await move.isVisible() ? await text(move, 900) : "closed"}`);
    log(`constraints after move: ${await constraintsText()}`);
    await orient(page, "Trimetric");
    await settled(page);
    await shot("move-fixed");
    await recover();
    await moveBy(rows("pin").first(), "+Z", "20");
    log(`move touching pin +Z 20: ${await origins()}; status ${await statusText()}; alerts ${await alerts()}; move dialog ${await move.isVisible() ? await text(move, 300) : "closed"}`);
    check(/pin did not move: its constraints hold it in place/.test(await statusText()), `a move the constraints undo should say so, status: ${await statusText()}`);
    log(`constraints after pin move: ${await constraintsText()}`);
    await shot("move-constrained-pin");
    await recover();
  });

  await step("pattern", async () => {
    await assemblyNavigator();
    await rows("pin").first().click({ button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Pattern Component…" }).click();
    const dialog = page.getByRole("dialog", { name: "Pattern Component" });
    await dialog.waitFor();
    log(`pattern dialog: ${await text(dialog)}`);
    log(`layouts: ${(await dialog.getByLabel("Layout").locator("option").allInnerTexts().catch(() => [])).join(",")}`);
    await dialog.getByLabel("Direction 1 Vector").selectOption("+Y");
    await dialog.getByLabel("Direction 1 Count").fill("3");
    await dialog.getByLabel("Direction 1 Pitch Distance").fill("20");
    await page.waitForTimeout(800);
    await settled(page);
    await shot("pattern-dialog");
    await dialog.getByRole("button", { name: "OK" }).click();
    await page.waitForTimeout(1500);
    log(`after pattern: ${await origins()}; status ${await statusText()}; alerts ${await alerts()}`);
    log(`pattern folder: ${await text(patterns, 300)}; constraints ${await constraintsText()}`);
    log(`tree: ${await text(tree, 500)}`);
    await settled(page);
    await shot("pattern");
  });

  await step("replace", async () => {
    await assemblyNavigator();
    await rows("pin").first().click({ button: "right" });
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Replace Component…" }).click();
    const dialog = page.getByRole("dialog", { name: "Replace Component" });
    await dialog.waitFor();
    await dialog.getByRole("listbox", { name: "Loaded Parts" }).getByRole("option", { name: "tallpin", exact: true }).click();
    log(`replace dialog: ${await text(dialog, 900)}`);
    await settled(page);
    await shot("replace-dialog");
    await dialog.getByRole("button", { name: "OK" }).click();
    await page.waitForTimeout(1500);
    log(`after replace: ${await origins()}; status ${await statusText()}; alerts ${await alerts()}`);
    log(`constraints after replace: ${await constraintsText()}; patterns ${await text(patterns, 300)}`);
    await recover();
    await settled(page);
    await shot("replaced");
  });

  await step("interference", async () => {
    await tab(page, "Assemblies");
    const add = page.getByRole("dialog", { name: "Add Component" });
    await button(page, "Add Component").click();
    await add.getByRole("option", { name: "pin", exact: true }).click();
    await add.getByLabel("Assembly Location").selectOption("absolute");
    await button(page, "OK").click();
    await add.waitFor({ state: "detached" });
    await page.waitForTimeout(800);
    await moveBy(rows("pin").last(), "+Y", "30");
    await moveBy(rows("pin").last(), "+X", "50");
    log(`clash pin added and moved into the plate: ${await origins()}`);
    await assemblyNavigator();
    await rows("plate").first().click();
    await rows("pin").last().click({ modifiers: ["Control"] });
    await tab(page, "Analysis");
    await button(page, "Simple Interference").click();
    const dialog = page.getByRole("dialog", { name: "Simple Interference" });
    await dialog.waitFor();
    log(`interference dialog: ${await text(dialog, 800)}`);
    const before = await parts.innerText().catch(() => "");
    await dialog.getByRole("button", { name: "Apply" }).click();
    await page.waitForTimeout(2000);
    log(`interference result: ${await text(dialog, 800)}; status ${await statusText()}; alerts ${await alerts()}`);
    await settled(page);
    await shot("interference");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(800);
    log(`after closing: components ${await origins()}; part navigator changed ${before !== (await parts.innerText().catch(() => ""))}; viewport bodies ${await page.locator('[data-testid="viewport"]').getAttribute("data-body-count").catch(() => "?")}`);
    await settled(page);
    await shot("interference-closed");
    // Apart: the reported result of two components that do not touch.
    await assemblyNavigator();
    await rows("plate").first().click();
    await rows("tallpin").first().click({ modifiers: ["Control"] });
    await button(page, "Simple Interference").click();
    await dialog.getByRole("button", { name: "Apply" }).click();
    await page.waitForTimeout(1500);
    log(`interference apart: ${await text(dialog, 500)}; status ${await statusText()}`);
    await recover();
  });
  check(failed.length === 0, `steps failed: ${failed.join(", ")}`);
}
