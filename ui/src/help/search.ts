// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { blocksText, frontMatter, parseMarkdown, plainText, type Block } from "./markdown.ts";

/** A page as the interface receives it: parsed when the interface is built, never in the browser. */
export interface HelpPage {
  /** Its path under `docs/help`, without `.md`: `commands/extrude`, `getting-started/first-part`, `index`. */
  id: string;
  title: string;
  /** The ids of the commands it explains: the kebab case of their label, as `commandHelpId` gives. */
  commands: string[];
  related: string[];
  blocks: Block[];
  /** Plain text, one line per block. */
  text: string;
  /** Word counts of the text, the title's words excluded. */
  terms: Record<string, number>;
  /** Words of the headings. */
  headings: string[];
}

export interface HelpIndex {
  pages: HelpPage[];
  /** The images present under `docs/help/shots`: any other one a page names is shown as a placeholder. */
  shots: string[];
  /** By language, the pages written in it: `extrude.fr.md` is `commands/extrude` in `fr`. */
  translations: Record<string, HelpPage[]>;
}

/** Accents folded, so that "sélection" is one word and is found when typed without them. */
export function words(text: string): string[] {
  return (
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/œ/g, "oe")
      .replace(/æ/g, "ae")
      .match(/[a-z0-9]+/g) ?? []
  );
}

/** `translated`: titled by its first heading, as the website does, since its front matter keeps the English title. */
export function buildPage(id: string, source: string, translated = false): HelpPage {
  const { meta, body } = frontMatter(source);
  const blocks = parseMarkdown(body);
  const first = blocks.find((block) => block.t === "heading" && block.level === 1);
  const heading = first?.t === "heading" ? plainText(first.c) : undefined;
  const title = (translated ? (heading ?? meta.title) : (meta.title ?? heading)) ?? id;
  const text = blocksText(blocks);
  const terms: Record<string, number> = {};
  for (const word of words(text)) terms[word] = (terms[word] ?? 0) + 1;
  const headings = [...new Set(blocks.flatMap((block) => (block.t === "heading" && block.level > 1 ? words(plainText(block.c)) : [])))];
  return { id, title, commands: meta.commands, related: meta.related, blocks, text, terms, headings };
}

export function buildIndex(files: { id: string; source: string }[], shots: string[], translated: { id: string; language: string; source: string }[] = []): HelpIndex {
  const translations: Record<string, HelpPage[]> = {};
  for (const { id, language, source } of translated) (translations[language] ??= []).push(buildPage(id, source, true));
  return { pages: files.map(({ id, source }) => buildPage(id, source)).sort((a, b) => a.id.localeCompare(b.id)), shots: [...shots].sort(), translations };
}

const localized = new WeakMap<HelpIndex, Map<string, HelpIndex>>();

/** The help as read in a language: its page where one is written, the English page otherwise, as the website does. */
export function localIndex(index: HelpIndex, language: string): HelpIndex {
  const own = index.translations[language];
  if (!own?.length) return index;
  let byLanguage = localized.get(index);
  if (!byLanguage) localized.set(index, (byLanguage = new Map()));
  let found = byLanguage.get(language);
  if (!found) {
    const byId = new Map(own.map((page) => [page.id, page]));
    found = { ...index, pages: index.pages.map((page) => byId.get(page.id) ?? page) };
    byLanguage.set(language, found);
  }
  return found;
}

const sectionAnchors = (page: HelpPage): string[] => page.blocks.flatMap((block) => (block.t === "heading" && block.level > 1 ? [block.anchor] : []));

/**
 * The heading of the page as shown that a link or F1 aims at. Links name the English heading; a
 * translation keeps the same headings in the same order, so the heading at the same place is the one
 * meant, as `translated_anchor` of `site/build.py` does. An anchor matched neither way is kept.
 */
export function shownAnchor(index: HelpIndex, shown: HelpIndex, page: string, anchor: string): string {
  const local = shown.pages.find((each) => each.id === page);
  const english = index.pages.find((each) => each.id === page);
  if (!local || !english || local === english) return anchor;
  const mine = sectionAnchors(local);
  if (mine.includes(anchor)) return anchor;
  const theirs = sectionAnchors(english);
  const at = theirs.indexOf(anchor);
  return at >= 0 && theirs.length === mine.length ? mine[at]! : anchor;
}

/** The picture a page names, or its translation `<name>.<language>.png` when there is one; null when neither is present. */
export function shotOf(index: HelpIndex, src: string, language: string): string | null {
  const translated = src.replace(/\.png$/, `.${language}.png`);
  if (language !== "en" && translated !== src && index.shots.includes(translated)) return translated;
  return index.shots.includes(src) ? src : null;
}

export interface HelpHit {
  page: HelpPage;
  score: number;
  /** The line of the page the first word of the search is on. */
  quote: string;
}

/**
 * Ranks pages for a search: a word of the title counts most, then a command id, a heading, and
 * the body by how often the word comes back. The last word typed matches as a prefix too, so that
 * results follow the typing; every word must be found somewhere, or the page is left out.
 */
export function searchHelp(index: HelpIndex, query: string, limit = 20): HelpHit[] {
  const asked = words(query);
  if (asked.length === 0) return [];
  const hits: HelpHit[] = [];
  for (const page of index.pages) {
    const title = words(page.title);
    const commands = page.commands.flatMap((command) => command.split("-"));
    const termList = Object.keys(page.terms);
    let score = 0;
    let missing = false;
    asked.forEach((word, position) => {
      const prefix = position === asked.length - 1 || word.length >= 4;
      const matches = (candidate: string) => candidate === word || (prefix && candidate.startsWith(word));
      const exact = (list: string[]) => list.includes(word);
      let found = 0;
      if (exact(title)) found += 10;
      else if (title.some(matches)) found += 7;
      if (exact(commands)) found += 6;
      else if (commands.some(matches)) found += 4;
      if (page.headings.some(matches)) found += 3;
      const count = termList.reduce((sum, term) => sum + (term === word ? page.terms[term]! : matches(term) ? page.terms[term]! * 0.6 : 0), 0);
      if (count > 0) found += 1 + Math.log2(1 + count);
      if (found === 0) missing = true;
      score += found;
    });
    if (missing) continue;
    const first = asked[0]!;
    const quote = page.text.split("\n").find((line) => words(line).some((word) => word.startsWith(first)) && line !== page.title) ?? "";
    hits.push({ page, score, quote });
  }
  return hits.sort((a, b) => b.score - a.score || a.page.title.localeCompare(b.page.title)).slice(0, limit);
}
