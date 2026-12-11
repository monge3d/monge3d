#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Keeps code comments lean.

A comment carries an invariant, a trap, or a decision and its why-not. This lint checks, in
comments only (except rule d, which also reads string literals):
  a. no `name.ext:123` file:line reference
  b. no history phrase ("used to", "previously", "now we", "was changed", ...)
  c. no warning markers or insistence glyphs
  d. the name of the reference modeler never appears, in comments or strings
  e. no comment block longer than 6 lines (12 in engine/include public API docs);
     the SPDX/licence header at the top of a file is exempt
  f. (full mode only) a density ceiling per area: comment lines / non-empty lines

Scope: engine/src, engine/include, ui/src, packaging/desktop. Test files, docs and third-party
code are not read.

What it does NOT cover: whether a comment paraphrases the line below it, or whether a pattern's
justification is copied across files (no machine can tell); these stay a review job. The
tokenizer is a heuristic: JavaScript regex literals holding quotes can be misread. Density counts
every line holding comment text; blocks (rule e) count own-line comments only.

Usage: comment-lint.py [--root DIR] [--changed FILE...]
"""
import os
import re
import sys

AREAS = {
    "engine/src": 7.0,
    "ui/src": 10.0,
    "engine/include": 45.0,
    "packaging/desktop": None,
}
EXTS = {".cpp", ".hpp", ".h", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".css"}
BLOCK_MAX = 6
API_BLOCK_MAX = 12

REF = re.compile(r"\b[\w.-]+\.(?:cpp|hpp|h|ts|tsx|js|mjs|cjs|css|md|py|sh):\d+")
HISTORY = re.compile(
    r"\b(used to|previously|now we|was changed|were changed|has been fixed|was fixed|"
    r"were fixed|formerly|before this change|originally)\b",
    re.I,
)
MARKERS = re.compile("[⛔⚠⭐]")
NX = re.compile(r"\bNX\b")


def is_test(path):
    base = os.path.basename(path)
    return bool(re.search(r"\.(test|spec)\.", base)) or "/tests/" in path or "/__tests__/" in path


def scan(text):
    """Return (line_no, kind, text, own_line) items; kind is 'comment' or 'string'.
    Block comments give one item per line."""
    i, n, line = 0, len(text), 1
    code_on_line = False
    out = []
    while i < n:
        c = text[i]
        if c == "\n":
            line += 1
            code_on_line = False
            i += 1
        elif text.startswith("//", i):
            j = text.find("\n", i)
            j = n if j < 0 else j
            out.append((line, "comment", text[i + 2:j], not code_on_line))
            i = j
        elif text.startswith("/*", i):
            j = text.find("*/", i + 2)
            j = n if j < 0 else j + 2
            body = text[i + 2:max(i + 2, j - 2)]
            own = not code_on_line
            for k, part in enumerate(body.split("\n")):
                out.append((line + k, "comment", part.strip().lstrip("*").strip(), own or k > 0))
            line += text.count("\n", i, j)
            i = j
        elif text.startswith('R"', i) and re.match(r'R"([^()\s]*)\(', text[i:i + 20]):
            delim = re.match(r'R"([^()\s]*)\(', text[i:]).group(1)
            end = text.find(")" + delim + '"', i)
            end = n if end < 0 else end + len(delim) + 2
            out.append((line, "string", text[i:end], False))
            line += text.count("\n", i, end)
            code_on_line = True
            i = end
        elif c in "\"'`":
            j = i + 1
            while j < n:
                if text[j] == "\\":
                    j += 2
                    continue
                if text[j] == c:
                    break
                if text[j] == "\n" and c != "`":
                    break
                j += 1
            out.append((line, "string", text[i:j + 1], False))
            line += text.count("\n", i, j)
            code_on_line = True
            i = j + 1
        else:
            if not c.isspace():
                code_on_line = True
            i += 1
    return out


def analyse(path, root, max_block):
    with open(os.path.join(root, path), encoding="utf-8", errors="replace") as fh:
        text = fh.read()
    items = scan(text)
    errors = []
    for ln, kind, body, _ in items:
        if NX.search(body):
            errors.append((path, ln, "the reference modeler's name in a %s" % kind))
        if kind != "comment":
            continue
        if REF.search(body):
            errors.append((path, ln, "file:line reference"))
        m = HISTORY.search(body)
        if m:
            errors.append((path, ln, "history phrase: %s" % m.group(0)))
        if MARKERS.search(body):
            errors.append((path, ln, "marker glyph"))
    own = sorted({ln for ln, k, b, o in items if k == "comment" and o and b.strip()})
    nonempty = sum(1 for s in text.split("\n") if s.strip())
    runs = []
    run = []
    for ln in own:
        if run and ln == run[-1] + 1:
            run.append(ln)
        else:
            if run:
                runs.append(run)
            run = [ln]
    if run:
        runs.append(run)
    head = "\n".join(text.split("\n")[:6])
    for r in runs:
        header = r[0] <= 4 and "SPDX" in head
        if len(r) > max_block and not header:
            errors.append((path, r[0], "comment block of %d lines (max %d)" % (len(r), max_block)))
    anyc = {ln for ln, k, b, o in items if k == "comment" and b.strip()}
    return errors, len(anyc), nonempty


def area_of(path):
    for a in AREAS:
        if path.startswith(a + "/"):
            return a
    return None


def collect(root):
    files = []
    for a in AREAS:
        for d, _, names in os.walk(os.path.join(root, a)):
            for nm in names:
                p = os.path.relpath(os.path.join(d, nm), root)
                if os.path.splitext(nm)[1] in EXTS and not is_test(p):
                    files.append(p)
    return sorted(files)


def main(argv):
    root = "/work" if os.path.isdir("/work/engine") else os.getcwd()
    changed = None
    args = argv[1:]
    while args:
        a = args.pop(0)
        if a == "--root":
            root = args.pop(0)
        elif a == "--changed":
            changed = args
            args = []
    if changed is not None:
        files = [f for f in changed if area_of(f) and os.path.splitext(f)[1] in EXTS
                 and not is_test(f) and os.path.exists(os.path.join(root, f))]
    else:
        files = collect(root)
    errors = []
    tot = {}
    for f in files:
        area = area_of(f)
        e, c, n = analyse(f, root, API_BLOCK_MAX if area == "engine/include" else BLOCK_MAX)
        errors += e
        t = tot.setdefault(area, [0, 0])
        t[0] += c
        t[1] += n
    if changed is None:
        for area, ceiling in AREAS.items():
            c, n = tot.get(area, [0, 0])
            pct = 100.0 * c / n if n else 0.0
            note = "" if ceiling is None else " (ceiling %.0f %%)" % ceiling
            print("comment density %-18s %5.1f %%%s" % (area, pct, note))
            if ceiling is not None and pct > ceiling:
                errors.append((area, 0, "comment density %.1f %% above %.0f %%" % (pct, ceiling)))
    for p, ln, msg in sorted(errors):
        print("%s:%d: %s" % (p, ln, msg))
    print("comments: %d problem(s) in %d files" % (len(errors), len(files)))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
