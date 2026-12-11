// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, field, measure, more, okAndWait, pick, settled, tab, typePoint } from "./helpers.js";

/**
 * Specify Plane rows build their plane in place: from the type list of the row, from the Plane
 * dialog its button opens, nested in the Datum Plane dialog. Each such dialog stands in place of the
 * one it was opened from, which then only shows that it holds the object, as Trim Body does with a
 * plane through three points typed in the Point dialog. The plane built is kept in the feature,
 * not in the Part Navigator, and follows its parents when they change.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function planedialog(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  const dialog = page.getByRole("dialog");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // The Measure dialog, at its usual place, covers the part of the YZ plane that the block leaves visible: it is
  // dragged to the right edge for the pick, then back, so that the measures that follow find it where they expect.
  const measureToYZ = async (/** @type {string} */ expected) => {
    await tab(page, "Analysis");
    await button(page, "Measure").click();
    const measuring = page.getByRole("dialog", { name: "Measure" });
    await measuring.waitFor();
    await navigator.getByText("Datum Plane (2)", { exact: true }).click();
    const header = await measuring.getByTestId("dialog-title").boundingBox();
    const size = await measuring.boundingBox();
    if (!header || !size) throw new Error("the Measure dialog is not shown");
    const shift = (page.viewportSize()?.width ?? 1440) - 10 - (size.x + size.width);
    const drag = async (/** @type {number} */ from, /** @type {number} */ by) => {
      await page.mouse.move(from, header.y + 10);
      await page.mouse.down();
      await page.mouse.move(from + by, header.y + 10, { steps: 5 });
      await page.mouse.up();
    };
    await drag(header.x + 60, shift);
    await pick(page, /^datum:YZ/);
    await measuring.getByLabel("Results", { exact: true }).getByText(expected).first().waitFor({ timeout: 8000 });
    await drag(header.x + 60 + shift, -shift);
    await page.keyboard.press("Escape");
    await tab(page, "Home");
  };

  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "30");
  await field(page, "Height (ZC)", "20");
  await okAndWait(page, "Block (1)");

  // The type list of the row: a datum plane 5 from a plane built 10 from the face at X = 40.
  await button(page, "Datum Plane").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("atDistance");
  await dialog.getByLabel("Select Planar Object Type", { exact: true }).selectOption("atDistance");
  const built = page.getByRole("dialog", { name: "Plane", exact: true });
  await built.waitFor();
  await pick(page, /^face:box:1:xmax/);
  await built.getByLabel("Distance", { exact: true }).fill("10");
  await page.waitForTimeout(600);
  await shot("plane-from-type-list");
  await built.getByRole("button", { name: "OK", exact: true }).click();
  const datumPlane = page.getByRole("dialog", { name: "Datum Plane" });
  await datumPlane.waitFor();
  check((await datumPlane.getByLabel("Distance", { exact: true }).count()) === 1, "the Datum Plane dialog shows how its plane is made");
  await datumPlane.getByLabel("Distance", { exact: true }).fill("5");
  await page.waitForTimeout(600);
  await shot("plane-from-type-list-parent");
  await okAndWait(page, "Datum Plane (2)");
  await measureToYZ("55 mm");

  // The Plane dialog: the mirror plane 20 from the face at X = 40, built while the Mirror Geometry dialog steps aside.
  await more(page, "Mirror Geometry");
  await page.getByRole("dialog", { name: "Mirror Geometry" }).getByRole("button", { name: "Plane Dialog", exact: true }).click();
  const plane = page.getByRole("dialog", { name: "Plane", exact: true });
  await plane.waitFor();
  check((await page.getByRole("dialog", { name: "Mirror Geometry" }).count()) === 0, "the Mirror Geometry dialog stays shown under the Plane dialog");
  await plane.getByLabel("Specify Plane Type", { exact: true }).selectOption("atDistance");
  await pick(page, /^face:box:1:xmax/);
  await plane.getByLabel("Distance", { exact: true }).fill("20");
  await shot("plane-dialog");
  await plane.getByRole("button", { name: "OK", exact: true }).click();
  await page.getByRole("dialog", { name: "Mirror Geometry" }).waitFor();
  await okAndWait(page, "Mirror Geometry (3)");
  check((await navigator.getByText(/^Datum Plane \(/).count()) === 1, "a plane built in place shows in the Part Navigator");
  await button(page, "Fit").click();
  await settled(page);
  await shot("plane-mirrored");
  await measure(page, [/^face:box:1:xmax/, /^face:mirror:3:box:1:xmin/], "80 mm");

  // Both planes are embedded in their features: lengthening the block moves them with its face.
  await navigator.getByText("Block (1)", { exact: true }).dblclick();
  await field(page, "Length (XC)", "50");
  await okAndWait(page, "Block (1)");
  await button(page, "Fit").click();
  await settled(page);
  await measureToYZ("65 mm");
  await measure(page, [/^face:box:1:xmax/, /^face:mirror:3:box:1:xmin/], "90 mm");

  // The mirror reopens on the plane it embeds.
  await navigator.getByText("Mirror Geometry (3)", { exact: true }).dblclick();
  const mirror = page.getByRole("dialog", { name: "Mirror Geometry" });
  check((await mirror.getByLabel("Specify Plane Type", { exact: true }).inputValue()) === "atDistance", "the mirror does not reopen on its embedded plane");
  await mirror.getByText("Specify Plane (1)").waitFor();
  check((await mirror.getByLabel("Distance", { exact: true }).count()) === 0, "the Mirror Geometry dialog shows how its embedded plane is made");
  await shot("plane-reopened");
  await mirror.getByRole("button", { name: "Plane Dialog", exact: true }).click();
  await plane.waitFor();
  check((await plane.getByLabel("Distance", { exact: true }).inputValue()) === "20", "the embedded plane lost its distance");
  await plane.getByRole("button", { name: "Cancel", exact: true }).click();
  await mirror.waitFor();
  check((await mirror.getByLabel("Specify Plane Type", { exact: true }).inputValue()) === "atDistance", "Cancel of the Plane dialog changed the embedded plane");
  await page.keyboard.press("Escape");

  // The Vector dialog: the normal of a datum plane through the origin, built as the line where XY meets XZ.
  await button(page, "Datum Plane").click();
  await dialog.getByLabel("Type", { exact: true }).selectOption("pointAndDirection");
  await typePoint(page, "Specify Point", [0, 0, 0]);
  await page.getByRole("dialog", { name: "Datum Plane" }).getByRole("button", { name: "Vector Dialog", exact: true }).click();
  const vector = page.getByRole("dialog", { name: "Vector", exact: true });
  await vector.getByLabel("Specify Vector Type", { exact: true }).selectOption("intersection");
  await pick(page, /^datum:XY/, 12);
  await vector.getByText("Select Object (1)").first().waitFor();
  await pick(page, /^datum:XZ/, 12);
  await shot("vector-dialog");
  await vector.getByRole("button", { name: "OK", exact: true }).click();
  await okAndWait(page, "Datum Plane (4)");
  check((await navigator.getByText(/^Datum Axis \(/).count()) === 0, "a vector built in place shows in the Part Navigator");
  await measure(page, ["Datum Plane (4)", /^face:box:1:xmax/], "50 mm");

  // Trim Body: a plane through three points in the Plane dialog, a point typed in the Point dialog, each in place of the one before.
  await button(page, "Trim Body").click();
  const trim = page.getByRole("dialog", { name: "Trim Body" });
  await trim.getByLabel("Tool Option").selectOption("newPlane");
  await trim.getByLabel("Specify Plane Type", { exact: true }).selectOption("threePoints");
  await plane.waitFor();
  check((await trim.count()) === 0, "the Trim Body dialog should step aside for the Plane dialog");
  const pointDialog = page.getByRole("dialog", { name: "Point", exact: true });
  for (const at of [[20, 0, 0], [20, 10, 0], [20, 0, 10]]) {
    await plane.getByRole("button", { name: "Specify Point: Point Dialog" }).click();
    await pointDialog.waitFor();
    check((await plane.count()) === 0 && (await trim.count()) === 0, "the Point dialog should stand alone, in place of the Plane dialog");
    await typePoint(page, "Specify Point", at, pointDialog);
    if (at[2] === 10) await shot("trim-point-depth-3");
    await pointDialog.getByRole("button", { name: "OK", exact: true }).click();
    await plane.waitFor();
  }
  await plane.getByText("Specify Point (3)").waitFor();
  check((await plane.getByLabel("Specify Point XC", { exact: true }).count()) === 0, "the Plane dialog shows how its points are made");
  await shot("trim-plane-depth-2");
  await plane.getByRole("button", { name: "OK", exact: true }).click();
  await trim.waitFor();
  await trim.getByText("Specify Plane (1)").waitFor();
  check((await trim.getByText("Specify Point", { exact: false }).count()) === 0, "the Trim Body dialog shows the points its plane is made of");
  await shot("trim-depth-1");
  await page.keyboard.press("Escape");
  await trim.waitFor({ state: "hidden" });
  check((await navigator.locator('[data-state="failed"]').count()) === 0, "a feature failed");
}
