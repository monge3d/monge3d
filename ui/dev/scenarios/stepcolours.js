// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { check, expectStatus, settled } from "./helpers.js";

/** A style that gives `item` the colour `rgb`, as the entities of a STEP file write it, numbered from `first`. */
function styled(first, item, rgb) {
  return [
    `#${first} = COLOUR_RGB('',${rgb.join(",")});`,
    `#${first + 1} = FILL_AREA_STYLE_COLOUR('',#${first});`,
    `#${first + 2} = FILL_AREA_STYLE('',(#${first + 1}));`,
    `#${first + 3} = SURFACE_STYLE_FILL_AREA(#${first + 2});`,
    `#${first + 4} = SURFACE_SIDE_STYLE('',(#${first + 3}));`,
    `#${first + 5} = SURFACE_STYLE_USAGE(.BOTH.,#${first + 4});`,
    `#${first + 6} = PRESENTATION_STYLE_ASSIGNMENT((#${first + 5}));`,
    `#${first + 7} = STYLED_ITEM('color',(#${first + 6}),#${item});`,
    // A reader takes the styled items a presentation lists; #711 is the context of the plate's representation.
    `#${first + 8} = MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(#${first + 7}),#711);`,
  ].join("\n");
}

/**
 * The colours a STEP file gives are kept: the rig of the assembly fixture, whose solids are blue and
 * yellow, with a red face added to its base plate, opens with the plate blue and that face red, in the
 * assembly (the parts drawn from their facets) and again after a reload.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function stepcolours(page, shot) {
  await page.getByLabel("Part Navigator").getByText("The part is empty").waitFor();
  await settled(page);
  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url), "utf8");
  // The style goes at the end of the DATA section: the first ENDSEC closes the HEADER, whose entities are not read.
  const end = rig.lastIndexOf("\nENDSEC;");
  const text = `${rig.slice(0, end)}\n${styled(9001, 47, [1, 0, 0])}${rig.slice(end)}`;
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("STEP file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: Buffer.from(text) });
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await page.getByRole("tablist", { name: "Open parts" }).getByRole("tab", { name: /rig/ }).waitFor();
  await settled(page);
  const viewport = page.locator('[data-testid="viewport"]');
  const looks = async () => (await viewport.getAttribute("data-component-looks")) ?? "";
  check((await looks()).includes("Imported FF0000"), `the red face of the plate should be drawn with its imported colour, the looks are "${await looks()}"`);
  await shot("step-colours");

  await page.reload();
  await page.getByRole("tab", { name: "Assembly Navigator" }).click();
  await page.getByRole("tree", { name: "Components" }).getByRole("treeitem").filter({ hasText: "spacer" }).waitFor();
  await settled(page);
  check((await looks()).includes("Imported FF0000"), `the red face should still be drawn after a reload, the looks are "${await looks()}"`);
  await shot("step-colours-reloaded");

  // A spacer made the work part: the plate is dimmed with its colours blended, not replaced, and gets them back exactly.
  const tree = page.getByRole("tree", { name: "Components" });
  const dimmed = async () => Number((await viewport.getAttribute("data-dimmed-components")) ?? "0");
  const before = await looks();
  await tree.getByRole("treeitem").filter({ hasText: "spacer" }).first().dblclick();
  await expectStatus(page, /is the work part$/);
  await settled(page);
  check((await dimmed()) > 0, "the rest of the assembly should be dimmed");
  check(/dim [^|]*Imported FF0000/.test(await looks()), `the dimmed plate should keep its imported colours, blended, the looks are "${await looks()}"`);
  await shot("step-colours-work-part");
  await page.getByTestId("assembly-root").dblclick();
  await expectStatus(page, "The assembly is the work part");
  await settled(page);
  check((await dimmed()) === 0, "nothing is dimmed once the assembly is the work part");
  check((await looks()) === before, `the colours should come back as they were: "${before}", now "${await looks()}"`);
  await shot("step-colours-work-part-reset");

  // Emphasize Work Part off, from the View tab: the spacer as the work part leaves every colour as it is.
  await page.getByRole("tab", { name: "View", exact: true }).click();
  await page.getByRole("button", { name: "Emphasize Work Part" }).click();
  await tree.getByRole("treeitem").filter({ hasText: "spacer" }).first().dblclick();
  await expectStatus(page, /is the work part$/);
  await settled(page);
  check((await dimmed()) === 0 && (await looks()) === before, `without the emphasis nothing is dimmed, the looks are "${await looks()}"`);
  await page.getByRole("button", { name: "Emphasize Work Part" }).click();
  await settled(page);
  check((await dimmed()) > 0, "the emphasis is back");
  await shot("step-colours-emphasis-toggled");
}
