// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, expectStatus, field, file, more, okAndWait, settled, tab } from "./helpers.js";

/**
 * The ribbon at 1440 pixels: every tab holds all its buttons, each entry of the More gallery has
 * its icon; from 1440 down to 700 pixels the groups shrink from the right, nothing cut, a
 * collapsed group of the View tab opens as a drop-down, from its button and from the Command Finder; narrower
 * still, the groups without room are in the More Groups menu, by keyboard too;
 * a double-click on a tab name minimizes the ribbon and the graphics window grows, a tab
 * hovered then shows its groups over the graphics window without resizing it, and the choice stays
 * after a reload. The Command Finder: "fillet" finds Edge Blend, hovering the result shows the
 * Home tab with Edge Blend outlined, a click opens its dialog; a command of the More gallery is
 * shown in the open menu; a command the part cannot run yet is greyed with its reason. A Layout
 * command is found, shown in the open Layout menu and run; a command of the MB3 menus is found
 * with where to right-click, greyed when the part has no feature, refused with what to select
 * first when nothing is selected, and run on the selected feature.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function ribbon(page, shot) {
  const parts = page.getByLabel("Part Navigator");
  const ribbonBar = page.getByRole("banner", { name: "Ribbon" });
  const finder = page.getByRole("combobox", { name: "Command Search" });
  const results = page.getByRole("listbox", { name: "Commands found" });
  const graphicsHeight = async () => (await page.locator("main").boundingBox())?.height ?? 0;
  await parts.getByText("The part is empty").waitFor();
  await settled(page);

  const fits = async (/** @type {string} */ name) => {
    const { cut, buttons } = await page.evaluate(() => {
      const header = /** @type {HTMLElement} */ (document.querySelector('header[aria-label="Ribbon"]'));
      const right = Math.min(header.getBoundingClientRect().right, window.innerWidth);
      const all = [...header.querySelectorAll("button")];
      return { buttons: all.length, cut: [...all.filter((each) => each.getBoundingClientRect().right > right + 0.5).map((each) => each.getAttribute("aria-label")), ...(header.scrollWidth > header.clientWidth ? [`overflow ${header.scrollWidth - header.clientWidth}px`] : [])] };
    });
    check(buttons > 0, `the ${name} tab shows no button`);
    check(cut.length === 0, `the ${name} tab is cut at 1440 pixels: ${cut.join(", ")}`);
  };
  for (const name of ["File", "Home", "Curve", "Surface", "Analysis", "View", "Render", "Tools", "Application"]) {
    await tab(page, name);
    await fits(name);
    await shot(`tab-${name.toLowerCase()}`);
  }
  await tab(page, "Home");

  await button(page, "More").click();
  const gallery = page.getByRole("menu", { name: "Context menu" });
  const bare = await gallery.getByRole("menuitem").evaluateAll((items) => items.filter((item) => !item.querySelector("svg")).map((item) => item.textContent));
  check((await gallery.getByRole("menuitem").count()) > 5, "the More gallery lists its commands");
  check(bare.length === 0, `entries of the More gallery without an icon: ${bare.join(", ")}`);
  await shot("more-gallery-icons");
  await page.keyboard.press("Escape");

  // As the window narrows the groups shrink from the right: small buttons, icons, one button a group; then they leave for the More Groups menu.
  const overflow = ribbonBar.getByRole("button", { name: "More Groups", exact: true });
  check((await overflow.count()) === 0, "every group fits at 1440 pixels: no More Groups button");
  const ribbonState = () =>
    page.evaluate(() => {
      const header = /** @type {HTMLElement} */ (document.querySelector('header[aria-label="Ribbon"]'));
      const box = header.getBoundingClientRect();
      const groups = /** @type {HTMLElement[]} */ ([...header.querySelectorAll("[data-ribbon-group]")]);
      const shown = groups.filter((each) => !each.dataset.overflow);
      const faults = [];
      for (const group of shown) {
        const name = group.getAttribute("aria-label");
        const outer = group.getBoundingClientRect();
        if (outer.right > box.right + 0.5) faults.push(`${name} past the ribbon`);
        for (const one of /** @type {HTMLElement[]} */ ([...group.querySelectorAll("button")])) {
          const at = one.getBoundingClientRect();
          if (at.width === 0) continue;
          const label = one.getAttribute("aria-label");
          if (at.top < outer.top - 0.5 || at.bottom > outer.bottom + 0.5 || at.left < outer.left - 0.5 || at.right > outer.right + 0.5) faults.push(`${label} cut`);
          const text = one.querySelector("span:not([data-ribbon-icon])");
          const words = text?.getBoundingClientRect();
          if (words && words.width > 0 && (words.left < at.left - 0.5 || words.right > at.right + 0.5)) faults.push(`${label} label cut`);
          if (!words?.width && !one.title) faults.push(`${label} without tooltip`);
        }
      }
      return {
        scroll: header.scrollWidth - header.clientWidth,
        faults,
        stages: shown.map((each) => Number(each.dataset.stage ?? 0)).join(""),
        collapsed: shown.filter((each) => each.dataset.stage === "4").map((each) => each.getAttribute("aria-label")),
        hidden: groups.filter((each) => each.dataset.overflow).map((each) => each.getAttribute("aria-label")),
        order: groups.map((each) => (each.dataset.overflow ? 1 : 0)).join(""),
      };
    });
  /** @type {Awaited<ReturnType<typeof ribbonState>> | null} */
  let narrow = null;
  for (const name of ["Home", "View"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await tab(page, name);
    for (const width of [1440, 1200, 1000, 900, 700]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const state = await ribbonState();
      console.log(`${name} ${width} px: ${JSON.stringify(state)}`);
      check(state.scroll <= 0 && state.faults.length === 0, `the ${name} tab at ${width} pixels: ${JSON.stringify(state)}`);
      check(/^0*1*$/.test(state.order), `the groups leave from the right at ${width} pixels: ${state.order}`);
      await shot(`narrow-${name.toLowerCase()}-${width}`);
    }
    check(!/^0+$/.test((await ribbonState()).stages), `the ${name} groups shrink at 700 pixels`);
  }

  // A collapsed group of the View tab opens as a drop-down under its button, with its own commands.
  let collapsed = (await ribbonState()).collapsed[0];
  for (const width of [620, 560, 500]) {
    if (collapsed !== undefined) break;
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    const state = await ribbonState();
    console.log(`View ${width} px: ${JSON.stringify(state)}`);
    check(state.scroll <= 0 && state.faults.length === 0 && state.hidden.length === 0, `the View tab at ${width} pixels: ${JSON.stringify(state)}`);
    collapsed = state.collapsed[0];
  }
  check(collapsed !== undefined, "a View group collapses before any leaves the ribbon");
  await shot("narrow-view-collapsed");
  const dropGroup = ribbonBar.getByRole("group", { name: collapsed, exact: true });
  const dropButton = dropGroup.locator("[data-ribbon-collapse]");
  await dropButton.click();
  await page.waitForFunction((name) => document.querySelector(`[data-ribbon-group][aria-label="${name}"]`)?.hasAttribute("data-open"), collapsed);
  check((await dropGroup.locator("[data-ribbon-body] button:visible").count()) > 0, `the ${collapsed} drop-down shows its commands`);
  await shot("narrow-collapsed-open");
  await page.keyboard.press("Escape");
  await page.waitForFunction((name) => !document.querySelector(`[data-ribbon-group][aria-label="${name}"]`)?.hasAttribute("data-open"), collapsed);
  check(await dropButton.evaluate((each) => each === document.activeElement), "Escape gives the focus back to the collapsed group");

  // The Command Finder opens the collapsed group of the command it points to.
  const found = await dropGroup.locator("[data-ribbon-body] button[aria-label]:not([aria-haspopup])").first().getAttribute("aria-label");
  await finder.click();
  await finder.fill(found ?? "");
  await results.getByRole("option", { name: found ?? "", exact: true }).first().hover();
  await page.waitForFunction((name) => document.querySelector(`[data-ribbon-group][aria-label="${name}"]`)?.hasAttribute("data-open"), collapsed);
  await shot("narrow-finder-collapsed");
  await finder.press("Escape");
  await page.mouse.click(350, 700);
  await settled(page);

  for (const width of [560, 460, 380, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    narrow = await ribbonState();
    if (narrow.hidden.length > 0) break;
  }
  check(narrow !== null && narrow.hidden.length > 0, "groups leave for the More Groups menu once collapsed");
  if (!narrow) return;
  console.log(`overflow: ${JSON.stringify(narrow)}`);
  check(narrow.scroll <= 0 && narrow.faults.length === 0, `the ribbon is cut with the More Groups menu: ${JSON.stringify(narrow)}`);
  check(/^0*1+$/.test(narrow.order), `the groups leave from the right: ${narrow.order}`);
  await overflow.waitFor();
  await shot("narrow-overflow-button");
  await overflow.click();
  const hiddenMenu = page.getByRole("menu", { name: "More Groups" });
  const entries = await hiddenMenu.getByRole("menuitem").allInnerTexts();
  check(JSON.stringify(entries.map((each) => each.replace("▸", "").trim())) === JSON.stringify(narrow.hidden), `the More Groups menu lists the hidden groups: ${entries.join(", ")}`);
  await shot("narrow-overflow-menu");
  // Keyboard: the first entry has the focus, the arrows move it, Enter shows that group with its commands.
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  const last = narrow.hidden[narrow.hidden.length - 1];
  const opened = ribbonBar.getByRole("group", { name: last, exact: true });
  await opened.waitFor();
  check((await hiddenMenu.count()) === 0, "the More Groups menu closes once a group is shown");
  check((await opened.getByRole("button").count()) > 0, `the ${last} group shows its commands`);
  check(await opened.evaluate((group) => group.contains(document.activeElement)), `the ${last} group has the focus`);
  await shot("narrow-overflow-group");
  await page.keyboard.press("Escape");
  await opened.waitFor({ state: "hidden" });
  check((await overflow.evaluate((each) => each === document.activeElement)), "Escape gives the focus back to More Groups");
  await page.setViewportSize({ width: 1440, height: 900 });
  await overflow.waitFor({ state: "detached" });
  await settled(page);

  // On every tab, at the widths of common windows and at 125 % scaling (a window 1.25 times narrower in CSS pixels), a hidden group always has the More Groups arrow, in view and clear of the groups.
  const arrow = () =>
    page.evaluate(() => {
      const header = /** @type {HTMLElement} */ (document.querySelector('header[aria-label="Ribbon"]'));
      const groups = /** @type {HTMLElement[]} */ ([...header.querySelectorAll("[data-ribbon-group]")]);
      const hidden = groups.filter((each) => each.dataset.overflow);
      const button = header.querySelector('button[aria-label="More Groups"]');
      const at = button?.getBoundingClientRect();
      const clear = groups.filter((each) => !each.dataset.overflow).every((each) => !at || each.getBoundingClientRect().right <= at.left + 0.5);
      const seen = Boolean(at && at.width > 0 && at.height > 0 && at.left >= 0 && at.top >= 0 && at.right <= window.innerWidth + 0.5 && at.bottom <= window.innerHeight + 0.5);
      const framed = header.getBoundingClientRect().right <= window.innerWidth + 0.5 && document.documentElement.scrollWidth <= window.innerWidth;
      return { hidden: hidden.length, seen, clear, framed };
    });
  for (const name of ["Home", "Curve", "Surface", "Analysis", "View", "Render", "Tools", "Application"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await tab(page, name);
    for (const width of [1280, 1024, 900, 800, 600, 480, 320, ...[1280, 1024, 800, 600, 480, 320].map((each) => Math.round(each / 1.25))]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const state = await arrow();
      check(state.framed && (state.hidden === 0 || (state.seen && state.clear)), `the ${name} tab at ${width} pixels is framed in the window and hides ${state.hidden} groups: More Groups ${JSON.stringify(state)}`);
    }
  }
  // A command of a hidden group is reached through the arrow.
  await page.setViewportSize({ width: 1440, height: 900 });
  await tab(page, "View");
  let narrowest = 800;
  for (const width of [800, 600, 560, 480, 400, 320]) {
    narrowest = width;
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    if ((await arrow()).hidden > 0) break;
  }
  await shot("narrow-arrow");
  await overflow.click();
  const reach = page.getByRole("menu", { name: "More Groups" });
  const reachable = await reach.getByRole("menuitem").allInnerTexts();
  check(reachable.length > 0, `View at ${narrowest} pixels hides groups behind the arrow`);
  await reach.getByRole("menuitem").last().click();
  const hiddenGroup = ribbonBar.getByRole("group", { name: reachable[reachable.length - 1]?.replace("\u25B8", "").trim() ?? "", exact: true });
  await hiddenGroup.waitFor();
  const run = hiddenGroup.locator("button:not([aria-haspopup]):not(:disabled)").first();
  check((await run.count()) > 0, "the last hidden group of View has a command to run");
  await shot("narrow-arrow-group");
  const shownAt = await run.boundingBox();
  check(shownAt !== null && shownAt.x >= 0 && shownAt.x + shownAt.width <= (await page.evaluate(() => window.innerWidth)) + 0.5, "a command of the hidden group is in view and can be pressed");
  await page.keyboard.press("Escape");
  check((await ribbonBar.locator('[data-overflow="open"]').count()) === 0, "Escape closes the hidden group");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });
  await settled(page);

  const expanded = await graphicsHeight();
  await page.getByRole("tab", { name: "Home", exact: true }).dblclick();
  await ribbonBar.waitFor({ state: "detached" });
  const minimized = await graphicsHeight();
  check(minimized > expanded + 40, `the graphics window grows when the ribbon is minimized: ${expanded} then ${minimized}`);
  await shot("ribbon-minimized");

  await page.getByRole("tab", { name: "View", exact: true }).hover();
  await ribbonBar.waitFor();
  check((await ribbonBar.getAttribute("data-flyout")) !== null, "the hovered tab shows its groups as a flyout");
  check((await graphicsHeight()) === minimized, "the flyout leaves the graphics window its size");
  check((await button(page, "New Window").count()) === 1, "the flyout shows the groups of the View tab");
  await shot("ribbon-flyout-view");
  await page.mouse.move(720, 700);
  await ribbonBar.waitFor({ state: "detached" });

  // A command started from the flyout closes it.
  await page.getByRole("tab", { name: "Home", exact: true }).hover();
  await more(page, "Block");
  check((await ribbonBar.count()) === 0, "the flyout goes once a command is started");
  check((await graphicsHeight()) === minimized, "the graphics window keeps its size through the flyout");
  await okAndWait(page, "Block (1)");

  await page.reload();
  await parts.getByText("The part is empty").waitFor();
  await settled(page);
  check((await ribbonBar.count()) === 0, "the ribbon stays minimized after a reload");
  await page.getByRole("tab", { name: "Home", exact: true }).dblclick();
  await ribbonBar.waitFor();
  check((await graphicsHeight()) === expanded, "the graphics window returns to its size when the ribbon is shown again");
  await more(page, "Block");
  await okAndWait(page, "Block (1)");

  await tab(page, "View");
  await finder.click();
  await finder.fill("fillet");
  const blend = results.getByRole("option", { name: "Edge Blend" });
  check((await results.getByRole("option").first().getAttribute("aria-label")) === "Edge Blend", "fillet finds Edge Blend first");
  await blend.hover();
  await page.waitForFunction(() => document.querySelector('header[aria-label="Ribbon"] button[aria-label="Edge Blend"]')?.classList.contains("finder-mark"));
  check((await page.getByRole("tab", { name: "Home", exact: true }).getAttribute("aria-selected")) === "true", "hovering Edge Blend shows the Home tab");
  await shot("finder-fillet-hover");
  await blend.click();
  await page.getByRole("dialog", { name: "Edge Blend" }).waitFor();
  check((await results.count()) === 0, "the results close once the command starts");
  await shot("finder-edge-blend-dialog");
  await page.keyboard.press("Escape");
  await settled(page);

  await tab(page, "Tools");
  await finder.click();
  await finder.fill("screw");
  await results.getByRole("option", { name: "Thread" }).hover();
  await page.waitForFunction(() => document.querySelector('[role="menu"][aria-label="Context menu"] .finder-mark')?.textContent?.includes("Thread"));
  await shot("finder-thread-in-more");
  await finder.press("Escape");
  check((await page.getByRole("menu", { name: "Context menu" }).count()) === 0, "Escape closes the menu the finder opened");
  check((await page.getByRole("tab", { name: "Tools", exact: true }).getAttribute("aria-selected")) === "true", "Escape shows the tab of before again");

  await finder.click();
  await finder.fill("mate");
  check((await results.getByRole("option", { name: "Assembly Constraints" }).first().getAttribute("aria-disabled")) === "true", "Assembly Constraints is greyed outside an assembly");
  await finder.press("ArrowDown");
  await shot("finder-unavailable");
  await finder.press("Escape");

  await file(page, "New Assembly");
  await tab(page, "Assemblies");
  await fits("Assemblies");
  await shot("tab-assemblies");

  // A component command is greyed in an assembly without components, with its reason.
  await finder.click();
  await finder.fill("make work part");
  const work = results.getByRole("option", { name: "Make Work Part" });
  check((await work.count()) === 2, "Make Work Part is found for a component and for the assembly");
  check((await work.evaluateAll((each) => each.every((one) => one.getAttribute("aria-disabled") === "true"))), "Make Work Part is greyed in an assembly without components");
  check((await results.innerText()).includes("Needs an assembly with components"), "the greyed Make Work Part says why");
  await shot("finder-context-greyed");
  await finder.press("Escape");

  await file(page, "New");
  await parts.getByText("The part is empty").waitFor();
  await tab(page, "View");

  // A Layout command: found, shown in the Layout menu, run.
  await finder.click();
  await finder.fill("new layout l3");
  const layout = results.getByRole("option", { name: "New Layout L3" });
  await layout.hover();
  await page.waitForFunction(() => document.querySelector('[role="menu"][aria-label="Context menu"] .finder-mark')?.textContent?.startsWith("L3"));
  await shot("finder-layout-l3-hover");
  await layout.click();
  await page.waitForFunction(() => document.querySelectorAll("section[data-view-index]").length === 3);
  await shot("finder-layout-l3");
  await finder.click();
  await finder.fill("save layout as");
  await results.getByRole("option", { name: "Save Layout As" }).click();
  const saveLayout = page.getByRole("dialog", { name: "Save Layout As" });
  await saveLayout.waitFor();
  await saveLayout.getByRole("button", { name: "Cancel" }).click();
  await saveLayout.waitFor({ state: "detached" });
  await finder.click();
  await finder.fill("layout l1");
  await results.getByRole("option", { name: "New Layout L1" }).click();
  await page.waitForFunction(() => document.querySelectorAll("section[data-view-index]").length <= 1);

  // A command of the MB3 menus: greyed before the part has a feature.
  await tab(page, "Home");
  await finder.click();
  await finder.fill("edit parameters");
  const edit = results.getByRole("option", { name: "Edit Parameters" });
  check((await edit.getAttribute("aria-disabled")) === "true", "Edit Parameters is greyed while the part has no feature");
  check((await edit.innerText()).includes("The part has no feature yet"), "the greyed Edit Parameters says why");
  await finder.press("Escape");

  await more(page, "Block");
  for (const name of ["Length (XC)", "Width (YC)", "Height (ZC)"]) await field(page, name, "30");
  await okAndWait(page, "Block (1)");
  await finder.click();
  await finder.fill("edit parameters");
  check((await edit.getAttribute("aria-disabled")) === "false", "Edit Parameters is usable once the part has a feature");
  check((await edit.innerText()).includes("right-click a feature"), "the result says where to right-click");
  await shot("finder-context-found");
  await edit.click();
  await expectStatus(page, "Edit Parameters: select a feature in the Part Navigator first");
  check((await page.getByRole("dialog").count()) === 0, "nothing runs without a selection");
  await shot("finder-context-refused");

  await parts.getByText("Block (1)", { exact: true }).click();
  await finder.click();
  await finder.fill("edit parameters");
  await edit.click();
  await page.getByRole("dialog", { name: "Block" }).waitFor();
  await shot("finder-context-run");
}
