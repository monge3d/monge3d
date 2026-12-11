#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The history filter and the check of scripts/public-copy (decision 644).

Usage: public-copy.py linearize <rules> <bare-repo>
       public-copy.py filter <filter-repo.py> <rules> <bare-repo>
       public-copy.py verify <rules> <bare-repo>

linearize replaces main by one parentless commit holding the tree of the public root, then every
later commit of main's first-parent line on top of it, each with one parent. filter rewrites every commit of the bare repository in place through git-filter-repo used as a
library, then prints a count per rule. verify reads every blob, path, message and identity of
the result and exits 1, naming rule lines and paths, never the terms, when anything the rules
replace or deny is still there.
"""
import collections
import fnmatch
import importlib.machinery
import importlib.util
import os
import re
import shlex
import subprocess
import sys

MESSAGES = ":messages"
ROOT_MESSAGE = b"Monge3D, first public commit\n"


class Rule:
    def __init__(self, line, kind, pattern, replacement, scope, excluded):
        self.line = line
        self.kind = kind
        self.pattern = pattern
        self.regex = re.compile(pattern)
        self.replacement = replacement
        self.scope = scope
        self.excluded = excluded

    def covers(self, path):
        if path == MESSAGES:
            in_scope = self.scope is None or MESSAGES in self.scope
        else:
            in_scope = self.scope is None or any(fnmatch.fnmatchcase(path, g) for g in self.scope if g != MESSAGES)
        return in_scope and not any(fnmatch.fnmatchcase(path, g) for g in self.excluded)


class Rules:
    def __init__(self, path):
        self.removed = []
        self.forbidden = []
        self.allowed = set()
        self.identities = {}
        self.trailers = []
        self.replacing = []
        self.denying = []
        self.head_denying = []
        self.root = None
        with open(path, encoding="utf-8") as f:
            for number, raw in enumerate(f, 1):
                if not raw.strip() or raw.lstrip().startswith("#"):
                    continue
                try:
                    self._add(number, shlex.split(raw))
                except (ValueError, IndexError, re.error) as e:
                    sys.exit("public-copy: %s line %d: %s" % (path, number, e))
        # What a rule replaces must be gone from its scope afterwards.
        self.denying = [r for r in self.replacing] + self.denying

    def _add(self, number, words):
        kind, args = words[0], words[1:]
        if kind == "remove":
            self.removed += [a.encode() for a in args]
        elif kind == "forbid":
            self.forbidden += [a.lower() for a in args]
        elif kind == "allow":
            self.allowed |= {a.encode() for a in args}
        elif kind == "identity":
            old, name, email = args
            self.identities[old.lower().encode()] = (name.encode(), email.encode())
        elif kind == "root":
            (self.root,) = args
        elif kind == "drop-trailer":
            self.trailers.append(re.compile(rb"(?im)^" + re.escape(args[0].encode()) + rb":.*(?:\n|$)"))
        elif kind in ("text", "regex"):
            pattern = re.escape(args[0]) if kind == "text" else args[0]
            scope, excluded = self._scope(args[2:])
            self.replacing.append(Rule(number, kind, pattern.encode(), args[1].encode(), scope, excluded))
        elif kind == "deny":
            scope, excluded = self._scope(args[1:])
            self.denying.append(Rule(number, kind, args[0].encode(), None, scope, excluded))
        elif kind == "deny-head":
            scope, excluded = self._scope(args[1:])
            self.head_denying.append(Rule(number, kind, args[0].encode(), None, scope, excluded))
        else:
            raise ValueError("unknown rule " + kind)

    @staticmethod
    def _scope(words):
        scope, excluded, target = None, [], None
        for w in words:
            if w == "in":
                scope, target = [], "in"
            elif w == "except":
                target = "except"
            elif target == "in":
                scope.append(w)
            elif target == "except":
                excluded.append(w)
            else:
                raise ValueError("expected `in` or `except` before " + w)
        return scope, excluded

    def is_removed(self, path):
        return any(path == p or (p.endswith(b"/") and path.startswith(p)) for p in self.removed)

    def is_forbidden(self, path):
        if path in self.allowed:
            return False
        low = path.decode("utf-8", "replace").lower()
        return any(fnmatch.fnmatchcase(low, g) for g in self.forbidden)


def joined(rules):
    return re.compile(b"|".join(b"(?:" + r.pattern + b")" for r in rules)) if rules else None


def report_counts(rules, counts, dropped):
    print("public-copy: rule   kind   blobs  replaced  messages")
    dead = 0
    for r in rules.replacing:
        blobs, hits, messages = counts[r.line]
        dead += hits + messages == 0
        print("public-copy: %4d   %-5s  %5d  %8d  %8d" % (r.line, r.kind, blobs, hits, messages))
    for what, n in sorted(dropped.items()):
        print("public-copy: dropped %s: %d paths" % (what, n))
    if dead:
        print("public-copy: %d replacement rules matched nothing" % dead)


def published_identity(rules):
    identities = set(rules.identities.values())
    if len(identities) != 1:
        sys.exit("public-copy: the root commit needs exactly one published identity, the rules give %d" % len(identities))
    return identities.pop()


def linearize(rules_path, repo):
    rules = Rules(rules_path)
    if not re.fullmatch(r"[0-9a-f]{40}", rules.root or ""):
        sys.exit("public-copy: the rules name no public root as a full commit id (`root <commit>`): nothing is copied")
    root = rules.root.encode()
    line = git(repo, "rev-list", "--first-parent", "--reverse", "main").split()
    if root not in line:
        sys.exit("public-copy: the public root %s is not on the first-parent line of the source" % rules.root)
    name, email = published_identity(rules)

    cat = subprocess.Popen(["git", "-C", repo, "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def raw(commit):
        cat.stdin.write(commit + b"\n")
        cat.stdin.flush()
        size = int(cat.stdout.readline().split()[2])
        return cat.stdout.read(size + 1)[:-1]

    def write(data):
        return subprocess.run(["git", "-C", repo, "hash-object", "-t", "commit", "-w", "--stdin"], input=data,
                              check=True, capture_output=True).stdout.strip()

    def header(data, key):
        return next(h for h in data.split(b"\n\n", 1)[0].split(b"\n") if h.startswith(key + b" "))

    # Only the tree, the dates and the message of the root's source commit are taken; the identity
    # and the message are the rules' so that the root does not depend on who committed it.
    data = raw(root)
    who = name + b" <" + email + b">"
    dates = [header(data, k).rsplit(b" ", 2)[1:] for k in (b"author", b"committer")]
    parent = write(b"%s\nauthor %s %s %s\ncommitter %s %s %s\n\n%s" % (
        header(data, b"tree"), who, *dates[0], who, *dates[1], ROOT_MESSAGE))

    # Merges keep their first parent only: a second parent may lead behind the root, and its
    # messages and blobs would then be published. Signatures and mergetags no longer match and go.
    for commit in line[line.index(root) + 1:]:
        head, message = raw(commit).split(b"\n\n", 1)
        kept, skipping = [], False
        for h in head.split(b"\n"):
            if h.startswith(b" ") and skipping:
                continue
            skipping = h.startswith((b"parent ", b"gpgsig", b"mergetag "))
            if not skipping:
                kept.append(h)
        kept.insert(1, b"parent " + parent)
        parent = write(b"\n".join(kept) + b"\n\n" + message)
    cat.stdin.close()
    cat.wait()
    git(repo, "update-ref", "refs/heads/main", parent.decode())
    print("public-copy: root %s, %d commits on its first-parent line" % (rules.root[:12], len(line) - line.index(root)))


def filter_history(tool, rules_path, repo):
    # The release names its script without an extension, which the default loader lookup refuses.
    loader = importlib.machinery.SourceFileLoader("git_filter_repo", tool)
    spec = importlib.util.spec_from_loader("git_filter_repo", loader)
    fr = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fr)
    rules = Rules(rules_path)
    counts = collections.defaultdict(lambda: [0, 0, 0])
    dropped = collections.Counter()
    done = {}

    def filename_callback(path):
        if rules.is_removed(path):
            dropped["removed"] += 1
            return None
        if rules.is_forbidden(path):
            dropped["forbidden"] += 1
            return None
        return path

    def file_info_callback(path, mode, blob, value):
        if mode not in (b"100644", b"100755"):
            return path, mode, blob
        name = path.decode("utf-8", "replace")
        applying = tuple(r for r in rules.replacing if r.covers(name))
        key = (blob, tuple(r.line for r in applying))
        if key not in done:
            done[key] = blob
            contents = value.get_contents_by_identifier(blob) if applying else b""
            if applying and not value.is_binary(contents):
                changed = contents
                for r in applying:
                    changed, n = r.regex.subn(lambda _m, new=r.replacement: new, changed)
                    if n:
                        counts[r.line][0] += 1
                        counts[r.line][1] += n
                if changed != contents:
                    done[key] = value.insert_file_with_contents(changed)
        return path, mode, done[key]

    def commit_callback(commit, _metadata):
        message = commit.message
        for r in rules.replacing:
            if r.covers(MESSAGES):
                message, n = r.regex.subn(lambda _m, new=r.replacement: new, message)
                counts[r.line][2] += n
        for t in rules.trailers:
            message, n = t.subn(b"", message)
            if n:
                message = message.rstrip(b"\n") + b"\n"
        commit.message = message
        for who in ("author", "committer"):
            email = getattr(commit, who + "_email").lower()
            if email in rules.identities:
                name, new = rules.identities[email]
                setattr(commit, who + "_name", name)
                setattr(commit, who + "_email", new)

    os.chdir(repo)
    args = fr.FilteringOptions.parse_args(["--force", "--quiet", "--replace-refs", "delete-no-add"], error_on_empty=False)
    fr.RepoFilter(args, filename_callback=filename_callback, file_info_callback=file_info_callback,
                  commit_callback=commit_callback).run()
    report_counts(rules, counts, dropped)


def git(repo, *args):
    return subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True).stdout


def blobs_with_paths(repo):
    """Every (blob, path) pair of every tree: each one is added, against some parent or the empty tree, by some commit."""
    out = git(repo, "log", "--all", "--format=", "--raw", "--no-abbrev", "--no-renames", "-m", "--root", "-z")
    pairs = collections.defaultdict(set)
    fields = out.split(b"\0")
    i = 0
    while i < len(fields) - 1:
        meta = fields[i].lstrip(b"\n")
        if not meta.startswith(b":"):
            i += 1
            continue
        _old_mode, new_mode, _old, new, status = meta[1:].split(b" ")
        path = fields[i + 1]
        if status != b"D" and new_mode in (b"100644", b"100755", b"120000"):
            pairs[new].add(path)
        i += 2
    return pairs


def verify(rules_path, repo):
    rules = Rules(rules_path)
    failures = []

    refs = git(repo, "for-each-ref", "--format=%(refname)").split()
    if refs != [b"refs/heads/main"]:
        failures.append("refs: expected refs/heads/main alone, found %d refs" % len(refs))

    pairs = blobs_with_paths(repo)
    paths = set().union(*pairs.values()) if pairs else set()
    for p in sorted(paths):
        if rules.is_removed(p) or rules.is_forbidden(p):
            failures.append("path %s: removed or forbidden by the rules" % p.decode("utf-8", "replace"))

    any_denied = joined(rules.denying)
    cat = subprocess.Popen(["git", "-C", repo, "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    for blob, names in pairs.items():
        cat.stdin.write(blob + b"\n")
        cat.stdin.flush()
        size = int(cat.stdout.readline().split()[2])
        data = cat.stdout.read(size + 1)[:-1]
        if not any_denied.search(data):
            continue
        for r in rules.denying:
            hit = [n for n in names if r.covers(n.decode("utf-8", "replace"))]
            if hit and r.regex.search(data):
                failures += ["blob %s at %s: rules line %d" % (blob.decode()[:12], n.decode("utf-8", "replace"), r.line) for n in sorted(hit)]
    cat.stdin.close()
    cat.wait()

    log = git(repo, "log", "--all", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x00%x01")
    allowed_names = {n for n, _ in rules.identities.values()}
    allowed_emails = {e for _, e in rules.identities.values()}
    commits = 0
    for record in log.split(b"\x01"):
        record = record.lstrip(b"\n")
        if not record:
            continue
        commits += 1
        sha, an, ae, cn, ce, message, _ = record.split(b"\0")
        if {an, cn} - allowed_names or {ae, ce} - allowed_emails:
            failures.append("commit %s: identity outside the rules" % sha.decode()[:12])
        text = b"\n".join([an, ae, cn, ce, message])
        for r in rules.denying:
            if r.covers(MESSAGES) and r.regex.search(text):
                failures.append("commit %s message or identity: rules line %d" % (sha.decode()[:12], r.line))
        for t in rules.trailers:
            if t.search(message):
                failures.append("commit %s: a trailer the rules drop" % sha.decode()[:12])

    name, email = published_identity(rules)
    roots = git(repo, "rev-list", "--max-parents=0", "main").split()
    merges = git(repo, "rev-list", "--min-parents=2", "main").split()
    if len(roots) != 1 or merges:
        failures.append("history: %d parentless commits and %d merges, expected one and none" % (len(roots), len(merges)))
    elif git(repo, "log", "-1", "--format=%an%x00%ae%x00%cn%x00%ce%x00%B", roots[0]) != b"\0".join([name, email, name, email, ROOT_MESSAGE + b"\n"]):
        failures.append("commit %s: the root is not the rules' first public commit" % roots[0].decode()[:12])

    tip = git(repo, "ls-tree", "-r", "-z", "main").split(b"\0")
    tip_files = [line.split(b"\t", 1) for line in tip if line]
    for r in rules.head_denying:
        for meta, path in tip_files:
            name = path.decode("utf-8", "replace")
            if meta.split()[1] == b"blob" and r.covers(name):
                data = git(repo, "cat-file", "blob", meta.split()[2])
                if r.regex.search(data):
                    failures.append("tip %s: rules line %d" % (name, r.line))

    print("public-copy: checked %d commits, %d blobs, %d paths" % (commits, len(pairs), len(paths)))
    if failures:
        for f in failures:
            print("public-copy: FOUND " + f)
        print("public-copy: DENY-LIST FAILED, %d findings: nothing here may be published" % len(failures))
        return 1
    print("public-copy: deny-list clean")
    return 0


def main(argv):
    if len(argv) == 4 and argv[1] == "linearize":
        linearize(argv[2], argv[3])
        return 0
    if len(argv) == 5 and argv[1] == "filter":
        filter_history(argv[2], argv[3], argv[4])
        return 0
    if len(argv) == 4 and argv[1] == "verify":
        return verify(argv[2], argv[3])
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
