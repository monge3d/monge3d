// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { methodLines } from "../reference";
import type { ReferenceTopic, TopicExample } from "./index";

const METHODS = ["openFile", "saveAs", "save", "usePart", "importStep", "exportStep", "exportIges", "exportStl", "exportDrawing", "exportFlatPattern"];

/** A plate 60 x 40 x 10 from the origin, a through hole of 8 at its centre. */
export const FILE_PLATE = `await part.addFeature("block", { dx: 60, dy: 40, dz: 10 });
await part.addFeature("cylinder", { point: [30, 20, -1], diameter: 8, height: 12, boolean: "subtract" });`;

export const STEP_REOPENED = `${FILE_PLATE}
const before = await part.measureBody();
await part.exportStep("plate.step");
// The user is asked first: the answer is the part opened, or { declined } when they said no.
const opened = await part.openFile("plate.step");
if (opened.declined) print(opened.declined);
else {
  const after = await part.measureBody();
  const faces = (await part.findFaces()).names.length;
  print(\`\${opened.name} (\${opened.format}): volume \${after.volume.toFixed(1)}, was \${before.volume.toFixed(1)}, \${faces} faces\`);
}`;

export const SAVED_AS_REOPENED = `${FILE_PLATE}
const first = await part.currentPart();
const saved = await part.saveAs("plate-copy");
if (saved.declined) print(saved.declined);
else {
  const copy = await part.openFile(saved.path);
  if (copy.declined) print(copy.declined);
  else {
    const reopened = await part.measureBody();
    const faces = (await part.findFaces()).names.length;
    await part.usePart(first);
    const kept = await part.measureBody();
    print(\`\${saved.path}\${saved.replaced ? " replaced" : ""}: volume \${reopened.volume.toFixed(1)} and \${kept.volume.toFixed(1)}, \${faces} faces\`);
  }
}`;

export const FILE_EXAMPLES: readonly TopicExample[] = [
  { title: "a plate exported as STEP and opened again", code: STEP_REOPENED },
  { title: "a plate saved under another name, the copy opened and compared", code: SAVED_AS_REOPENED },
];

const NOTES = [
  "Opening a file and saving under another name are asked of the user, each in a box that shows the file and its format: Yes does it, No answers { declined } and nothing changes. On No, tell the user it was not done; ask again only when they ask. Nothing in the journal deletes a file, and nothing writes over one without that Yes: the box says when Save As replaces a file.",
  "1. part.openFile(path): a name or a path relative to the work folder, as the user gave it. Monge3D parts and assemblies (.mprt) open with their history and components; STEP (.step, .stp), IGES (.igs, .iges) and STL (.stl) open as a new part of bodies without history (edit them as the topic shapes says). The document opened is shown in a window of its own and becomes the current document; part.usePart(doc) goes back to the part the run started on. A path the work folder does not hold is refused: ask the user for the name. A browser opens no file by its name: the user opens it with File > Open.",
  "2. part.saveAs(name): writes the current document as a .mprt in the work folder (.mprt is added to a bare name); the document takes that name, the file it came from stays as it was. part.save() writes the document to its own file without a question, as File > Save.",
  "3. Exports are not Save As: exportStep, exportIges, exportStl, exportDrawing (pdf, svg, dxf) and exportFlatPattern (dxf) hand the file to the user as File > Export does, without a question. saveAs of a .step, .stl, .dxf... name is refused with the export to use. part.importStep(content) adds the bodies of a STEP text to the current part instead of opening a new one.",
  "4. A batch run reaches no file: openFile and saveAs are refused there.",
];

export const topic: ReferenceTopic = {
  name: "files",
  summary: "opening parts, assemblies, STEP, IGES and STL files, Save As, and what the exports do",
  workshop: "files",
  text: () => [...NOTES, "Methods:", ...methodLines(METHODS), ...FILE_EXAMPLES.flatMap((each) => [`example, ${each.title}:`, "```js", each.code, "```"])].join("\n"),
  examples: FILE_EXAMPLES,
};
