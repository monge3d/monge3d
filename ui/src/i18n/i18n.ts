// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import frLabels from "./fr.json";
import frMessages from "./fr-messages.json";

/**
 * The English text is the key: a string left out of a catalogue shows in English. Labels are looked
 * up whole; messages (refusals, status lines, alerts) may hold `{}` placeholders for the numbers and
 * names the engine or the interface put in.
 */
export type Language = "en" | "fr";
export type LanguageChoice = "auto" | Language;

export const LANGUAGE_CHOICES: [LanguageChoice, string][] = [
  ["auto", "Automatic"],
  ["en", "English"],
  ["fr", "Français"],
];

interface Catalogue {
  labels: Readonly<Record<string, string>>;
  messages: Readonly<Record<string, string>>;
  /** How "what: why" is joined again: French sets a no-break space before the colon. */
  colon: string;
}

const CATALOGUES: Record<Exclude<Language, "en">, Catalogue> = { fr: { labels: frLabels, messages: frMessages, colon: "\u00a0: " } };

let current: Language = "en";

export function systemLanguage(languages: readonly string[] = typeof navigator === "undefined" ? [] : navigator.languages ?? [navigator.language]): Language {
  for (const tag of languages) {
    const primary = tag.toLowerCase().split("-")[0];
    if (primary === "fr") return "fr";
    if (primary === "en") return "en";
  }
  return "en";
}

export function setLanguage(choice: LanguageChoice): void {
  current = choice === "auto" ? systemLanguage() : choice;
  if (typeof document !== "undefined") document.documentElement.lang = current;
}

export const language = (): Language => current;

const catalogue = (): Catalogue | null => (current === "en" ? null : CATALOGUES[current]);

/**
 * A label: a button, a menu entry, a dialog title or field. `{name}` in the text takes `values.name`.
 * `Blend@@colors` is the label `Blend` in a context of its own: translated under the whole key, shown in
 * English without the context.
 */
export function t(text: string, values?: Readonly<Record<string, string | number>>): string {
  const context = text.indexOf("@@");
  const found = catalogue()?.labels[text] ?? (context < 0 ? text : text.slice(0, context));
  return values ? found.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole)) : found;
}

interface Pattern {
  match: RegExp;
  into: string;
}

const compiled = new WeakMap<Catalogue, Pattern[]>();

function patternsOf(of: Catalogue): Pattern[] {
  let patterns = compiled.get(of);
  if (!patterns) {
    patterns = Object.entries(of.messages)
      .filter(([english]) => english.includes("{}"))
      // The longest literal text first, so that "{}: {}" never wins over a sentence that says more.
      .sort(([a], [b]) => b.replaceAll("{}", "").length - a.replaceAll("{}", "").length)
      .map(([english, into]) => ({ match: new RegExp(`^${english.split("{}").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+?)")}$`, "s"), into }));
    compiled.set(of, patterns);
  }
  return patterns;
}

/** `{}` takes the captures in order, `{1}`, `{2}` a given one, so that a translation may reorder them. */
function fill(into: string, captures: string[]): string {
  let next = 0;
  return into.replace(/\{(\d*)\}/g, (_, index: string) => captures[index === "" ? next++ : Number(index) - 1] ?? "");
}

function translateMessage(of: Catalogue, text: string, depth: number): string {
  const exact = of.messages[text] ?? of.labels[text];
  if (exact !== undefined) return exact;
  if (depth > 4 || text.length === 0) return text;
  for (const pattern of patternsOf(of)) {
    const found = pattern.match.exec(text);
    if (found) return fill(pattern.into, found.slice(1).map((capture) => translateMessage(of, capture, depth + 1)));
  }
  // Refusals are chained as "what: why"; each part may be known when the whole is not.
  const colon = text.indexOf(": ");
  if (colon > 0) return `${translateMessage(of, text.slice(0, colon), depth + 1)}${of.colon}${translateMessage(of, text.slice(colon + 2), depth + 1)}`;
  // A feature named in a status line set before the language changed: its type is a label, its number stays.
  const numbered = /^(.+) \((\d+)\)$/.exec(text);
  if (numbered && of.labels[numbered[1]!] !== undefined) return `${of.labels[numbered[1]!]} (${numbered[2]})`;
  const sentence = /^(.+?[.!?]) (\S.*)$/s.exec(text);
  if (sentence) return `${translateMessage(of, sentence[1]!, depth + 1)} ${translateMessage(of, sentence[2]!, depth + 1)}`;
  // The engine writes sentences without their capital; a catalogue entry may start with one.
  const lower = text[0]!.toLowerCase() + text.slice(1);
  if (lower !== text && of.messages[lower] !== undefined) {
    const into = of.messages[lower]!;
    return into[0]!.toUpperCase() + into.slice(1);
  }
  return text;
}

/** A message whose English may carry numbers and names: refusals from the engine, status lines, alerts. */
export function tm(text: string): string {
  const of = catalogue();
  return of ? translateMessage(of, text, 0) : text;
}
