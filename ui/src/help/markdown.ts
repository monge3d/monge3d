// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// The subset of Markdown the help pages are written in: headings, paragraphs, flat lists, bold,
// italic, code, links, images and pipe tables. Anything else is read as text, so a page never
// fails to show; `docs/help` is the only source, written by us.

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "image"; src: string; alt: string };

export type Block =
  | { t: "heading"; level: number; anchor: string; c: Inline[] }
  | { t: "para"; c: Inline[] }
  | { t: "list"; ordered: boolean; items: Inline[][] }
  | { t: "table"; head: Inline[][]; rows: Inline[][][] }
  | { t: "pre"; lang: string; text: string };

export interface FrontMatter {
  title?: string;
  commands: string[];
  related: string[];
}

/** The anchor of a heading, which is also how a dialog group names the paragraph that explains it. */
export function anchorOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const list = (value: string): string[] => {
  const inner = value.trim().replace(/^\[|\]$/g, "");
  return inner
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
};

/** Splits the `---` block at the top of a page from its body. */
export function frontMatter(source: string): { meta: FrontMatter; body: string } {
  const text = source.replace(/\r\n/g, "\n");
  const meta: FrontMatter = { commands: [], related: [] };
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return { meta, body: text };
  for (const line of match[1]!.split("\n")) {
    const pair = /^(\w+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const [, key, value] = pair as unknown as [string, string, string];
    if (key === "title") meta.title = value.trim();
    else if (key === "command" || key === "commands") meta.commands = list(value);
    else if (key === "related") meta.related = list(value);
  }
  return { meta, body: text.slice(match[0].length) };
}

/** Inline markup: a run that does not close is kept as text. */
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push({ t: "text", v: plain });
    plain = "";
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const image = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(rest);
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
    const code = /^`([^`]+)`/.exec(rest);
    const strong = /^\*\*(.+?)\*\*/.exec(rest);
    const em = /^\*([^*\s][^*]*?)\*/.exec(rest);
    const found = image
      ? ({ t: "image", src: image[2]!, alt: image[1]! } as const)
      : link
        ? ({ t: "link", href: link[2]!, c: inline(link[1]!) } as const)
        : code
          ? ({ t: "code", v: code[1]! } as const)
          : strong
            ? ({ t: "strong", c: inline(strong[1]!) } as const)
            : em
              ? ({ t: "em", c: inline(em[1]!) } as const)
              : null;
    const length = (image ?? link ?? code ?? strong ?? em)?.[0].length ?? 0;
    if (found) {
      flush();
      out.push(found);
      i += length;
    } else {
      plain += text[i];
      i += 1;
    }
  }
  flush();
  return out;
}

const cells = (row: string): string[] =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

const DELIMITER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;

export function parseMarkdown(body: string): Block[] {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const fence = /^```\s*([\w-]*)\s*$/.exec(line);
    if (fence) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i]!)) code.push(lines[i++]!);
      blocks.push({ t: "pre", lang: fence[1]!, text: code.join("\n") });
      i += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      blocks.push({ t: "heading", level: heading[1]!.length, anchor: anchorOf(heading[2]!), c: inline(heading[2]!) });
      i += 1;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && DELIMITER.test(lines[i + 1]!)) {
      const head = cells(line).map(inline);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim() !== "") rows.push(cells(lines[i++]!).map(inline));
      blocks.push({ t: "table", head, rows });
      continue;
    }
    const ordered = NUMBERED.test(line);
    if (ordered || BULLET.test(line)) {
      const pattern = ordered ? NUMBERED : BULLET;
      const items: string[] = [];
      while (i < lines.length && lines[i]!.trim() !== "") {
        const item = pattern.exec(lines[i]!);
        if (item) items.push(item[1]!);
        else if (items.length > 0 && /^\s+\S/.test(lines[i]!)) items[items.length - 1] += ` ${lines[i]!.trim()}`;
        else break;
        i += 1;
      }
      blocks.push({ t: "list", ordered, items: items.map(inline) });
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== "" && !/^#{1,6}\s/.test(lines[i]!) && !BULLET.test(lines[i]!) && !NUMBERED.test(lines[i]!) && !lines[i]!.startsWith("```")) paragraph.push(lines[i++]!.trim());
    blocks.push({ t: "para", c: inline(paragraph.join(" ")) });
  }
  return blocks;
}

export function plainText(nodes: Inline[]): string {
  return nodes.map((node) => (node.t === "text" || node.t === "code" ? node.v : node.t === "image" ? node.alt : plainText(node.c))).join("");
}

/** The words of a page, for the search and for the line a result quotes. */
export function blocksText(blocks: Block[]): string {
  return blocks
    .map((block) =>
      block.t === "heading" || block.t === "para" ? plainText(block.c) : block.t === "list" ? block.items.map(plainText).join(". ") : block.t === "pre" ? block.text : [block.head, ...block.rows].map((row) => row.map(plainText).join(" ")).join(". "),
    )
    .join("\n");
}

/** The images a page names, as their path under `docs/help`. */
export function imagesOf(blocks: Block[]): string[] {
  const found: string[] = [];
  const walk = (nodes: Inline[]) => {
    for (const node of nodes) {
      if (node.t === "image") found.push(node.src);
      else if (node.t !== "text" && node.t !== "code") walk(node.c);
    }
  };
  for (const block of blocks) {
    if (block.t === "heading" || block.t === "para") walk(block.c);
    else if (block.t === "list") block.items.forEach(walk);
    else if (block.t !== "pre") [block.head, ...block.rows].forEach((row) => row.forEach(walk));
  }
  return found;
}

/**
 * The page a link goes to, from the page it is on: `edge-blend.md#limits` from `commands/extrude`
 * is `commands/edge-blend` at `limits`. Null for a link out of the help.
 */
export function resolveLink(from: string, href: string): { page: string; anchor?: string } | null {
  if (/^[a-z]+:/i.test(href)) return null;
  const [path, anchor] = href.split("#") as [string, string | undefined];
  if (path === "") return { page: from, ...(anchor ? { anchor } : {}) };
  const parts = from.split("/").slice(0, -1);
  for (const part of path.replace(/\.md$/, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return { page: parts.join("/"), ...(anchor ? { anchor } : {}) };
}
