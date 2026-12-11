// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, screenOf, settled, tab, viewportBox } from "./helpers.js";

/**
 * Where the graphics window draws the first text of a PMI, in viewport pixels; null when it is not drawn.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 * @returns {Promise<[number, number] | null>}
 */
async function drawnAt(page, name) {
  const published = await page.locator('[data-testid="viewport"]').getAttribute("data-pmi-at");
  return JSON.parse(published ?? "{}")[name] ?? null;
}

/**
 * Checks that the leader of a PMI ends on a point of the model: the tip of its arrowhead is drawn there.
 *
 * @param {import("playwright").Page} page
 * @param {string} name
 * @param {[number, number, number]} point
 */
async function endsOn(page, name, point) {
  const tip = JSON.parse((await page.locator('[data-testid="viewport"]').getAttribute("data-pmi-tip")) ?? "{}")[name];
  if (!tip) throw new Error(`${name} should be drawn with its leader`);
  const box = await viewportBox(page);
  const at = await screenOf(page, point);
  check(Math.hypot(box.x + tip[0] - at.x, box.y + tip[1] - at.y) < 4, `the leader of ${name} should end on ${JSON.stringify(point)}, drawn at ${JSON.stringify(at)}, not at ${JSON.stringify(tip)}`);
}

/**
 * Notes and surface finish symbols on a block of 40 x 25 x 20. Seen from the front, a two-line note
 * without leader follows the cursor and a click off the model places it; a label is put on a leader
 * to the front face, ending on its middle from any view; a general note is made Parallel to Screen. From the top the first note, whose plane is
 * then seen edge-on, is not drawn while the one Parallel to Screen still faces the viewer, and is
 * dragged and the drag undone. A surface finish symbol goes on a leader to a face with its Ra and
 * lay, another stands on a face; the first is edited from the PMI Navigator and the edit undone, and
 * the label is deleted and the deletion undone.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pminote(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "25");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");
  await orient(page, "Front");
  await settled(page);
  await tab(page, "Application");
  await button(page, "PMI").click();
  const navigator = page.getByLabel("PMI Navigator", { exact: true });
  await navigator.getByText("Trimetric (Work)").waitFor();

  await tab(page, "PMI");
  await button(page, "Note").click();
  const note = page.getByRole("dialog", { name: "Note" });
  check(!(await note.getByRole("button", { name: "OK" }).isEnabled()), "a note without text should not be ready");
  await note.getByLabel("Note text").fill("DEBURR ALL EDGES\nBREAK SHARP CORNERS");
  await note.getByLabel("Annotation plane").waitFor();
  const box = await viewportBox(page);
  const target = { x: box.x + box.width * 0.8, y: box.y + box.height * 0.2 };
  await page.mouse.move(target.x + 40, target.y + 30);
  await page.mouse.move(target.x, target.y, { steps: 4 });
  await settled(page);
  await shot("note-following-cursor");
  await page.mouse.down();
  await page.mouse.up();
  const first = navigator.getByRole("treeitem", { name: "Note (1) (DEBURR ALL EDGES ...)" });
  await first.waitFor();
  check(await note.isVisible(), "the dialog should stay open for the next note once a click has placed one");
  await note.getByRole("button", { name: "Cancel" }).click();
  await note.waitFor({ state: "detached" });
  await settled(page);
  const placed = await drawnAt(page, "Note (1)");
  if (!placed) throw new Error("the note placed should be drawn");
  // The note hangs from its corner at the click: its middle lies to the right of the click, on the same height.
  const [dx, dy] = [placed[0] - (target.x - box.x), placed[1] - (target.y - box.y)];
  check(dx > 0 && dx < 400 && Math.abs(dy) < 150, `the note should be placed where it was clicked, not at ${JSON.stringify(placed)}`);

  await tab(page, "PMI");
  await button(page, "Note").click();
  await note.getByLabel("Note text").fill("FRONT FACE");
  await pick(page, /^face:/, 8);
  await note.getByText("Leader To").waitFor();
  await note.getByRole("button", { name: "Remove Leader" }).waitFor();
  await settled(page);
  await shot("label-on-leader");
  await note.getByRole("button", { name: "OK" }).click();
  const label = navigator.getByRole("treeitem", { name: "Note (2) (FRONT FACE)" });
  await label.waitFor();
  await settled(page);
  // The face picked from the front is the front face of the block, y = 0.
  await endsOn(page, "Note (2)", [20, 0, 10]);

  await tab(page, "PMI");
  await button(page, "Note").click();
  await note.getByLabel("Note text").fill("GENERAL TOLERANCES ISO 2768-m");
  await note.getByLabel("Parallel to Screen").check();
  await note.getByText("1 of 1").waitFor();
  await note.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: "Note (3) (GENERAL TOLERANCES ISO 2768-m)" }).waitFor();
  await settled(page);
  await shot("notes-front");

  await orient(page, "Top");
  await settled(page);
  check((await drawnAt(page, "Note (1)")) === null, "a note whose plane is seen edge-on should not be drawn");
  const facing = await drawnAt(page, "Note (3)");
  if (!facing) throw new Error("a note Parallel to Screen should be drawn from any side");
  await shot("parallel-to-screen-top");
  const [fx, fy] = [box.x + facing[0], box.y + facing[1]];
  await page.mouse.move(fx, fy);
  await page.mouse.down();
  await page.mouse.move(fx + 40, fy + 30, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(([x, y]) => {
    const at = JSON.parse(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-pmi-at") ?? "{}")["Note (3)"];
    return Boolean(at) && Math.hypot(at[0] - x, at[1] - y) > 25;
  }, facing);
  await settled(page);
  await shot("parallel-to-screen-dragged");
  await page.keyboard.press("Control+z");
  await page.waitForFunction(([x, y]) => {
    const at = JSON.parse(document.querySelector('[data-testid="viewport"]')?.getAttribute("data-pmi-at") ?? "{}")["Note (3)"];
    return Boolean(at) && Math.hypot(at[0] - x, at[1] - y) <= 6;
  }, facing);

  await orient(page, "Isometric");
  await settled(page);
  check((await drawnAt(page, "Note (3)")) !== null, "the note Parallel to Screen should still be drawn in the isometric view");
  await endsOn(page, "Note (2)", [20, 0, 10]);
  await tab(page, "PMI");
  await button(page, "Surface Finish Symbol").click();
  const finish = page.getByRole("dialog", { name: "Surface Finish Symbol" });
  await pick(page, /^face:/, 8);
  await finish.getByLabel("Ra (µm)").fill("1.6");
  await finish.getByLabel("Lay Direction").selectOption("parallel");
  await finish.getByLabel("Annotation plane").waitFor();
  await settled(page);
  await shot("surface-finish-on-leader");
  await finish.getByRole("button", { name: "OK" }).click();
  const leadered = navigator.getByRole("treeitem", { name: "Surface Finish Symbol (1) (Ra 1.6)" });
  await leadered.waitFor();

  await tab(page, "PMI");
  await button(page, "Surface Finish Symbol").click();
  await finish.getByLabel("Leader Type").selectOption("none");
  await pick(page, /^face:/, 8);
  await finish.getByLabel("Annotation plane").waitFor();
  await settled(page);
  await shot("surface-finish-standing");
  await finish.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: "Surface Finish Symbol (2) (Ra 3.2)" }).waitFor();

  await leadered.dblclick();
  const editing = page.getByRole("dialog", { name: "Surface Finish Symbol (1)" });
  check((await editing.getByLabel("Ra (µm)").inputValue()) === "1.6", "the symbol edited should show its Ra");
  check((await editing.getByLabel("Lay Direction").inputValue()) === "parallel", "the symbol edited should show its lay");
  await editing.getByLabel("Ra (µm)").fill("0.8");
  await settled(page);
  await editing.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: "Surface Finish Symbol (1) (Ra 0.8)" }).waitFor();
  await settled(page);
  await shot("all-isometric");
  await page.keyboard.press("Control+z");
  await leadered.waitFor();

  await label.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await label.waitFor({ state: "detached" });
  await page.keyboard.press("Control+z");
  await label.waitFor();
  await tab(page, "Home");
}
