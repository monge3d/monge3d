// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, file, more, okAndWait, settled, tab } from "./helpers.js";

/**
 * Several parts open at once: a casing, a bolt and an assembly of both, each in a tab;
 * the displayed part changed by a click on a tab and by Ctrl+Tab; the bolt opened from its
 * component and changed, the change seen in the assembly; Window Layout in two tabbed groups,
 * each with its own tab strip, the separator dragged; a tab dragged onto the edge of a group to
 * split it; a command run in the active window and seen in the assembly's window beside it; New
 * Window of the casing, its own camera, an edit seen in both; Switch Window; Maximize and Restore;
 * a reload bringing the groups back; Reset Layout; a second window closed alone, the tab of a
 * changed part closed after the question.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function windows(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const tabs = page.getByRole("tablist", { name: "Open parts" });
  const partTab = (/** @type {string} */ name) => page.locator('[aria-label="Graphics windows"] [role="tab"]').filter({ hasText: new RegExp(`^${name}\\*?×?$`) });
  const selected = async () => ((await tabs.getByRole("tab", { selected: true }).getAttribute("aria-label")) ?? "");
  const expectSelected = async (/** @type {string} */ name) => {
    await page.waitForFunction((label) => {
      const list = document.querySelector('[role="tablist"][aria-label="Open parts"]');
      return list?.getAttribute("aria-busy") === "false" && list.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("aria-label")?.replace(/\*$/, "") === label;
    }, name);
    await settled(page);
  };
  const tree = page.getByRole("tree", { name: "Components" });
  const row = (/** @type {string} */ name) => tree.getByRole("treeitem").filter({ hasText: name });
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const block = async (/** @type {string[]} */ sizes, /** @type {string} */ feature) => {
    await more(page, "Block");
    await field(page, "Length (XC)", sizes[0]);
    await field(page, "Width (YC)", sizes[1]);
    await field(page, "Height (ZC)", sizes[2]);
    await okAndWait(page, feature);
  };
  const saveAs = async (/** @type {string} */ name) => {
    await file(page, "Save As");
    await page.getByRole("dialog", { name: "Save As" }).getByLabel("Name").fill(name);
    const saved = page.waitForEvent("download");
    await button(page, "OK").click();
    await saved;
  };

  // A casing and a bolt, each made after File > New in a tab of its own.
  await block(["120", "80", "40"], "Block (1)");
  await saveAs("casing");
  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  check((await tabs.getByRole("tab").count()) >= 2, "File > New should open a second tab");
  await block(["10", "10", "50"], "Block (1)");
  await saveAs("bolt");
  await expectSelected("bolt");

  // New Assembly, both parts added from the Loaded Parts.
  await file(page, "New Assembly");
  await tab(page, "Assemblies");
  for (const name of ["casing", "bolt"]) {
    await button(page, "Add Component").click();
    await page.getByRole("dialog", { name: "Add Component" }).getByRole("option", { name }).last().click();
    await button(page, "OK").click();
    await row(name).waitFor();
  }
  await settled(page);
  const assembly = (await selected()).replace(/\*$/, "");
  check(/^assembly\d+$/.test(assembly), `the assembly tab should be named assemblyN, it is ${assembly}`);
  await shot("three-tabs");

  // A click on a tab displays its part: the casing has no Assemblies tab and no Assembly Navigator.
  await partTab("casing").click();
  await expectSelected("casing");
  await parts.getByText("Block (1)", { exact: true }).waitFor();
  check(!(await page.getByRole("tab", { name: "Assemblies", exact: true }).isVisible()), "the casing should not show the Assemblies tab");
  await shot("casing-displayed");

  // Ctrl+Tab goes to the next tab, Ctrl+Shift+Tab back.
  await page.keyboard.press("Control+Tab");
  await expectSelected("bolt");
  await page.keyboard.press("Control+Tab");
  await expectSelected(assembly);
  await page.getByRole("tab", { name: "Assemblies", exact: true }).waitFor();
  await page.keyboard.press("Control+Shift+Tab");
  await expectSelected("bolt");
  await page.keyboard.press("Control+Tab");
  await expectSelected(assembly);
  const assemblyBefore = await page.locator('[data-testid="viewport"] canvas').screenshot();

  // Open in Window from the bolt's component: the bolt's tab; a second block changes it.
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await row("bolt").click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Open in Window" }).click();
  await expectSelected("bolt");
  await tab(page, "Home");
  await block(["40", "40", "6"], "Block (2)");
  await partTab("bolt").filter({ hasText: "bolt*" }).waitFor();
  await shot("bolt-changed");

  // Back in the assembly, the component shows the bolt as it is now.
  await partTab(assembly).click();
  await expectSelected(assembly);
  await page.waitForTimeout(400);
  await settled(page);
  const assemblyAfter = await page.locator('[data-testid="viewport"] canvas').screenshot();
  check(!assemblyBefore.equals(assemblyAfter), "the assembly should show the bolt changed in its own tab");
  await shot("assembly-sees-the-bolt");

  // Window Layout, 2 Tabbed Groups side by side: the casing alone in the first group, the bolt and the assembly in the second, each group with its own tab strip on its top edge.
  const windowsArea = page.locator('[aria-label="Graphics windows"]');
  const groups = windowsArea.locator("section[data-group]");
  const strips = windowsArea.locator('[role="tablist"]');
  const menu = page.getByRole("menu", { name: "Context menu" });
  const chooseLayout = async (/** @type {string} */ label) => {
    await tab(page, "View");
    await button(page, "Window Layout").click();
    await menu.getByRole("menuitem", { name: label, exact: true }).click();
  };
  await chooseLayout("2 Tabbed Groups, Side by Side");
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section[data-group] [data-testid]:not([data-testid="viewport-kept"]) canvas').length === 2);
  await expectSelected(assembly);
  check((await strips.count()) === 2, `each group should have its own tab strip, there are ${await strips.count()}`);
  for (let index = 0; index < 2; index++) {
    const group = (await groups.nth(index).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    const strip = (await groups.nth(index).locator('[role="tablist"]').boundingBox()) ?? { x: -1, y: -1, width: 0, height: 0 };
    check(Math.abs(strip.y - group.y) < 4 && Math.abs(strip.x - group.x) < 4 && Math.abs(strip.width - group.width) < 6, `the tab strip of group ${index + 1} should sit on its top edge`);
  }
  check((await groups.nth(0).locator('[role="tab"]').count()) === 1 && (await groups.nth(1).locator('[role="tab"]').count()) === 2, "the casing alone in the first group, the bolt and the assembly in the second");
  await shot("two-groups");

  // The separator between the groups dragged 150 px to the right.
  const widths = async () => Promise.all([0, 1].map(async (index) => (await groups.nth(index).boundingBox())?.width ?? 0));
  const before = await widths();
  const separator = (await windowsArea.getByRole("separator", { name: "Separator 1", exact: true }).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.move(separator.x + separator.width / 2, separator.y + separator.height / 2);
  await page.mouse.down();
  await page.mouse.move(separator.x + separator.width / 2 + 150, separator.y + separator.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const after = await widths();
  check(Math.abs(after[0] - before[0] - 150) < 6 && Math.abs(before[1] - after[1] - 150) < 6, `the separator should move 150 px: ${before.join(", ")} became ${after.join(", ")}`);

  // The bolt's tab dragged onto the lower edge of the casing's group: that group splits, the bolt below the casing.
  const casingDoc = (await partTab("casing").getAttribute("data-doc")) ?? "";
  const assemblyDoc = (await partTab(assembly).getAttribute("data-doc")) ?? "";
  const groupOf = (/** @type {string} */ doc) => windowsArea.locator(`section[data-group][data-window-doc="${doc}"]`);
  await partTab("bolt").dragTo(groupOf(casingDoc).locator('[data-dock="bottom"]'), { force: true });
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section[data-group] [data-testid]:not([data-testid="viewport-kept"]) canvas').length === 3);
  await expectSelected("bolt");
  const casingBox = (await groupOf(casingDoc).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const boltDoc = (await partTab("bolt").getAttribute("data-doc")) ?? "";
  const boltBox = (await groupOf(boltDoc).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  check(boltBox.y > casingBox.y + casingBox.height - 4 && Math.abs(boltBox.x - casingBox.x) < 4, "the bolt's group should be below the casing's");
  check((await strips.count()) === 3, "three groups, three tab strips");
  await shot("tab-docked-below");

  // A click in the casing's window makes it the active one; Block lands in the casing only, and the assembly's window follows.
  const casingWindow = groupOf(casingDoc);
  const assemblyWindow = groupOf(assemblyDoc);
  const box = (await casingWindow.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 30);
  await expectSelected("casing");
  check((await casingWindow.getAttribute("data-active")) === "true", "the casing's window should be the active one");
  await page.waitForTimeout(400);
  const assemblyUntouched = await assemblyWindow.locator("canvas").screenshot();
  await tab(page, "Home");
  await block(["20", "20", "60"], "Block (2)");
  await partTab("casing").filter({ hasText: "casing*" }).waitFor();
  let assemblyFollowed = false;
  for (let attempt = 0; attempt < 20 && !assemblyFollowed; attempt++) {
    await page.waitForTimeout(150);
    assemblyFollowed = !assemblyUntouched.equals(await assemblyWindow.locator("canvas").screenshot());
  }
  check(assemblyFollowed, "the assembly's window should follow the casing changed in the window beside it");
  check((await assemblyWindow.getAttribute("data-active")) === "false", "the assembly's window should stay inactive");
  await shot("inactive-window-follows");

  // New Window: the casing in a second window, both tabs numbered; the second dragged to the right of the first.
  await tab(page, "View");
  await button(page, "New Window").click();
  await expectSelected("casing: 2");
  await partTab("casing: 1").waitFor();
  const second = partTab("casing: 2");
  const secondId = (await second.getAttribute("data-window")) ?? "";
  const firstId = (await partTab("casing: 1").getAttribute("data-window")) ?? "";
  await second.dragTo(windowsArea.locator(`section[data-group][data-window="${secondId}"] [data-dock="right"]`), { force: true });
  await page.waitForFunction((ids) => ids.every((id) => document.querySelector(`section[data-group][data-window="${id}"] canvas`)), [firstId, secondId]);
  await expectSelected("casing: 2");
  await shot("new-window-beside");

  // Each window of the casing has its own camera: the second turned to Top, the first keeps its trimetric view.
  const eye = async (/** @type {string} */ id) => page.locator(`div[data-view="0"][data-window="${id}"]`).getAttribute("data-eye");
  await button(page, "Top").click();
  await page.waitForFunction((id) => document.querySelector(`div[data-view="0"][data-window="${id}"]`)?.getAttribute("data-eye") === "0.00,0.00,1.00", secondId);
  check((await eye(firstId)) !== "0.00,0.00,1.00", `the first window of the casing should keep its own view, it looks from ${await eye(firstId)}`);

  // An edit in one window of the casing shows in the other.
  const firstCanvas = windowsArea.locator(`section[data-group][data-window="${firstId}"] canvas`);
  await page.waitForTimeout(400);
  const firstBefore = await firstCanvas.screenshot();
  await tab(page, "Home");
  await block(["10", "60", "10"], "Block (3)");
  let firstFollowed = false;
  for (let attempt = 0; attempt < 20 && !firstFollowed; attempt++) {
    await page.waitForTimeout(150);
    firstFollowed = !firstBefore.equals(await firstCanvas.screenshot());
  }
  check(firstFollowed, "the other window of the casing should show the block added in the active one");
  await shot("same-part-two-windows");

  // Switch Window lists the document windows, the active one first.
  await tab(page, "View");
  await button(page, "Switch Window").click();
  const listed = await menu.getByRole("menuitem").allTextContents();
  check(/casing: 2/.test(listed[0] ?? ""), `Switch Window should list the active window first: ${listed.join(" | ")}`);
  check(listed.some((text) => /Part Navigator/.test(text)), `Switch Window should list the tool windows: ${listed.join(" | ")}`);
  await shot("switch-window");
  await page.keyboard.press("Escape");

  // Maximize from the tab menu: the window alone, no tab strip, Restore at the upper right; Restore brings the groups back.
  await partTab("casing: 2").click({ button: "right" });
  for (const name of ["Activate", "Close", "Close All Others", "Maximize"]) await menu.getByRole("menuitem", { name, exact: true }).waitFor();
  await menu.getByRole("menuitem", { name: /^Layout/ }).waitFor();
  await menu.getByRole("menuitem", { name: /^Save/ }).waitFor();
  await shot("tab-menu");
  await menu.getByRole("menuitem", { name: "Maximize", exact: true }).click();
  await windowsArea.getByLabel("Maximized window").waitFor();
  await settled(page);
  check((await strips.count()) === 0, "no tab strip should show while a window is maximized");
  await shot("maximized");
  await windowsArea.getByRole("button", { name: "Restore" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section[data-group]').length === 4);
  await expectSelected("casing: 2");

  // A reload of the page brings back the groups, their tabs and the active window.
  const arrangement = async () => groups.evaluateAll((all) => all.map((group) => [...group.querySelectorAll('[role="tab"]')].map((each) => each.getAttribute("aria-label")).join(",")).join(" / "));
  const groupsBefore = await arrangement();
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section[data-group] [data-testid]:not([data-testid="viewport-kept"]) canvas').length === 4);
  await expectSelected("casing: 2");
  await parts.getByText("Block (3)", { exact: true }).waitFor();
  const groupsAfter = await arrangement();
  check(groupsAfter === groupsBefore, `the groups should come back as they were: ${groupsBefore} then ${groupsAfter}`);
  await page.waitForTimeout(400);
  await settled(page);
  await shot("reloaded-with-every-group");

  // Reset Layout: every window back in one group.
  await tab(page, "View");
  await button(page, "Reset Layout").click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Graphics windows"] section[data-group]').length === 1);
  check((await tabs.getByRole("tab").count()) === 4, `one group should hold the four windows, it holds ${await tabs.getByRole("tab").count()}`);
  await settled(page);

  // The cross of the second window of the casing closes that window alone, without a question; the first is no longer numbered.
  await partTab("casing: 2").getByRole("button", { name: "Close casing" }).click();
  await partTab("casing").waitFor();
  check((await tabs.getByRole("tab").count()) === 3, "only the second window of the casing should close");

  // The cross of the changed casing asks first, without Close Without Saving since the assembly still shows it; with no file checked, its tab goes and another part is displayed.
  await partTab("casing").click();
  await expectSelected("casing");
  await partTab("casing").getByRole("button", { name: "Close casing" }).click();
  const closing = page.getByRole("alertdialog", { name: "Close" });
  await closing.getByRole("list", { name: "Files with changes" }).waitFor();
  await closing.getByRole("button", { name: "Save and Close" }).waitFor();
  check((await closing.getByRole("button", { name: "Close Without Saving" }).count()) === 0, "a part the assembly shows should not be offered to close without saving");
  await shot("close-asks-first");
  await closing.getByRole("button", { name: "Select None" }).click();
  await closing.getByRole("button", { name: "Save and Close" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[role="tablist"][aria-label="Open parts"] [role="tab"]').length === 2);
  await settled(page);
  check(!(await selected()).startsWith("casing"), "another part should be displayed once the casing is closed");
  await shot("casing-closed");

  // The first tab dragged onto the second: it takes its place.
  const order = async () => tabs.getByRole("tab").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));
  const first = (await order())[0] ?? "";
  await tabs.getByRole("tab").first().dragTo(tabs.getByRole("tab").nth(1));
  await page.waitForFunction((name) => document.querySelectorAll('[role="tablist"][aria-label="Open parts"] [role="tab"]')[1]?.getAttribute("aria-label")?.replace(/\*$/, "") === name.replace(/\*$/, ""), first);

  // The menu of the assembly's tab: Close All Others asks about the changed bolt, then leaves the assembly alone.
  await partTab(assembly).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Close All Others", exact: true }).click();
  const others = page.getByRole("alertdialog", { name: "Close All Others" });
  await others.getByRole("button", { name: "Save and Close" }).waitFor();
  check((await others.getByRole("button", { name: "Close Without Saving" }).count()) === 0, "the bolt the assembly shows should not be offered to close without saving");
  await shot("close-others-keeps-changes");
  await others.getByRole("button", { name: "Select None" }).click();
  await others.getByRole("button", { name: "Save and Close" }).click();
  await page.waitForFunction(() => document.querySelectorAll('[role="tablist"][aria-label="Open parts"] [role="tab"]').length === 1);
  await expectSelected(assembly);
  await shot("others-closed");
}
