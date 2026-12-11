// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AnyField, MeshState, ResultsSummary, SimulationStudy } from "../engine/types";
import { ANALYSIS_LABELS, DEFAULT_MATERIAL_LABEL, fieldShown, fieldTitle, fieldUnit, formatValue, ITEM_LABELS, itemSummary, modeLabel, temperatureLabel, temperatureShown } from "./simulationModel";
import type { Units } from "./units";

/** What the report of a study is written from: the study as kept, its mesh, its results and pictures of them. */
export interface ReportFacts {
  part: string;
  study: SimulationStudy;
  /** Each study body's material, by body name, as the navigator shows it. */
  materials: { body: string; label: string; material: string }[];
  mesh: MeshState | null;
  summary: (ResultsSummary & { current: boolean }) | null;
  units: Units | undefined;
  /** PNG data URLs of the results drawn, each under its title. */
  images: { title: string; source: string }[];
  date: Date;
}

const escaped = (text: string): string => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const table = (head: string[], rows: string[][]): string =>
  `<table><thead><tr>${head.map((cell) => `<th>${escaped(cell)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escaped(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

const STYLE =
  "body{font:14px/1.45 system-ui,sans-serif;margin:2rem auto;max-width:60rem;color:#202020}h1{font-size:1.5rem}h2{font-size:1.15rem;margin-top:1.6rem;border-bottom:1px solid #ccc}" +
  "table{border-collapse:collapse;margin:.5rem 0}th,td{border:1px solid #ccc;padding:.2rem .6rem;text-align:left}th{background:#f2f2f2}td{font-variant-numeric:tabular-nums}" +
  ".warning{color:#b02020;font-weight:600}figure{margin:1rem 0}img{max-width:100%;border:1px solid #ccc}@media print{h2{break-after:avoid}figure{break-inside:avoid}}";

/** The report of a study as one HTML page, its pictures inside it: printable to PDF from the browser. */
export function studyReport(facts: ReportFacts): string {
  const { study, mesh, summary, units } = facts;
  const value = (field: AnyField, stored: number) => `${formatValue(fieldShown(field, stored, units))} ${fieldUnit(field, units)}`;
  const at = (point: readonly number[]) => `(${point.map((c) => formatValue(fieldShown("displacement", c, units))).join(", ")})`;
  const parts: string[] = [];
  parts.push(`<h1>${escaped(`${facts.part}: ${study.name}`)}</h1>`);
  parts.push(`<p>${escaped(`${ANALYSIS_LABELS[study.type]}, parabolic tetrahedra, 10 nodes. ${facts.date.toISOString().slice(0, 10)}`)}</p>`);
  if (summary && !summary.current) parts.push(`<p class="warning">${escaped("The results are out of date: the study changed after it was solved.")}</p>`);
  if (!summary) parts.push(`<p class="warning">${escaped("The study is not solved.")}</p>`);

  parts.push(`<h2>Materials</h2>`);
  const yields = summary && "materials" in summary ? (summary.materials ?? []) : [];
  parts.push(
    table(
      ["Body", "Material", "Yield Strength"],
      facts.materials.map((each) => {
        const known = yields.find((entry) => entry.body === each.body)?.yieldStrength;
        return [each.label, each.material || DEFAULT_MATERIAL_LABEL, known === undefined ? "-" : value("vonMises", known)];
      }),
    ),
  );

  parts.push(`<h2>Mesh</h2>`);
  if (!mesh || mesh.bodies.length === 0) parts.push("<p>Not meshed.</p>");
  else
    parts.push(
      table(
        ["Body", "Element Size", "Nodes", "Elements", "Aspect Ratio (max)", "Jacobian (min)"],
        mesh.bodies.map((body) => [
          facts.materials.find((each) => each.body === body.body)?.label ?? body.body,
          `${formatValue(body.size)} mm`,
          String(body.nodes ?? "-"),
          String(body.elements ?? "-"),
          body.quality ? formatValue(body.quality.aspectMax) : "-",
          body.quality ? formatValue(body.quality.jacobianMin) : "-",
        ]),
      ),
    );

  parts.push(`<h2>Constraints and Loads</h2>`);
  const items = [...study.constraints.map((item) => ["Constraint", item] as const), ...study.loads.map((item) => ["Load", item] as const)];
  parts.push(items.length === 0 ? "<p>None.</p>" : table(["Name", "Kind", "Type", "Value", "State"], items.map(([kind, item]) => [item.name, kind, ITEM_LABELS[item.type], itemSummary(item, units), item.suppressed ? "Suppressed" : "Active"])));

  if (summary) {
    parts.push(`<h2>Results</h2>`);
    if (summary.type === "modal") {
      parts.push(table(["Mode", "Frequency (Hz)"], summary.modes.map((mode) => [modeLabel(mode), mode.rigid ? "rigid" : formatValue(mode.frequency)])));
    } else if (summary.type === "thermal") {
      const t = summary.fields.temperature;
      parts.push(table(["Result", "Min", "Max"], [["Temperature", `${formatValue(temperatureShown(t.min, units))} ${temperatureLabel(units)}`, `${formatValue(temperatureShown(t.max, units))} ${temperatureLabel(units)}`]]));
    } else {
      const fields: AnyField[] = ["displacement", "vonMises", "principal1", "principal3"];
      parts.push(
        table(
          ["Result", "Min", "Max", "Max at"],
          fields.flatMap((field) => {
            const range = summary.fields[field as keyof typeof summary.fields];
            return range ? [[fieldTitle(field), value(field, range.min), value(field, range.max), at(range.maxAt.point)]] : [];
          }),
        ),
      );
      const lowest = yields.filter((entry) => entry.yieldStrength !== undefined).sort((a, b) => a.yieldStrength! - b.yieldStrength!)[0];
      const peak = summary.fields.vonMises?.max;
      if (lowest && peak !== undefined) {
        const above = peak > lowest.yieldStrength!;
        parts.push(`<p${above ? ' class="warning"' : ""}>${escaped(`Von Mises peak ${value("vonMises", peak)}, ${above ? "above" : "below"} the yield of ${lowest.material}, ${value("vonMises", lowest.yieldStrength!)}.`)}</p>`);
      }
      if (summary.reactions.length > 0) parts.push(table(["Reaction", "X (N)", "Y (N)", "Z (N)"], summary.reactions.map((reaction) => [reaction.constraint, ...reaction.force.map((c) => formatValue(c))])));
    }
  }
  for (const image of facts.images) parts.push(`<figure><img alt="${escaped(image.title)}" src="${image.source}"><figcaption>${escaped(image.title)}</figcaption></figure>`);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${escaped(`${facts.part}: ${study.name}`)}</title><style>${STYLE}</style></head><body>${parts.join("\n")}</body></html>`;
}
