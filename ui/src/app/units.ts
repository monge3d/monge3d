// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The units of a part. The engine holds and sends every length in millimetres; a part in inches
 * only shows lengths in inches and reads typed ones in inches (decision 155).
 */
export type Units = "mm" | "in";

export const MM_PER: Readonly<Record<string, number>> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

export const UNIT_CHOICES: [Units, string][] = [
  ["mm", "Millimeters"],
  ["in", "Inches"],
];

/** The label of a length field: `mm` or `in`. */
export const lengthLabel = (units: Units | undefined): string => (units === "in" ? "in" : "mm");

/** A length in millimetres given in the units of the part. */
export const toUnits = (mm: number, units: Units | undefined): number => (units === "in" ? mm / 25.4 : mm);

/**
 * A length in the units of the part given in millimetres, to the nanometre from inches: a length
 * shown in inches to nine decimals comes back as the millimetres it was.
 */
export const fromUnits = (value: number, units: Units | undefined): number => (units === "in" ? Math.round(value * 25.4e6) / 1e6 : value);

/** A number with at most `decimals` decimals, without trailing zeros. */
export function trimmed(value: number, decimals: number): string {
  const text = value.toFixed(decimals);
  const short = text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
  return short === "-0" ? "0" : short;
}

/**
 * A length, an area or a volume in millimetres written in the units of the part, with its unit and
 * four decimals at most.
 */
export function formatLength(mm: number, units: Units | undefined, power: 1 | 2 | 3 = 1): string {
  const scale = units === "in" ? Math.pow(25.4, power) : 1;
  const suffix = power === 1 ? "" : power === 2 ? "²" : "³";
  return `${trimmed(mm / scale, 4)} ${lengthLabel(units)}${suffix}`;
}

/**
 * `12.5 mm`, `2 in`, `2in`, `2"`, `3 ft` typed in a length field: the millimetres it stands for;
 * null when the text is not one number followed by a unit. Metres are left out: `25.4 m` is on the
 * way to `25.4 mm` while it is typed, and each keystroke previews; `25[m]` still reads metres.
 */
export function withTypedUnit(text: string): number | null {
  const match = /^\s*([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(mm|cm|in|ft|")\s*$/i.exec(text);
  if (!match) return null;
  const unit = match[2] === '"' ? "in" : match[2]!.toLowerCase();
  return Number(match[1]!.replace(",", ".")) * MM_PER[unit]!;
}

/**
 * A formula typed in a length field of a part in inches, as the engine stores it: wrapped so that
 * its plain numbers read in inches. A formula of a part in millimetres is stored as typed.
 */
export const storedFormula = (formula: string, units: Units | undefined): string => (units === "in" ? `(${formula.trim()})[in]` : formula.trim());

/** `(inner)[in]` with `inner` balanced: what `storedFormula` wrapped; null for any other formula. */
function unwrapped(formula: string): string | null {
  const match = /^\((.*)\)\[in\]$/.exec(formula.trim());
  if (!match) return null;
  let depth = 0;
  for (const c of match[1]!) {
    depth += c === "(" ? 1 : c === ")" ? -1 : 0;
    if (depth < 0) return null;
  }
  return depth === 0 ? match[1]! : null;
}

/**
 * A stored formula of a length of a part in inches as the user types it. What `storedFormula`
 * wrapped is shown unwrapped; any other formula reads its plain numbers in millimetres, and is
 * shown wrapped in `(...)[mm]` so that confirming it unchanged, which wraps it again, keeps its value.
 */
export function typedFormula(formula: string, units: Units | undefined): string {
  if (units !== "in") return formula;
  return unwrapped(formula) ?? `(${formula.trim()})[mm]`;
}

/** A stored length, a number in millimetres or a formula, as the text of a field in the units of the part. */
export function lengthText(value: number | string, units: Units | undefined): string {
  if (typeof value === "string") return typedFormula(value, units);
  return String(Math.round(toUnits(value, units) * 1e9) / 1e9);
}
