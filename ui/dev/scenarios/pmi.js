// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab } from "./helpers.js";

/**
 * Waits until the element of the open dialog with this label reads a text.
 *
 * @param {import("playwright").Page} page
 * @param {string} label
 * @param {string | RegExp} text
 */
async function reads(page, label, text) {
  const wanted = typeof text === "string" ? { exact: text } : { source: text.source };
  await page.waitForFunction(
    ([name, want]) => {
      const read = document.querySelector(`[role="dialog"] [aria-label="${name}"]`)?.textContent?.trim() ?? "";
      return want.exact !== undefined ? read === want.exact : new RegExp(want.source).test(read);
    },
    [label, wanted],
  );
}

/**
 * PMI on a block of 40 x 25 x 20: Application > PMI adds the PMI tab and the PMI Navigator; Rapid
 * on a straight edge infers a linear dimension that reads the length of the edge, Alternate Plane
 * lays it on another plane holding the edge, the candidate planes drawn dashed, Specify Plane lays it
 * on the plane of a face, an equal bilateral tolerance is written after it, and OK keeps it in the
 * work view, listed in the navigator; Edit Annotation Plane puts it back on a candidate. Another work view does not show it;
 * Display in all Views does. Cancel and Escape close the dialog. Deleted from its shortcut menu,
 * it comes back with Undo.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pmi(page, shot) {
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
  await page.getByRole("tab", { name: "PMI", exact: true }).waitFor();
  const navigator = page.getByLabel("PMI Navigator", { exact: true });
  await navigator.getByText("Trimetric (Work)").waitFor();

  await pick(page, /^edge:/, 8);
  await button(page, "Rapid").click();
  const dialog = page.getByRole("dialog", { name: "Rapid Dimension" });
  const value = dialog.getByLabel("Measured value");
  await page.waitForFunction(() => /^(40|25|20)$/.test(document.querySelector('[aria-label="Measured value"]')?.textContent ?? ""));
  const length = (await value.innerText()).trim();
  check((await dialog.getByLabel("Inferred type").innerText()).includes("Linear"), "Rapid on a straight edge should infer a linear dimension");
  await settled(page);
  await shot("rapid-edge");

  const first = (await dialog.getByLabel("Annotation plane").innerText()).trim();
  await dialog.getByRole("button", { name: "Alternate Plane" }).click();
  await page.waitForFunction((was) => document.querySelector('[aria-label="Annotation plane"]')?.textContent?.trim() !== was, first);
  check((await value.innerText()).trim() === length, "the value should not change with the annotation plane");

  // The candidate planes are drawn dashed about the active one; Specify Plane takes the plane of the face clicked.
  await page.waitForFunction(() => Number(document.querySelector("[data-pmi-planes]")?.getAttribute("data-pmi-planes") ?? 0) >= 2);
  await dialog.getByRole("button", { name: "Specify Plane" }).click();
  await pick(page, /^face:/, 8);
  await reads(page, "Annotation plane", "Specified");
  check((await value.innerText()).trim() === length, "the value should not change on a specified plane");
  await settled(page);
  await shot("specify-plane");

  await dialog.getByLabel("Tolerance Type").selectOption("equalBilateral");
  await field(page, "Upper Tolerance", "0.05");
  await settled(page);
  await shot("alternate-plane-tolerance");
  await dialog.getByRole("button", { name: "OK" }).click();
  const row = navigator.getByRole("treeitem", { name: new RegExp(`Linear \\(1\\) \\(${length} ±0\\.05\\)`) });
  await row.waitFor();
  await settled(page);
  await shot("kept");

  // Edit Annotation Plane: the kept PMI goes back onto a candidate, its references and its value kept.
  await row.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Edit Annotation Plane" }).click();
  const planeDialog = page.getByRole("dialog", { name: "Edit Annotation Plane" });
  await reads(page, "Annotation plane", "Specified");
  await planeDialog.getByRole("button", { name: "Alternate Plane" }).click();
  await reads(page, "Annotation plane", /^\d+ of /);
  await settled(page);
  await shot("edit-annotation-plane");
  await planeDialog.getByRole("button", { name: "OK" }).click();
  await planeDialog.waitFor({ state: "detached" });
  await row.waitFor();

  await navigator.getByText("Top", { exact: true }).dblclick();
  await navigator.getByText("Top (Work)").waitFor();
  check((await row.getAttribute("title"))?.startsWith("Not shown in Top") === true, "a PMI made in Trimetric should not be shown in the Top view");
  await settled(page);
  await shot("top-work-view");
  await row.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Display in all Views" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="PMI"] [role="treeitem"]')].some((item) => item.getAttribute("title") === "Double-click: Edit"));
  await settled(page);
  await shot("all-views");

  await row.dblclick();
  const editing = page.getByRole("dialog", { name: "Linear (1)" });
  await reads(page, "Measured value", length);
  await editing.getByRole("button", { name: "Cancel" }).click();
  await editing.waitFor({ state: "detached" });
  await button(page, "Rapid").click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  await row.click({ button: "right" });
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "Delete" }).click();
  await row.waitFor({ state: "detached" });
  await page.keyboard.press("Control+z");
  await row.waitFor();
  await tab(page, "Home");
}
