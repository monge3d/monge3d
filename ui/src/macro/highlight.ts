// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { JournalLanguage } from "./recorder";

export type TokenKind = "plain" | "keyword" | "string" | "comment" | "number";

export interface Token {
  text: string;
  kind: TokenKind;
}

const JS_KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do", "else", "export", "extends", "false", "finally", "for", "function",
  "if", "import", "in", "instanceof", "let", "new", "null", "of", "return", "static", "super", "switch", "this", "throw", "true", "try", "typeof", "undefined", "var", "void", "while",
  "with", "yield",
]);

const PY_KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break", "case", "class", "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global",
  "if", "import", "in", "is", "lambda", "match", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield",
]);

const NUMBER = /^(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)[njJ]?/;
const WORD = /^[A-Za-z_$][\w$]*/;

/** The end of a string opened at `at` by `quote` (one character, or three in Python), past its closing quote or at the line's end. */
function stringEnd(text: string, at: number, quote: string, multiline: boolean): number {
  let index = at + quote.length;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") index += 2;
    else if (text.startsWith(quote, index)) return index + quote.length;
    else if (char === "\n" && !multiline) return index;
    else index += 1;
  }
  return text.length;
}

/**
 * The journal's text cut into coloured pieces by a light scan, as the editor's completion reads it:
 * comments, strings, numbers and keywords, everything else plain. The pieces join back into the text.
 */
export function highlight(text: string, language: JournalLanguage): Token[] {
  const python = language === "python";
  const keywords = python ? PY_KEYWORDS : JS_KEYWORDS;
  const tokens: Token[] = [];
  const push = (kind: TokenKind, piece: string) => {
    if (piece === "") return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) last.text += piece;
    else tokens.push({ text: piece, kind });
  };
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at, at + 3);
    const char = text[at] ?? "";
    let end = at + 1;
    let kind: TokenKind = "plain";
    if (python ? char === "#" : rest.startsWith("//")) {
      const newline = text.indexOf("\n", at);
      end = newline < 0 ? text.length : newline;
      kind = "comment";
    } else if (!python && rest.startsWith("/*")) {
      const close = text.indexOf("*/", at + 2);
      end = close < 0 ? text.length : close + 2;
      kind = "comment";
    } else if (python && /^[rRbBuUfF]{0,2}["']/.test(text.slice(at, at + 3)) && !/[\w$]/.test(text[at - 1] ?? "")) {
      const prefix = /^[rRbBuUfF]{0,2}/.exec(text.slice(at, at + 2))?.[0] ?? "";
      const open = at + prefix.length;
      const quote = text.startsWith('"""', open) || text.startsWith("'''", open) ? text.slice(open, open + 3) : (text[open] ?? "");
      end = stringEnd(text, open, quote, quote.length === 3);
      kind = "string";
    } else if (!python && (char === '"' || char === "'" || char === "`")) {
      end = stringEnd(text, at, char, char === "`");
      kind = "string";
    } else if (/[\d.]/.test(char) && !/[\w$]/.test(text[at - 1] ?? "")) {
      const found = NUMBER.exec(text.slice(at));
      if (found && /\d/.test(found[0])) {
        end = at + found[0].length;
        kind = "number";
      }
    } else if (WORD.test(char)) {
      const word = WORD.exec(text.slice(at))?.[0] ?? char;
      end = at + word.length;
      kind = keywords.has(word) && text[at - 1] !== "." ? "keyword" : "plain";
    }
    push(kind, text.slice(at, end));
    at = end;
  }
  return tokens;
}
