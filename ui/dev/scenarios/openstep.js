// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

import { button, check, expectStatus, expectVolume, field, file, more, okAndWait, settled } from "./helpers.js";

/**
 * File > Open of a STEP file: the file opens in a new, unsaved part named after it (extension in any
 * case) in a tab of its own, holding the body it imports, the view fitted. A file that cannot be
 * read says why and leaves no tab behind. A file whose root product places that one part alone opens as the
 * part, not as an assembly.
 *
 * @param {import("playwright").Page} page
 * @param {(name: string) => Promise<void>} shot
 */
export default async function openstep(page, shot) {
  const navigator = page.getByLabel("Part Navigator");
  await navigator.getByText("The part is empty").waitFor();
  await settled(page);

  // An untouched new part is replaced by the file opened, and an assembly opens as one tab, named after the file.
  const tabs = page.getByRole("tablist", { name: "Open parts" });
  const rig = await readFile(new URL("../fixtures/rig.step", import.meta.url));
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "rig.step", mimeType: "model/step", buffer: rig });
  await expectStatus(page, "rig.step opened as an assembly of 3 parts placed by 8 components; 1 subassembly");
  await tabs.getByRole("tab", { name: "rig" }).waitFor();
  check((await tabs.getByRole("tab").count()) === 1, "the assembly should replace the untouched part and leave no part tab of its own");
  await shot("open-step-assembly");
  await file(page, "New");
  await tabs.getByRole("tab").nth(1).waitFor();
  await settled(page);
  await more(page, "Block");
  await field(page, "Length (XC)", "80");
  await field(page, "Width (YC)", "60");
  await field(page, "Height (ZC)", "40");
  await okAndWait(page, "Block (1)");
  await expectVolume(page, 192000);

  await file(page, "Export");
  await page.getByRole("menu", { name: "Context menu" }).getByRole("menuitem", { name: "STEP…" }).click();
  const download = page.waitForEvent("download");
  await button(page, "OK").click();
  const exported = await readFile(await (await download).path());

  check((await tabs.getByRole("tab").count()) === 2, "two parts should be open before the file");
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "bracket.STEP", mimeType: "model/step", buffer: exported });
  await tabs.getByRole("tab", { name: /bracket/ }).waitFor();
  check((await tabs.getByRole("tab").count()) === 3, "the STEP file should open in a tab of its own");
  await navigator.getByText("Body (1)", { exact: true }).waitFor();
  await expectStatus(page, "bracket.STEP imported as a body");
  await expectVolume(page, 192000);
  await settled(page);
  await shot("open-step");

  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "held.step", mimeType: "model/step", buffer: Buffer.from(placedAlone(exported.toString("utf8"))) });
  await tabs.getByRole("tab", { name: "held" }).waitFor();
  await expectStatus(page, "held.step imported as a body");
  await expectVolume(page, 192000);
  await settled(page);
  await shot("open-step-held-part");

  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "bracket.stp", mimeType: "model/step", buffer: exported });
  await tabs.getByRole("tab", { name: "bracket (2)" }).waitFor();
  check((await tabs.getByRole("tab").count()) === 5, "a second file of the same name should take a numbered tab");
  await settled(page);
  const saved = page.waitForEvent("download");
  await file(page, "Save");
  check((await saved).suggestedFilename() === "bracket (2).mprt", "Save should write the native file under the part's name");
  await page.getByRole("tab", { name: "File", exact: true }).click();
  await page.getByLabel("Part file").setInputFiles({ name: "broken.stp", mimeType: "model/step", buffer: Buffer.from("not a step file") });
  const alert = page.getByRole("alertdialog", { name: "Alert" });
  await alert.getByText("broken.stp could not be imported.").waitFor();
  check((await tabs.getByRole("tab").count()) === 5, "no tab should show behind the alert of a refused file");
  check((await tabs.getByRole("tab", { name: /broken/ }).count()) === 0, "the part made for the refused file should be gone before the alert is read");
  await shot("open-step-refused");
  await alert.getByRole("button", { name: "OK" }).click();
  check((await tabs.getByRole("tab").count()) === 5, "a refused file should leave no tab behind");
  check((await tabs.getByRole("tab", { name: /broken/ }).count()) === 0, "no tab should be named after the refused file");
}

/**
 * The STEP text of one part with a root product added that places it once, unmoved.
 *
 * @param {string} text
 */
function placedAlone(text) {
  const found = (pattern) => {
    const match = text.match(pattern);
    check(match !== null, `the exported STEP should hold ${pattern}`);
    return match[1];
  };
  const definition = found(/#(\d+)\s*=\s*PRODUCT_DEFINITION\s*\(\s*'[^']*'\s*,\s*'[^']*'\s*,\s*#\d+\s*,\s*#(\d+)/);
  const definitionContext = found(/#\d+\s*=\s*PRODUCT_DEFINITION\s*\(\s*'[^']*'\s*,\s*'[^']*'\s*,\s*#\d+\s*,\s*#(\d+)/);
  const productContext = found(/#\d+\s*=\s*PRODUCT\s*\([^;]*?\(\s*#(\d+)\s*\)\s*\)\s*;/);
  const representation = found(/SHAPE_DEFINITION_REPRESENTATION\s*\(\s*#\d+\s*,\s*#(\d+)\s*\)/);
  const context = found(new RegExp(`#${representation}\\s*=\\s*[A-Z_]+\\s*\\([^;]*,\\s*#(\\d+)\\s*\\)\\s*;`));
  let next = Math.max(...[...text.matchAll(/#(\d+)\s*=/g)].map((m) => Number(m[1]))) + 1;
  const n = () => `#${next++}`;
  const [product, formation, root, rootShape, rootRep, origin, z, x, axisRoot, axisPart, use, useShape, link, moved, placed] = Array.from({ length: 15 }, n);
  const added = [
    `${product}=PRODUCT('top','top','',(#${productContext}));`,
    `${formation}=PRODUCT_DEFINITION_FORMATION('','',${product});`,
    `${root}=PRODUCT_DEFINITION('design','',${formation},#${definitionContext});`,
    `${rootShape}=PRODUCT_DEFINITION_SHAPE('','',${root});`,
    `${origin}=CARTESIAN_POINT('',(0.,0.,0.));`,
    `${z}=DIRECTION('',(0.,0.,1.));`,
    `${x}=DIRECTION('',(1.,0.,0.));`,
    `${axisRoot}=AXIS2_PLACEMENT_3D('',${origin},${z},${x});`,
    `${axisPart}=AXIS2_PLACEMENT_3D('',${origin},${z},${x});`,
    `${rootRep}=SHAPE_REPRESENTATION('top',(${axisRoot}),#${context});`,
    `${n()}=SHAPE_DEFINITION_REPRESENTATION(${rootShape},${rootRep});`,
    `${use}=NEXT_ASSEMBLY_USAGE_OCCURRENCE('1','','',${root},#${definition},$);`,
    `${useShape}=PRODUCT_DEFINITION_SHAPE('','',${use});`,
    `${moved}=ITEM_DEFINED_TRANSFORMATION('','',${axisPart},${axisRoot});`,
    `${link}=(REPRESENTATION_RELATIONSHIP('','',#${representation},${rootRep})REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(${moved})SHAPE_REPRESENTATION_RELATIONSHIP());`,
    `${placed}=CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(${link},${useShape});`,
  ];
  const end = text.lastIndexOf("ENDSEC;");
  return `${text.slice(0, end)}${added.join("\n")}\n${text.slice(end)}`;
}
