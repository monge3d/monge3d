// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";

import * as app from "../app/controller";
import * as classes from "../app/classSelection";
import { searchesComponents } from "../app/classSelectionModel";
import { CLASS_TYPES, colorHex, CRITERIA_OF, CRITERION_LABELS, emptyQuery, hexColor, nameMatcher, newCriterion, parseLayers, STATE_LABELS, STATES_OF, type AttributeOp, type Candidate, type ClassQuery, type ClassType, type Criterion, type CriterionKind, type CurveType, type NameMode, type ObjectState, type SurfaceType } from "../app/classSelectionModel";
import { useApp } from "../app/store";
import { Block, BUTTON_PRIMARY, BUTTON_SECONDARY, Check, Choice, Dialog, Field, INPUT } from "./Dialog";
import { Icon } from "./icons";
import { t } from "../i18n/i18n";

const NAME_MODES: [NameMode, string][] = [["contains", "Contains"], ["begins", "Begins With"], ["exactly", "Exactly"], ["wildcard", "Wildcard (* ?)"], ["regex", "Regular Expression"]];
const OPS: [AttributeOp, string][] = [["exists", "Exists"], ["=", "="], ["!=", "≠"], ["contains", "Contains"], ["<", "<"], ["<=", "≤"], [">", ">"], [">=", "≥"]];
const SURFACES: [SurfaceType, string][] = [["plane", "Planar"], ["cylinder", "Cylindrical"], ["cone", "Conical"], ["sphere", "Spherical"], ["torus", "Toroidal"], ["other", "Other"]];
const CURVES: [CurveType, string][] = [["line", "Linear"], ["circle", "Circular"], ["other", "Other"]];
const SMALL = `${INPUT} h-6 min-w-0 px-1 text-xs`;

function numberOrNull(text: string): number | null {
  return text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text);
}

function CriterionEditor({ criterion, type, onChange }: { criterion: Criterion; type: ClassType; onChange(next: Criterion): void }) {
  switch (criterion.kind) {
    case "name": {
      const bad = criterion.text !== "" && nameMatcher(criterion.mode, criterion.text) === null;
      return (
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          <select aria-label="Name Match" value={criterion.mode} onChange={(event) => onChange({ ...criterion, mode: event.target.value as NameMode })} className={`${SMALL} w-28`}>
            {NAME_MODES.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select>
          <input aria-label="Name Text" value={criterion.text} placeholder={t("name")} onChange={(event) => onChange({ ...criterion, text: event.target.value })} className={`${SMALL} w-24 flex-1 ${bad ? "border-[var(--error)]" : ""}`} />
          <label className="flex items-center gap-1 text-xs text-[var(--muted)]">
            <input type="checkbox" aria-label="Match Case" checked={criterion.matchCase ?? false} onChange={(event) => onChange({ ...criterion, matchCase: event.target.checked })} className="accent-[var(--copper)]" />
            {t("Aa")}
          </label>
        </span>
      );
    }
    case "attribute":
      return (
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <input aria-label="Attribute Name" value={criterion.name} placeholder={t("attribute")} onChange={(event) => onChange({ ...criterion, name: event.target.value })} className={`${SMALL} w-20 flex-1`} />
          <select aria-label="Attribute Test" value={criterion.op} onChange={(event) => onChange({ ...criterion, op: event.target.value as AttributeOp })} className={`${SMALL} w-16`}>
            {OPS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select>
          {criterion.op !== "exists" && <input aria-label="Attribute Value" value={criterion.value} placeholder={t("value")} onChange={(event) => onChange({ ...criterion, value: event.target.value })} className={`${SMALL} w-16 flex-1`} />}
        </span>
      );
    case "color":
      return (
        <span className="flex flex-1 items-center gap-1 text-xs text-[var(--muted)]">
          <input type="color" aria-label="Color Value" value={colorHex(criterion.rgb)} onChange={(event) => onChange({ ...criterion, rgb: hexColor(event.target.value) ?? criterion.rgb })} className="h-6 w-8 rounded-[var(--radius-field)] bg-transparent" />
          <select aria-label="Color Match" value={criterion.tolerance === 0 ? "0" : String(criterion.tolerance)} onChange={(event) => onChange({ ...criterion, tolerance: Number(event.target.value) })} className={`${SMALL} w-24`}>
            <option value="0">{t("Equal")}</option>
            <option value="0.05">{t("Close")}</option>
            <option value="0.15">{t("Similar")}</option>
          </select>
        </span>
      );
    case "layer":
      return <input aria-label="Layers" value={criterion.layers} placeholder="1, 5-10" onChange={(event) => onChange({ ...criterion, layers: event.target.value })} className={`${SMALL} flex-1 ${criterion.layers !== "" && parseLayers(criterion.layers) === null ? "border-[var(--error)]" : ""}`} />;
    case "material":
      return <input aria-label="Material Name" value={criterion.name} placeholder={t("material")} onChange={(event) => onChange({ ...criterion, name: event.target.value })} className={`${SMALL} flex-1`} />;
    case "state":
      return (
        <select aria-label="State Value" value={criterion.state} onChange={(event) => onChange({ ...criterion, state: event.target.value as ObjectState })} className={`${SMALL} flex-1`}>
          {STATES_OF[type].map((state) => <option key={state} value={state}>{t(STATE_LABELS[state])}</option>)}
        </select>
      );
    case "surface":
    case "curve": {
      const options = (criterion.kind === "surface" ? SURFACES : CURVES) as [string, string][];
      const held = criterion.types as string[];
      return (
        <span className="flex flex-1 flex-wrap gap-x-2 text-xs text-[var(--muted)]">
          {options.map(([value, label]) => (
            <label key={value} className="flex items-center gap-1">
              <input type="checkbox" aria-label={label} checked={held.includes(value)} onChange={(event) => onChange({ ...criterion, types: (event.target.checked ? [...held, value] : held.filter((each) => each !== value)) as never })} className="accent-[var(--copper)]" />
              {t(label)}
            </label>
          ))}
        </span>
      );
    }
    case "radius":
      return (
        <span className="flex flex-1 items-center gap-1 text-xs text-[var(--muted)]">
          <input aria-label="Radius From" value={criterion.min ?? ""} placeholder={t("from")} onChange={(event) => onChange({ ...criterion, min: numberOrNull(event.target.value) })} className={`${SMALL} w-14 text-right`} />
          {t("to")}
          <input aria-label="Radius To" value={criterion.max ?? ""} placeholder={t("to")} onChange={(event) => onChange({ ...criterion, max: numberOrNull(event.target.value) })} className={`${SMALL} w-14 text-right`} />
          {t("mm")}
        </span>
      );
  }
}

/** Advanced Selection: objects of one type found by criteria, then selected, added, removed or inverted. */
export function ClassSelection() {
  const assembly = useApp("assembly");
  const document = useApp("document");
  const names = useApp("names");
  const selection = useApp("selection");
  useApp("bodyDisplay");
  const [query, setQuery] = useState<ClassQuery>(classes.presetQuery);
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sets, setSets] = useState(classes.savedQueries);
  const [setName, setSetName] = useState("");
  const [chosenSet, setChosenSet] = useState<string | null>(null);
  const [setNameText, setSetNameText] = useState("");
  const [chainRule, setChainRule] = useState<"tangent" | "connected">("tangent");
  const change = (next: ClassQuery) => {
    classes.keepQuery(next);
    setQuery(next);
  };
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      classes
        .findObjects(query)
        .then((result) => current && (setFound(result), setProblem(null)))
        .catch((error: unknown) => current && (setFound(null), setProblem(error instanceof Error ? error.message : String(error))));
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, assembly, document, names]);

  const types = CLASS_TYPES.filter(([type]) => type !== "component" || assembly);
  const selectedComponent = selection.find((target) => target.kind === "component");
  const kinds = CRITERIA_OF[query.type];
  const setCriterion = (index: number, next: Criterion | null) => change({ ...query, criteria: next ? query.criteria.map((each, k) => (k === index ? next : each)) : query.criteria.filter((_, k) => k !== index) });
  const targets = (found ?? []).map((candidate) => candidate.target);
  const act = (action: "select" | "add" | "remove" | "invert") => classes.applyToSelection(targets, action, query.type === "body" && (found ?? []).some((candidate) => candidate.inComponent));
  const close = app.closePanel;
  const pending = classes.pendingAction();
  const selectionSets = document?.selectionSets ?? [];
  const chosen = selectionSets.find((set) => set.name === chosenSet) ?? null;
  const raisable = selection.some((target) => target.kind === "component" && target.path.length > 1);
  return (
    <Dialog
      title="Advanced Selection"
      icon="select"
      width={380}
      onClose={close}
      onReset={() => change(emptyQuery(query.type))}
      footer={
        <span className="flex flex-wrap justify-end gap-1">
          {pending ? (
            <button type="button" aria-label={pending.label} className={BUTTON_PRIMARY} disabled={targets.length === 0} onClick={() => (act("select"), close(), pending.run())}>{t(pending.label)}</button>
          ) : (
            <button type="button" className={BUTTON_PRIMARY} disabled={targets.length === 0} onClick={() => act("select")} title={t("Select")}>{t("Select")}</button>
          )}
          <button type="button" className={BUTTON_SECONDARY} disabled={targets.length === 0} onClick={() => act("add")} title={t("Add to Selection")}>{t("Add")}</button>
          <button type="button" className={BUTTON_SECONDARY} disabled={targets.length === 0} onClick={() => act("remove")} title={t("Remove from Selection")}>{t("Remove")}</button>
          <button type="button" className={BUTTON_SECONDARY} disabled={targets.length === 0} onClick={() => act("invert")} title={t("Invert Selection")}>{t("Invert")}</button>
          <button type="button" className={BUTTON_SECONDARY} onClick={close}>{t("Close")}</button>
        </span>
      }
    >
      <Block title="Type">
        <Field label="Object Type">
          <Choice label="Object Type" value={query.type} options={types} onChange={(type) => change({ ...query, type, criteria: query.criteria.filter((criterion) => CRITERIA_OF[type].includes(criterion.kind) && (criterion.kind !== "state" || STATES_OF[type].includes(criterion.state))) })} />
        </Field>
      </Block>
      {query.type === "component" || (assembly && searchesComponents(query.type)) ? (
        <Block title="Scope">
          <Field label="Search In">
            <Choice label="Search In" value={query.scope} options={[["displayed", "Entire Assembly"], ["work", "Within Work Part"], ["component", "Chosen Subassembly"]]} onChange={(scope) => change({ ...query, scope, root: scope === "component" && selectedComponent?.kind === "component" ? [...selectedComponent.path] : query.root })} />
          </Field>
          {query.scope === "component" && (
            <Field label="Subassembly">
              <span className="flex items-center gap-1">
                <span aria-label="Chosen Subassembly" className="max-w-32 truncate text-xs">{query.root ? query.root.join(" / ") : t("None")}</span>
                <button type="button" className={BUTTON_SECONDARY} disabled={selectedComponent?.kind !== "component"} onClick={() => selectedComponent?.kind === "component" && change({ ...query, root: [...selectedComponent.path] })} title={t("Use Selected")}>{t("Use Selected")}</button>
              </span>
            </Field>
          )}
          <Field label="Depth">
            <span className="flex items-center gap-1">
              <Check label="All Levels" checked={query.depth === null} onChange={(all) => change({ ...query, depth: all ? null : 1 })} />
              {query.depth !== null && <input aria-label="Depth Levels" type="number" min={1} value={query.depth} onChange={(event) => change({ ...query, depth: Math.max(1, Math.round(Number(event.target.value) || 1)) })} className={`${SMALL} w-12 text-right`} />}
            </span>
          </Field>
        </Block>
      ) : (
        assembly && <p className="px-1.5 text-xs text-[var(--dim)]">{t("Searched in the displayed part.")}</p>
      )}
      <Block title="Criteria">
        <Field label="Combine">
          <Choice label="Combine" value={query.combine} options={[["all", "Match All (and)"], ["any", "Match Any (or)"]]} onChange={(combine) => change({ ...query, combine })} />
        </Field>
        <ul aria-label="Criteria" className="flex flex-col gap-1 px-1.5">
          {query.criteria.map((criterion, index) => (
            <li key={index} data-criterion={criterion.kind} className="flex items-center gap-1">
              <span className="w-16 shrink-0 text-xs text-[var(--muted)]">{t(CRITERION_LABELS[criterion.kind])}</span>
              <CriterionEditor criterion={criterion} type={query.type} onChange={(next) => setCriterion(index, next)} />
              <button type="button" aria-label={`Remove ${CRITERION_LABELS[criterion.kind]}`} onClick={() => setCriterion(index, null)} className="rounded-[var(--radius-button)] px-1 text-[var(--muted)] hover:bg-[var(--hover)]">
                <Icon name="cancel" size={12} />
              </button>
            </li>
          ))}
        </ul>
        <Field label="Add Criterion">
          <select aria-label="Add Criterion" value="" onChange={(event) => event.target.value && change({ ...query, criteria: [...query.criteria, newCriterion(event.target.value as CriterionKind, query.type)] })} className={`${INPUT} w-40`}>
            <option value="">{t("Choose…")}</option>
            {kinds.map((kind) => <option key={kind} value={kind}>{t(CRITERION_LABELS[kind])}</option>)}
          </select>
        </Field>
      </Block>
      <Block title="Other Selection Methods">
        <Field label="Chain">
          <span className="flex items-center gap-1">
            <Choice label="Chain Rule" value={chainRule} options={[["tangent", "Tangent Curves"], ["connected", "Connected Curves"]]} onChange={(rule) => setChainRule(rule as "tangent" | "connected")} />
            <button type="button" className={BUTTON_SECONDARY} disabled={classes.chainSeeds(selection).length === 0} onClick={() => void classes.selectChain(chainRule)} title={t("Select Chain")}>{t("Select Chain")}</button>
          </span>
        </Field>
        {assembly && (
          <Field label="Components">
            <button type="button" className={BUTTON_SECONDARY} disabled={!raisable} onClick={classes.upOneLevel} aria-label="Up One Level" title={t("Up One Level")}>{t("Up One Level")}</button>
          </Field>
        )}
      </Block>
      <Block title="Selection Sets" collapsed memory="classSelectionSets">
        <ul aria-label="Selection Sets" className="mx-1.5 max-h-28 overflow-y-auto rounded-[var(--radius-group)] border border-[var(--border)] text-xs">
          {selectionSets.length === 0 && <li className="px-1 text-[var(--dim)]">{t("None")}</li>}
          {selectionSets.map((set) => (
            <li key={set.name}>
              <button type="button" aria-pressed={set.name === chosenSet} onClick={() => (setChosenSet(set.name), setSetNameText(set.name))} onDoubleClick={() => classes.applySelectionSet(set.name, "select")} className={`flex w-full justify-between px-1 text-left hover:bg-[var(--hover)] ${set.name === chosenSet ? "bg-[var(--selected)]" : ""}`}>
                <span className="truncate">{set.name}</span>
                <span className="text-[var(--dim)]">{set.members.length}</span>
              </button>
            </li>
          ))}
        </ul>
        <Field label="Name">
          <span className="flex items-center gap-1">
            <input aria-label="Selection Set Name" value={setNameText} onChange={(event) => setSetNameText(event.target.value)} className={`${SMALL} w-24`} />
            <button type="button" className={BUTTON_SECONDARY} disabled={setNameText.trim() === "" || selection.length === 0} onClick={() => void classes.saveSelectionSet(setNameText).then((done) => done && setChosenSet(setNameText.trim()))}>{t("Save Selection")}</button>
          </span>
        </Field>
        <span className="flex flex-wrap justify-end gap-1 px-1.5">
          <button type="button" aria-label="Select Set" className={BUTTON_SECONDARY} disabled={!chosen} onClick={() => chosen && classes.applySelectionSet(chosen.name, "select")}>{t("Select")}</button>
          <button type="button" aria-label="Add Set" className={BUTTON_SECONDARY} disabled={!chosen} onClick={() => chosen && classes.applySelectionSet(chosen.name, "add")}>{t("Add")}</button>
          <button type="button" aria-label="Remove Set" className={BUTTON_SECONDARY} disabled={!chosen} onClick={() => chosen && classes.applySelectionSet(chosen.name, "remove")}>{t("Remove")}</button>
          <button type="button" aria-label="Rename Set" className={BUTTON_SECONDARY} disabled={!chosen || setNameText.trim() === "" || setNameText.trim() === chosen.name} onClick={() => chosen && void classes.renameSelectionSet(chosen.name, setNameText).then((done) => done && setChosenSet(setNameText.trim()))}>{t("Rename")}</button>
          <button type="button" aria-label="Delete Set" className={BUTTON_SECONDARY} disabled={!chosen} onClick={() => chosen && void classes.deleteSelectionSet(chosen.name).then((done) => done && setChosenSet(null))}>{t("Delete")}</button>
        </span>
      </Block>
      <Block title="Saved Queries" collapsed memory="classSelection">
        <Field label="Load">
          <select aria-label="Saved Query" value="" onChange={(event) => { const set = sets.find((each) => each.name === event.target.value); if (set) { change(set.query); setSetName(set.name); } }} className={`${INPUT} w-40`}>
            <option value="">{sets.length === 0 ? t("None saved") : t("Choose…")}</option>
            {sets.map((set) => <option key={set.name} value={set.name}>{set.name}</option>)}
          </select>
        </Field>
        <Field label="Name">
          <span className="flex items-center gap-1">
            <input aria-label="Query Name" value={setName} onChange={(event) => setSetName(event.target.value)} className={`${SMALL} w-24`} />
            <button type="button" className={BUTTON_SECONDARY} disabled={setName.trim() === ""} onClick={() => setSets(classes.saveQuery(setName.trim(), query))}>{t("Save")}</button>
            <button type="button" className={BUTTON_SECONDARY} disabled={!sets.some((set) => set.name === setName.trim())} onClick={() => setSets(classes.deleteQuery(setName.trim()))}>{t("Delete")}</button>
          </span>
        </Field>
      </Block>
      <Block title="Found">
        <p aria-label="Found Count" className="px-1.5 text-[13px] font-medium">{problem ?? (found === null ? t("Searching…") : `${found.length} found`)}</p>
        <ul aria-label="Found Objects" className="mx-1.5 max-h-28 overflow-y-auto text-xs text-[var(--muted)]">
          {(found ?? []).slice(0, 50).map((candidate) => (
            <li key={`${candidate.target.kind}${candidate.target.kind === "component" ? candidate.target.path.join("/") : candidate.target.id}`} className="truncate">{candidate.label}</li>
          ))}
          {(found?.length ?? 0) > 50 && <li>{t("and")} {found!.length - 50} {t("more")}</li>}
        </ul>
      </Block>
    </Dialog>
  );
}
