// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Unpack All for the displayed assembly, from the background menu of the Assembly Navigator, for a scenario
 * that reads the row of each of several identical components: they are packed into one row by default.
 * Called once the assembly is displayed, as the choice is kept for that assembly only.
 *
 * @param {import("playwright").Page} page
 */
export async function unpackAll(page) {
  const header = page.getByLabel("Assembly Navigator").getByTestId("navigator-columns");
  if (!(await header.isVisible())) await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await header.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpack All" }).click();
}

/**
 * Resolves once the page has drawn two more frames, which is what a pointer
 * move needs to become a preselection: one frame to pick, one to show the result.
 *
 * @param {import("playwright").Page} page
 */
export function frames(page) {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/**
 * Resolves once the view has stopped moving, changes of view being animated, and the engine is not shown busy.
 *
 * @param {import("playwright").Page} page
 */
export async function settled(page) {
  await frames(page);
  await page.waitForFunction(() => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-animating") === null);
  // Commands wait while the engine works for the user: a step taken then would be held back.
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-engine-busy"));
  await frames(page);
}

/**
 * @param {import("playwright").Page} page
 * @returns {Promise<{ x: number, y: number, width: number, height: number, cx: number, cy: number }>}
 */
export async function viewportBox(page) {
  const box = await page.locator('[data-testid="viewport"] canvas').boundingBox();
  if (!box) throw new Error("the viewport canvas is not on the page");
  return { ...box, cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
}

/**
 * Where a point of the model is drawn, in page coordinates.
 *
 * @param {import("playwright").Page} page
 * @param {[number, number, number]} at
 * @returns {Promise<{ x: number, y: number }>}
 */
export async function screenOf(page, at) {
  const box = await viewportBox(page);
  const drawn = await page.evaluate((point) => /** @type {any} */ (window).__monge3dView.project(point), at);
  if (!drawn) throw new Error("the graphics window is not attached");
  return { x: box.x + drawn[0], y: box.y + drawn[1] };
}

/** @param {import("playwright").Page} page */
export function status(page) {
  return page.getByLabel("Status", { exact: true }).innerText();
}

/** @param {import("playwright").Page} page */
export function cue(page) {
  return page.getByLabel("Cue", { exact: true }).innerText();
}

/**
 * Waits for the Status line to say something.
 *
 * @param {import("playwright").Page} page
 * @param {string | RegExp} text
 */
export function expectStatus(page, text) {
  return page.getByLabel("Status", { exact: true }).getByText(text).waitFor({ timeout: 30000 });
}

/**
 * Waits for the Cue line to ask for something.
 *
 * @param {import("playwright").Page} page
 * @param {string | RegExp} text
 */
export function expectCue(page, text) {
  return page.getByLabel("Cue", { exact: true }).getByText(text).waitFor({ timeout: 30000 });
}

/**
 * The persistent name of what is under the pointer, which the graphics window publishes for
 * automation without showing it.
 *
 * @param {import("playwright").Page} page
 */
export function probe(page) {
  return page.locator('[data-testid="viewport"]').getAttribute("data-hover");
}

/**
 * Moves the pointer over the graphics window, outwards from its centre, until
 * what is under it matches, and leaves it there. A pattern starting with `component:` is matched
 * against the component under the pointer and the id of the entity in its part, `component:ctxplate:face:3`,
 * which no order of the components changes.
 *
 * @param {import("playwright").Page} page
 * @param {RegExp} expected
 * @param {number} [step] distance between the positions tried, in pixels
 */
export async function hoverUntil(page, expected, step = 24) {
  const read = expected.source.startsWith("^component:") ? async () => `component:${(await page.locator('[data-testid="viewport"]').getAttribute("data-hover-component")) ?? ""}` : () => probe(page);
  const box = await viewportBox(page);
  const reach = Math.floor(Math.min(box.width, box.height) / 2 / step) - 1;
  for (let ring = 0; ring <= reach; ring++) {
    for (let i = -ring; i <= ring; i++) {
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const at = { x: box.cx + i * step, y: box.cy + j * step };
        await page.mouse.move(at.x, at.y);
        await frames(page);
        if (expected.test((await read()) ?? "")) return at;
      }
    }
  }
  // The planes of a coordinate system are squares of a few tens of pixels in the corner of its axes,
  // which the coarse search can step over: they are looked for closely around each origin.
  const places = JSON.parse((await page.locator('[data-testid="viewport"]').getAttribute("data-datum-places")) ?? "{}");
  const origins = [[0, 0, 0], ...(places.systems ?? []).map((/** @type {{ origin: number[] }} */ system) => system.origin)];
  for (const origin of origins) {
    const centre = await screenOf(page, origin).catch(() => null);
    if (!centre) continue;
    for (let i = -6; i <= 6; i++) {
      for (let j = -6; j <= 6; j++) {
        const at = { x: centre.x + i * 5, y: centre.y + j * 5 };
        if (at.x < box.x || at.y < box.y || at.x > box.x + box.width || at.y > box.y + box.height) continue;
        await page.mouse.move(at.x, at.y);
        await frames(page);
        if (expected.test((await read()) ?? "")) return at;
      }
    }
  }
  throw new Error(`nothing matching ${expected} under the pointer anywhere in the graphics window`);
}

/**
 * @param {import("playwright").Page} page
 * @param {number} x
 * @param {number} y
 * @param {{ button?: "left" | "middle" | "right" }} [options]
 */
export async function clickAt(page, x, y, options = {}) {
  await page.mouse.move(x, y);
  await page.mouse.down(options);
  await page.mouse.up(options);
  await frames(page);
}

/**
 * Opens a sketch on the plane or face whose persistent name matches, as a user does: Sketch,
 * pick, OK.
 *
 * @param {import("playwright").Page} page
 * @param {RegExp} plane
 */
export async function sketchOn(page, plane) {
  // A click made before the engine has answered its first request is swallowed: click again until the dialog opens.
  const dialog = page.getByRole("dialog", { name: "Create Sketch" });
  await retrying(async () => {
    if (!(await dialog.isVisible())) await page.getByRole("button", { name: "Sketch", exact: true }).click();
    await dialog.waitFor({ timeout: 3000 });
  });
  const at = await hoverUntil(page, plane);
  await clickAt(page, at.x, at.y);
  await page.getByText("Select Planar Face or Plane (1)").waitFor();
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByRole("button", { name: "Finish Sketch", exact: true }).waitFor();
  await settled(page);
  return at;
}

/**
 * Turns Create Persistent Relations on, off by default, for scenarios about the relations a
 * sketch stores: relations inferred while drawing are then kept.
 *
 * @param {import("playwright").Page} page
 */
export async function persistentRelations(page) {
  const toggle = page.getByRole("button", { name: "Create Persistent Relations" });
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
}

/**
 * Types a value in the box of the dimension just placed or double-clicked.
 *
 * @param {import("playwright").Page} page
 * @param {string} value
 */
export async function typeDimension(page, value) {
  const input = page.getByLabel("Dimension value");
  await input.fill(value);
  await input.press("Enter");
  await frames(page);
}

/**
 * @param {import("playwright").Page} page
 * @param {string} name
 */
export function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}

/**
 * Unfolds the components of the DCS in the Part Navigator when they are folded.
 *
 * @param {import("playwright").Page} page
 */
export async function openDcs(page) {
  const arrow = page.getByLabel("Part Navigator").getByRole("button", { name: "Expand DCS" });
  if ((await arrow.count()) > 0) await arrow.click();
}

/**
 * Finishes the sketch and waits for the model to be back.
 *
 * @param {import("playwright").Page} page
 */
export async function finishSketch(page) {
  await button(page, "Finish Sketch").click();
  await button(page, "Sketch").waitFor();
  await settled(page);
}

/**
 * @param {boolean} condition
 * @param {string} message
 */
export function check(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * Waits until the viewport publishes a drawn preview of the given kind (a tool body is translucent over the part, a result
 * replaces it), and fails if none arrives: a dialog image without it would pass for a missing preview.
 *
 * @param {import("playwright").Page} page
 * @param {"tool" | "result"} kind
 */
export async function expectPreview(page, kind = "tool") {
  await page
    .waitForFunction((want) => document.querySelector('[data-testid="viewport"]')?.getAttribute("data-preview") === want, kind, { timeout: 10000 })
    .catch(() => {
      throw new Error(`no ${kind} preview was drawn`);
    });
  await page.waitForTimeout(200);
}

/**
 * Starts a command from the More gallery of the Feature group, or from its own button on the
 * ribbon once the command has one.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 */
export async function more(page, name) {
  const direct = page.getByRole("banner", { name: "Ribbon" }).getByRole("button", { name, exact: true });
  if ((await direct.count()) > 0) await direct.first().click();
  else {
    await button(page, "More").click();
    await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name, exact: true }).click();
  }
  await page.getByRole("dialog", { name }).waitFor();
}

/**
 * Types a value in a field of the open dialog.
 *
 * @param {import("playwright").Page} page
 * @param {string} label
 * @param {string} value
 */
export async function field(page, label, value) {
  await page.getByRole("dialog").getByLabel(label, { exact: true }).fill(value);
}

/**
 * Clicks the first place of the graphics window where the object under the pointer matches.
 *
 * @param {import("playwright").Page} page
 * @param {RegExp} what
 * @param {number} [step]
 */
export async function pick(page, what, step = 16) {
  const at = await hoverUntil(page, what, step);
  await clickAt(page, at.x, at.y);
  return at;
}

/**
 * Confirms the open dialog and waits for the feature it makes to be listed.
 *
 * @param {import("playwright").Page} page
 * @param {string} feature
 */
export async function okAndWait(page, feature) {
  await page.waitForTimeout(350);
  await button(page, "OK").click();
  await page.getByLabel("Part Navigator").getByText(feature, { exact: true }).waitFor();
  await settled(page);
}

/**
 * Shows a tab of the ribbon.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 */
export async function tab(page, name) {
  await page.getByRole("tab", { name, exact: true }).click();
}

/**
 * Times the hover at the centre of the graphics window, without and with Measure open (its edge
 * snap points on), logs both, and checks that Measure at most doubles the time of a hover, give or
 * take 10 ms: its snap reads the pick window of the hover again and casts no ray through the bodies.
 *
 * @param {import("playwright").Page} page
 * @param {string} label
 */
export async function probeMeasureHover(page, label) {
  const probe = () => page.evaluate(() => /** @type {any} */ (window).__monge3dView.probeHover(50));
  const plain = await probe();
  await tab(page, "Analysis");
  await button(page, "Measure").click();
  await page.getByRole("dialog", { name: "Measure" }).waitFor();
  const measuring = await probe();
  console.log(`  bench: ${label}, 50 hovers ${JSON.stringify(plain)}, with Measure ${JSON.stringify(measuring)}`);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Measure" }).waitFor({ state: "detached" });
  await tab(page, "Home");
  check(measuring.moves === 50 && measuring.meanMs <= 2 * plain.meanMs + 10, `a hover with Measure should take at most twice a plain one: ${JSON.stringify(plain)} then ${JSON.stringify(measuring)}`);
}

/**
 * Measures one object with the Measure command, as a user reads a length or a position: the
 * results it lists, as text. The command is closed afterwards and the Home tab shown again.
 *
 * @param {import("playwright").Page} page
 * @param {(RegExp | string)[]} what one or two objects: what to click in the graphics window, or the name of a feature to click in the Part Navigator
 * @param {string | RegExp} expected a result to wait for
 * @param {number} [step]
 */
export async function measure(page, what, expected, step = 16) {
  await tab(page, "Analysis");
  await button(page, "Measure").click();
  await page.getByRole("dialog", { name: "Measure" }).waitFor();
  for (const each of what) {
    if (typeof each === "string") await page.getByLabel("Part Navigator").getByText(each, { exact: true }).click();
    else {
      // Alt suspends the Snap Point options, which would take the end or middle of a body edge in reach for the object aimed at.
      await page.keyboard.down("Alt");
      await pick(page, each, step).finally(() => page.keyboard.up("Alt"));
    }
  }
  const results = page.getByRole("dialog", { name: "Measure" }).getByLabel("Results", { exact: true });
  await results.getByText(expected).first().waitFor({ timeout: 30000 });
  const text = await results.innerText();
  await page.keyboard.press("Escape");
  await tab(page, "Home");
  return text;
}

/**
 * The volume the Part Navigator shows for the part, as a number.
 *
 * @param {import("playwright").Page} page
 */
export async function volume(page) {
  return Number.parseFloat(await page.getByLabel("Part Navigator").getByTestId("volume").innerText());
}

/**
 * Waits for the volume of the part to come to a value, within a tolerance.
 *
 * @param {import("playwright").Page} page
 * @param {number} expected
 * @param {number} [tolerance]
 */
export async function expectVolume(page, expected, tolerance = 0.02) {
  const deadline = Date.now() + 8000;
  let found = NaN;
  while (Date.now() < deadline) {
    found = await volume(page).catch(() => NaN);
    if (Math.abs(found - expected) <= tolerance) return;
    await page.waitForTimeout(150);
  }
  throw new Error(`the volume of the part is ${found}, not ${expected}`);
}

/**
 * Types the coordinates of a Specify Point row: in the Point dialog its Coordinates type opens in
 * place of the dialog, then OK there, or in the dialog itself when that is the whole Point dialog.
 *
 * @param {import("playwright").Page} page
 * @param {string} label the label of the row, such as "Specify Point"
 * @param {(number | string | null)[]} at XC, YC, ZC; null leaves a field as it is
 * @param {import("playwright").Locator} [dialog] the dialog the row is in
 */
export async function typePoint(page, label, at, dialog = page.getByRole("dialog")) {
  const point = page.getByRole("dialog", { name: "Point", exact: true });
  const before = await point.count();
  await dialog.getByLabel(`${label} Type`, { exact: true }).selectOption("coordinates");
  await page.getByLabel(`${label} XC`, { exact: true }).first().waitFor();
  const apart = before === 0 && (await point.count()) > 0;
  const where = apart ? point : page.getByRole("dialog");
  for (const [axis, value] of [["XC", at[0]], ["YC", at[1]], ["ZC", at[2]]]) if (value !== null && value !== undefined) await where.getByLabel(`${label} ${axis}`, { exact: true }).fill(String(value));
  if (!apart) return;
  await point.getByRole("button", { name: "OK", exact: true }).click();
  await point.waitFor({ state: "hidden" });
}

/** The File tab commands held by the drop-down beside Save or Close: the arrow that opens it, and the entry's text. */
/** @type {Map<string, [string, string]>} */
const IN_DROP_DOWN = new Map([
  ["Save Work Part Only", ["More Save Commands", "Save Work Part Only"]],
  ["Save All", ["More Save Commands", "Save All"]],
  ["Save Parts", ["More Save Commands", "Save Parts…"]],
  ["Save and Close", ["More Close Commands", "Save and Close"]],
  ["Save All and Close", ["More Close Commands", "Save All and Close"]],
]);

/**
 * Starts a command of the File tab, from the drop-down that holds it when it has no button; the
 * application then shows the tab it came from again.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 */
export async function file(page, name) {
  // The scenarios written before the New dialog name its templates as the File items they were.
  if (name === "New") return newFile(page, "Model");
  if (name === "New Assembly") return newFile(page, "Assembly");
  if (name === "New Drawing") return newFile(page, "A3 - Size", "Drawing");
  await tab(page, "File");
  const held = IN_DROP_DOWN.get(name);
  if (!held) return button(page, name).click();
  await button(page, held[0]).click();
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: held[1], exact: true }).click();
}

/**
 * File > New: the tab, the template row, an optional name, OK.
 *
 * @param {import("playwright").Page} page
 * @param {string} template
 * @param {"Model" | "Drawing"} [kind]
 * @param {{ name?: string; part?: string }} [options]
 */
export async function newFile(page, template, kind = "Model", options = {}) {
  await tab(page, "File");
  await button(page, "New").click();
  const dialog = page.getByRole("dialog", { name: "New" });
  await dialog.getByRole("tab", { name: kind }).click();
  await dialog.getByRole("row").filter({ hasText: template }).first().click();
  if (options.part) await dialog.getByLabel("Part to create a drawing of").selectOption({ label: options.part });
  if (options.name) await dialog.getByRole("textbox", { name: "Name" }).fill(options.name);
  await dialog.getByRole("button", { name: "OK" }).click();
  await dialog.waitFor({ state: "detached" });
}

/**
 * Orients the view from the View tab, and comes back to the Home tab.
 *
 * @param {import("playwright").Page} page
 * @param {string} view
 */
export async function orient(page, view) {
  await tab(page, "View");
  await button(page, view).click();
  await tab(page, "Home");
}

/**
 * The part as the page last autosaved it, imported files left out; null while there is none.
 *
 * @param {import("playwright").Page} page
 * @returns {Promise<Record<string, unknown> | null>}
 */
export function autosaved(page) {
  return page.evaluate(async () => {
    // Opening a database that does not exist would create it empty, under the application.
    if (!(await window.indexedDB.databases()).some((each) => each.name === "monge3d")) return null;
    return new Promise((resolve) => {
      const opening = window.indexedDB.open("monge3d");
      opening.onerror = () => resolve(null);
      opening.onsuccess = () => {
        const db = opening.result;
        if (!db.objectStoreNames.contains("autosave")) return (db.close(), resolve(null));
        const asked = db.transaction("autosave").objectStore("autosave").get("part");
        asked.onsuccess = () => (db.close(), resolve(asked.result ? JSON.parse(asked.result.content) : null));
        asked.onerror = () => (db.close(), resolve(null));
      };
    });
  });
}

/**
 * Runs `step` again until it stops throwing, for as long as the scenario allows.
 *
 * @param {() => Promise<void>} step
 */
async function retrying(step) {
  const until = Date.now() + 30000;
  for (;;) {
    try {
      return await step();
    } catch (error) {
      if (Date.now() > until) throw error;
    }
  }
}

/**
 * Drags the open dialog by its header to the bottom left corner of the window, over the navigator,
 * so that it leaves the drawing sheet free for the picks that follow. It reopens there.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 */
export async function dialogAside(page, name) {
  const dialog = page.getByRole("dialog", { name });
  const header = await dialog.getByTestId("dialog-title").boundingBox();
  const size = await dialog.boundingBox();
  if (!header || !size) throw new Error(`the ${name} dialog is not shown`);
  const viewport = page.viewportSize() ?? { width: 1440, height: 900 };
  await page.mouse.move(header.x + 60, header.y + 10);
  await page.mouse.down();
  // Above the status line, which covers the bottom of the window.
  await page.mouse.move(60, viewport.height - size.height - 30, { steps: 5 });
  await page.mouse.up();
}
