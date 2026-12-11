// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { button, check, clickAt, cue, expectStatus, expectVolume, field, frames, more, okAndWait, screenOf, settled, sketchOn, status, viewportBox } from "./helpers.js";

/**
 * Sketch commands of the second lot of options, on the top of a block 40 x 60 x 40. Intersection
 * Point takes a vertical edge, which meets the plane at its top end; Intersection Curve a side face,
 * cut along its top edge. Derived Lines offsets a line by a typed distance, Alternate Solution then
 * takes the copy to the other side, and two lines give their mid line and their bisector. Pattern
 * Curve spreads a line over a span in two directions. Auto Constrain stores the relations a line
 * drawn slightly off horizontal shows within its tolerances.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function sketchderived(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "40");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await settled(page);
  await expectVolume(page, 96000, 1);

  await sketchOn(page, /^face:box:1:zmax/);
  const said = async (/** @type {RegExp} */ text) => text.test(`${await status(page)} ${await cue(page)}`);
  const settle = async () => {
    await frames(page);
    await page.waitForTimeout(300);
  };

  // Seen from aside, the vertical edges and the side faces can be picked.
  await page.keyboard.press("Home");
  await settled(page);
  await button(page, "Intersection Point").click();
  await page.getByRole("dialog", { name: "Intersection Point" }).waitFor();
  const edge = await screenOf(page, [40, 0, 20]);
  await clickAt(page, edge.x, edge.y);
  await expectStatus(page, "1 intersection point made");
  await shot("intersection-point");

  await button(page, "Intersection Curve").click();
  await page.getByRole("dialog", { name: "Intersection Curve" }).waitFor();
  const face = await screenOf(page, [20, 0, 20]);
  await clickAt(page, face.x, face.y);
  await expectStatus(page, "1 intersection curve made");
  await shot("intersection-curve");
  await page.keyboard.press("Escape");
  await button(page, "Orient to Sketch").click();
  await settled(page);

  const { cx, cy } = await viewportBox(page);
  const at = (/** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([cx + x, cy - y]);
  const click = (/** @type {number} */ x, /** @type {number} */ y) => clickAt(page, ...at(x, y));
  const line = async (/** @type {[number, number]} */ from, /** @type {[number, number]} */ to) => {
    await button(page, "Line").click();
    await click(...from);
    await click(...to);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settle();
  };

  // Derived Lines: an offset typed, then its alternate solution on the other side.
  await line([-260, -150], [-60, -150]);
  await line([-260, -230], [-60, -230]);
  await button(page, "Derived Lines").click();
  const derived = page.getByRole("dialog", { name: "Derived Lines" });
  await derived.waitFor();
  await derived.getByLabel("Offset").fill("15");
  await click(-160, -150);
  await page.mouse.move(...at(-160, -100));
  await settle();
  await shot("derived-offset-preview");
  await click(-160, -100);
  await settle();
  await shot("derived-offset");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await button(page, "Alternate Solution").click();
  await settle();
  check(await said(/Alternate solution/), "Alternate Solution should take the offset line to the other side");
  await shot("alternate-solution");

  // The mid line of the two parallel lines, then the bisector of two lines at an angle.
  await button(page, "Derived Lines").click();
  await derived.getByLabel("Offset").fill("");
  await click(-160, -150);
  await click(-160, -230);
  await settle();
  await line([40, -230], [240, -230]);
  await line([40, -220], [140, -60]);
  await button(page, "Derived Lines").click();
  await click(140, -230);
  await click(90, -140);
  await settle();
  await shot("derived-mid-bisector");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Pattern Curve: three over a span along X, twice along Y.
  await line([40, 40], [100, 40]);
  await click(70, 40);
  await button(page, "Pattern Curve").click();
  const pattern = page.getByRole("dialog", { name: "Pattern Curve" });
  await pattern.waitFor();
  await pattern.getByLabel("Spacing").selectOption("span");
  await pattern.getByLabel("Count", { exact: true }).fill("3");
  await pattern.getByLabel("Span", { exact: true }).fill("40");
  await pattern.getByLabel("Use Direction 2").check();
  await pattern.getByLabel("Count 2", { exact: true }).fill("2");
  await pattern.getByLabel("Span 2", { exact: true }).fill("20");
  await settle();
  await pattern.getByText(/Select Linear Object of Direction 2/).waitFor();
  await shot("pattern-two-directions-dialog");
  await page.keyboard.press("Escape");
  await settle();

  // Auto Constrain: a line drawn a little off horizontal is made horizontal.
  await line([-260, 120], [-60, 124]);
  await click(-160, 122);
  await button(page, "Auto Constrain").click();
  const auto = page.getByRole("dialog", { name: "Auto Constrain" });
  await auto.waitFor();
  await auto.getByText("Select Curves to Constrain (1)").waitFor();
  await auto.getByLabel("Angle Tolerance").fill("3");
  await shot("auto-constrain-dialog");
  await auto.getByRole("button", { name: "OK", exact: true }).click();
  await settle();
  check(await said(/relations? created/), "Auto Constrain should say how many relations it made");
  await shot("auto-constrained");

  // Import DXF: a square on layer OUTLINE and a line on layer NOTES, in millimetres.
  const entity = (/** @type {string} */ layer, /** @type {number[]} */ [x1, y1, x2, y2]) => ["0", "LINE", "8", layer, "10", x1, "20", y1, "30", 0, "11", x2, "21", y2, "31", 0];
  const dxf = [
    "0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", 4, "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES",
    ...entity("OUTLINE", [0, 0, 40, 0]), ...entity("OUTLINE", [40, 0, 40, 40]), ...entity("OUTLINE", [40, 40, 0, 40]), ...entity("OUTLINE", [0, 40, 0, 0]),
    ...entity("NOTES", [0, 50, 40, 50]),
    "0", "ENDSEC", "0", "EOF",
  ].join("\n");
  await button(page, "Import DXF").click();
  await page.getByLabel("DXF file").setInputFiles({ name: "square.dxf", mimeType: "image/vnd.dxf", buffer: Buffer.from(dxf) });
  await page.getByRole("dialog", { name: "Import DXF" }).getByText("OUTLINE (4)").waitFor();
  await shot("import-dxf-dialog");
}
