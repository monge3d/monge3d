// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Parameter names a model carries over from a neighbouring feature, read as the name this feature
// gives the same thing. An alias is taken only where it cannot mean anything else here: the feature
// has no parameter of that name, and exactly one parameter it could stand for.
import type { JournalTypes } from "../macro/complete";

type Key = JournalTypes["features"][string][number];

/**
 * Names of one meaning: `canonical` are those a feature may have, `aliases` those taken for the one it
 * has, `fits` tells a parameter of that meaning by its type, and a `rival` of the feature, another
 * parameter the alias could stand for, leaves the group out. `center` is never an alias: the center of
 * a cylinder is not its base point, nor that of a block its corner.
 */
const GROUPS: { canonical: readonly string[]; aliases: readonly string[]; fits: (key: Key) => boolean; rival: (key: Key) => boolean }[] = [
  {
    canonical: ["point", "origin", "center"],
    aliases: ["point", "origin", "position", "location"],
    fits: (key) => /PointRef/.test(key.type),
    rival: (key) => key.name !== "point2" && /PointRef/.test(key.type),
  },
  { canonical: ["target", "body"], aliases: ["target", "body"], fits: (key) => /^(string|BodyName)$/.test(key.type), rival: (key) => key.name === "bodies" },
  { canonical: ["axis", "direction"], aliases: ["axis", "direction"], fits: (key) => /AxisRef/.test(key.type), rival: (key) => /AxisRef/.test(key.type) },
];

/** Aliases of one feature type alone, where a dimension goes by another name. */
const OF_TYPE: Record<string, Record<string, string>> = {
  cylinder: { length: "height", depth: "height" },
  cone: { length: "height", depth: "height" },
  extrude: { distance: "end", depth: "end", length: "end", height: "end" },
  tube: { diameter: "outerDiameter" },
  unite: { tool: "tools" },
  subtract: { tool: "tools" },
  intersect: { tool: "tools" },
};

/** For each feature type, the aliases it takes and the parameter each stands for. */
export function aliasesOf(type: string, from: JournalTypes): Record<string, string> {
  const keys = from.features[type] ?? [];
  const has = (name: string) => keys.some((key) => key.name === name);
  const out: Record<string, string> = {};
  for (const group of GROUPS) {
    const others = keys.filter((key) => !group.canonical.includes(key.name) && group.rival(key));
    const meant = keys.filter((key) => group.canonical.includes(key.name) && group.fits(key));
    if (meant.length !== 1 || others.length > 0) continue;
    const [only] = meant as [Key];
    for (const alias of group.aliases) if (!has(alias)) out[alias] = only.name;
  }
  for (const [alias, name] of Object.entries(OF_TYPE[type] ?? {})) if (!has(alias) && has(name)) out[alias] = name;
  return out;
}

/** `params` with each alias of `type` given in place of a parameter not given, renamed to that parameter. */
export function withAliases(type: string, params: Record<string, unknown>, from: JournalTypes): Record<string, unknown> {
  const aliases = aliasesOf(type, from);
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(params)) {
    const meant = aliases[name];
    if (meant === undefined || params[meant] !== undefined || out[meant] !== undefined) out[name] = value;
    else out[meant] = meant === "tools" && !Array.isArray(value) ? [value] : value;
  }
  return out;
}
