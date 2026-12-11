// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, more, okAndWait, orient, pick, settled, tab, typePoint } from "./helpers.js";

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
 * Radial PMI on a cylinder of diameter 20 and height 10, seen from the front: Rapid on its
 * cylindrical face infers a diameter, Ø20, on the plane of its circle; Radial with the Radial
 * method reads R10, and Alternate Plane lays it along the axis. Both are kept and listed.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function pmiradial(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Cylinder");
  await field(page, "Diameter", "20");
  await field(page, "Height", "10");
  await typePoint(page, "Specify Point", [null, null, null], page.getByRole("dialog", { name: "Cylinder" }));
  await okAndWait(page, "Cylinder (1)");
  await orient(page, "Front");
  await settled(page);
  await tab(page, "Application");
  await button(page, "PMI").click();
  const navigator = page.getByLabel("PMI Navigator", { exact: true });
  await navigator.getByText("Trimetric (Work)").waitFor();

  await button(page, "Rapid").click();
  const rapid = page.getByRole("dialog", { name: "Rapid Dimension" });
  await pick(page, /^face:/, 8);
  await reads(page, "Measured value", "Ø20");
  check((await rapid.getByLabel("Inferred type").innerText()).includes("Radial"), "Rapid on a cylindrical face should infer a radial dimension");
  await settled(page);
  await shot("rapid-diameter");
  await rapid.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: /Radial \(1\) \(Ø20\)/ }).waitFor();

  await button(page, "Radial").click();
  const radial = page.getByRole("dialog", { name: "Radial Dimension" });
  await pick(page, /^face:/, 8);
  await radial.getByLabel("Method").selectOption("radius");
  await reads(page, "Measured value", "R10");
  await radial.getByRole("button", { name: "Alternate Plane" }).click();
  await reads(page, "Annotation plane", /^2 of /);
  await reads(page, "Measured value", "R10");
  await settled(page);
  await shot("radius-along-axis");
  await radial.getByRole("button", { name: "OK" }).click();
  await navigator.getByRole("treeitem", { name: /Radial \(2\) \(R10\)/ }).waitFor();
  await orient(page, "Isometric");
  await settled(page);
  await shot("both-kept");
}
