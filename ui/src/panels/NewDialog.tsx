// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";

import * as assembly from "../app/assembly";
import * as app from "../app/controller";
import { defaultFileName, defaultTemplate, drawableParts, templatesOf, validFileName, type NewFileTab, type NewFileTemplate } from "../app/newFile";
import { store, useApp } from "../app/store";
import * as drawings from "../drawing/drawing";
import { SHEET_SIZES, previewFrame } from "../drawing/sheet";
import { Block, Choice, Dialog, DialogButtons, Field, INPUT, Problem } from "./Dialog";
import { Icon } from "./icons";
import { UNIT_CHOICES, type Units } from "../app/units";
import { t, tm } from "../i18n/i18n";

const TABS: [NewFileTab, string][] = [
  ["model", "Model"],
  ["drawing", "Drawing"],
];

/** The template drawn small: the sheet with its border and title block, or the datum CSYS of a new model. */
function Preview({ template }: { template: NewFileTemplate }) {
  if (template.sheet) {
    const [short, long] = SHEET_SIZES[template.sheet.size];
    const [width, height] = template.sheet.orientation === "landscape" ? [long, short] : [short, long];
    const { border, titleBlock } = previewFrame(width, height);
    const thin = width / 300;
    return (
      <svg aria-label={`Preview of ${template.name}`} viewBox={`${-thin * 6} ${-thin * 6} ${width + thin * 12} ${height + thin * 12}`} className="h-36 w-full">
        <rect width={width} height={height} fill="white" stroke="#888" strokeWidth={thin} />
        <rect x={border.x} y={height - border.y - border.height} width={border.width} height={border.height} fill="none" stroke="black" strokeWidth={thin * 2.5} />
        <rect x={titleBlock.x} y={height - titleBlock.y - titleBlock.height} width={titleBlock.width} height={titleBlock.height} fill="none" stroke="black" strokeWidth={thin * 1.5} />
        <text x={width / 2} y={height / 2} textAnchor="middle" dominantBaseline="middle" fontSize={height / 8} fill="#999">
          {template.sheet.size}
        </text>
      </svg>
    );
  }
  if (template.id === "assembly") {
    return (
      <div aria-label={`Preview of ${template.name}`} className="flex h-36 items-center justify-center text-[var(--text-dim)]">
        <Icon name="assembly" size={72} />
      </div>
    );
  }
  return (
    <svg aria-label={`Preview of ${template.name}`} viewBox="-60 -60 120 120" className="h-36 w-full">
      <line x1={0} y1={0} x2={45} y2={20} stroke="#d33" strokeWidth={3} />
      <line x1={0} y1={0} x2={-40} y2={22} stroke="#2a2" strokeWidth={3} />
      <line x1={0} y1={0} x2={0} y2={-48} stroke="#36c" strokeWidth={3} />
      <circle r={5} fill="#c9a227" />
      <text x={50} y={26} fontSize={11} fill="#d33">X</text>
      <text x={-52} y={30} fontSize={11} fill="#2a2">Y</text>
      <text x={5} y={-48} fontSize={11} fill="#36c">Z</text>
    </svg>
  );
}

/** New dialog: tabs of templates, a preview and the properties of the one selected, the name of the new file, and for a drawing the part it shows. */
function NewDialogBody({ initialTab, initialPart }: { initialTab: NewFileTab; initialPart: number | null }) {
  const openParts = useApp("openParts");
  const displayed = useApp("doc");
  const [tab, setTab] = useState(initialTab);
  const [template, setTemplate] = useState(() => defaultTemplate(initialTab));
  const parts = drawableParts(openParts, drawings.isDrawingDoc, initialPart ?? displayed);
  const [part, setPart] = useState<number | null>(() => parts[0]?.doc ?? null);
  const master = parts.find((each) => each.doc === part) ?? null;
  const taken = openParts.map((each) => each.name);
  const [typed, setTyped] = useState<string | null>(null);
  const [units, setUnits] = useState<Units>("mm");
  const unitsName = tab === "drawing" ? "Those of the part" : (UNIT_CHOICES.find(([key]) => key === units)?.[1] ?? "Millimeters");
  const name = typed ?? defaultFileName(template, master?.name ?? null, taken);
  const clash = taken.includes(name.trim());
  const problem = !validFileName(name) ? "Invalid name" : clash ? "Name in use" : template.tab === "drawing" && !master ? "No part to draw" : "";

  const choose = (next: NewFileTab) => {
    setTab(next);
    setTemplate(defaultTemplate(next));
    setTyped(null);
  };
  const create = () => {
    if (problem) return;
    const fileName = name.trim();
    app.closeNewFile();
    app.leaveFileTab();
    if (template.sheet && master) drawings.newDrawing(master.doc, fileName, { size: template.sheet.size, orientation: template.sheet.orientation });
    else if (template.id === "assembly") {
      store.set({ tab: "home" });
      assembly.newAssembly(fileName, units);
    } else app.newPart(fileName, units, template.id === "sheetMetal");
  };

  return (
    <Dialog title="New" modal width={720} at={{ left: 0, top: 40 }} onClose={app.closeNewFile} onSubmit={create} footer={<DialogButtons complete={problem === ""} onOk={create} onCancel={app.closeNewFile} />}>
      <div role="tablist" aria-label="New file types" className="flex gap-0.5 border-b border-[var(--border)] px-1">
        {TABS.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-label={label} aria-selected={tab === value} onClick={() => choose(value)} className={`rounded-t-[var(--radius-button)] px-3 py-0.5 text-[13px] ${tab === value ? "bg-[var(--active)] font-medium" : "text-[var(--text-dim)] hover:bg-[var(--hover)]"}`}>
            {t(label)}
          </button>
        ))}
      </div>
      <div className="flex gap-1">
        <div className="min-w-0 flex-1">
          <Block title="Templates">
            {tab !== "drawing" && (
              <Field label="Units">
                <Choice label="Units" value={units} options={UNIT_CHOICES} onChange={(next) => setUnits(next as Units)} />
              </Field>
            )}
            {tab === "drawing" && (
              <Field label="Relationship">
                <select aria-label="Relationship" value="reference" onChange={() => undefined} className={`${INPUT} w-52`}>
                  <option value="reference">{t("Reference Existing Part")}</option>
                </select>
              </Field>
            )}
            <table aria-label="Templates" className="w-full border-collapse text-left text-[13px]">
              <thead className="text-xs text-[var(--text-dim)]">
                <tr>
                  <th className="px-1.5 font-normal">{t("Name")}</th>
                  <th className="px-1.5 font-normal">{t("Type")}</th>
                  <th className="px-1.5 font-normal">{t("Units")}</th>
                  <th className="px-1.5 font-normal">{t("Relationship")}</th>
                </tr>
              </thead>
              <tbody>
                {templatesOf(tab).map((each) => (
                  <tr
                    key={each.id}
                    aria-selected={each.id === template.id}
                    onClick={() => setTemplate(each)}
                    onDoubleClick={() => (setTemplate(each), each === template && create())}
                    className={`cursor-default ${each.id === template.id ? "bg-[var(--active)]" : "hover:bg-[var(--hover)]"}`}
                  >
                    <td className="px-1.5 py-0.5">{t(each.name)}</td>
                    <td className="px-1.5">{t(each.type)}</td>
                    <td className="px-1.5">{t(unitsName)}</td>
                    <td className="px-1.5">{t(each.relationship)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Block>
        </div>
        <div className="w-60 shrink-0">
          <Block title="Preview">
            <Preview template={template} />
          </Block>
          <Block title="Properties">
            <dl aria-label="Properties" className="grid grid-cols-[auto_1fr] gap-x-2 px-1.5 text-xs">
              <dt className="text-[var(--text-dim)]">{t("Name")}</dt>
              <dd>{t(template.name)}</dd>
              <dt className="text-[var(--text-dim)]">{t("Type")}</dt>
              <dd>{t(template.type)}</dd>
              <dt className="text-[var(--text-dim)]">{t("Units")}</dt>
              <dd>{t(unitsName)}</dd>
              <dt className="text-[var(--text-dim)]">{t("Description")}</dt>
              <dd>{tm(template.description)}</dd>
            </dl>
          </Block>
        </div>
      </div>
      <Block title="New File Name">
        <Field label="Name">
          <span className="flex items-center gap-1">
            <input aria-label="Name" value={name} onChange={(event) => setTyped(event.target.value)} className={`${INPUT} w-56`} />
            <span className="text-xs text-[var(--text-dim)]">{t(".mprt")}</span>
          </span>
        </Field>
      </Block>
      {tab === "drawing" && (
        <Block title="Part to create a drawing of">
          <Field label="Name">
            <select aria-label="Part to create a drawing of" value={part ?? ""} disabled={parts.length === 0} onChange={(event) => setPart(Number(event.target.value))} className={`${INPUT} w-56`}>
              {parts.map((each) => (
                <option key={each.doc} value={each.doc}>
                  {each.name}
                </option>
              ))}
            </select>
          </Field>
        </Block>
      )}
      {problem && <Problem text={problem} />}
      <button type="submit" hidden />
    </Dialog>
  );
}

export function NewDialog() {
  const request = useApp("newFile");
  if (!request) return null;
  return <NewDialogBody key={`${request.tab}:${request.part}`} initialTab={request.tab} initialPart={request.part} />;
}
