#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Downloads the STEP campaign corpus named by manifest.tsv into an untracked cache.

Usage: python3 -I engine/tools/campaign/fetch.py [--cache DIR] [--only PREFIX] [--pin | --check]

Each manifest line is `id class sha256 url member licence attribution`, tab separated. `member`
is `-` for a file served alone, or its path inside the archive at `url` (zip or 7z). A file is
kept at `<cache>/<id>.step` once its SHA-256 matches; a mismatch is deleted and reported.
`--pin` writes the SHA-256 of the lines that have `-` into the manifest instead of checking it.
Archives stay in `<cache>/archives/` but the ABC chunk (1.6 GB), removed once its files are out.
7z archives need the `7z` program, absent from the toolchain image: fetch on a machine that
has it, the cache travels to the bench with the worktree (scripts/remote, `campaign`).
Nothing here is ever committed: the cache directory is ignored by git.
"""
import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
MANIFEST = os.path.join(HERE, "manifest.tsv")
# Removed after extraction: too large to keep for 100 of its 10000 files.
TRANSIENT = ("abc/",)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def read_manifest():
    header, rows = [], []
    with open(MANIFEST, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line or line.startswith("#"):
                header.append(line)
                continue
            cols = line.split("\t")
            if len(cols) != 7:
                sys.exit(f"manifest: {len(cols)} columns instead of 7: {line[:80]}")
            rows.append(cols)
    return header, rows


def download(url, dest):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    part = dest + ".part"
    req = urllib.request.Request(url, headers={"User-Agent": "monge3d-corpus"})
    with urllib.request.urlopen(req, timeout=120) as r, open(part, "wb") as out:
        shutil.copyfileobj(r, out, 1 << 20)
    os.replace(part, dest)


def archive_name(url):
    # NYU serves every chunk as `.../retrieve`: the chunk is named in the manifest line's id.
    return hashlib.sha256(url.encode()).hexdigest()[:16]


def extract(archive, members, cache, ids):
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as z:
            for member, ident in zip(members, ids):
                dest = os.path.join(cache, ident + ".step")
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with z.open(member) as src, open(dest, "wb") as out:
                    shutil.copyfileobj(src, out)
        return
    seven = shutil.which("7z") or shutil.which("7za")
    if not seven:
        sys.exit("fetch: a 7z archive and no 7z program here: fetch on a machine that has one")
    with tempfile.TemporaryDirectory(dir=cache) as tmp:
        listing = os.path.join(tmp, "list.txt")
        with open(listing, "w", encoding="utf-8") as f:
            f.write("\n".join(members) + "\n")
        out = os.path.join(tmp, "out")
        subprocess.run([seven, "x", "-y", "-o" + out, archive, "@" + listing], check=False,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for member, ident in zip(members, ids):
            got = os.path.join(out, member)
            if os.path.exists(got):
                dest = os.path.join(cache, ident + ".step")
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                shutil.move(got, dest)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=os.path.join(HERE, "..", "..", "..", ".corpus"))
    ap.add_argument("--only", default="")
    ap.add_argument("--pin", action="store_true")
    ap.add_argument("--check", action="store_true", help="verify the cache, download nothing")
    args = ap.parse_args()
    cache = os.path.abspath(args.cache)
    header, rows = read_manifest()
    todo = [r for r in rows if r[0].startswith(args.only)]
    missing = [] if args.check else [r for r in todo if not os.path.exists(os.path.join(cache, r[0] + ".step"))]
    by_url = {}
    for r in missing:
        by_url.setdefault(r[3], []).append(r)
    for url, group in by_url.items():
        if group[0][4] == "-":
            for r in group:
                print(f"fetch {r[0]}", flush=True)
                download(url, os.path.join(cache, r[0] + ".step"))
            continue
        archive = os.path.join(cache, "archives", archive_name(url))
        if not os.path.exists(archive):
            print(f"fetch archive {url} for {len(group)} files", flush=True)
            download(url, archive)
        extract(archive, [r[4] for r in group], cache, [r[0] for r in group])
        if group[0][0].startswith(TRANSIENT):
            os.remove(archive)
    bad = 0
    for r in todo:
        path = os.path.join(cache, r[0] + ".step")
        if not os.path.exists(path):
            print(f"missing {r[0]}")
            bad += 1
            continue
        digest = sha256(path)
        if args.pin and r[2] == "-":
            r[2] = digest
        elif digest != r[2]:
            print(f"sha256 mismatch {r[0]}: removed")
            os.remove(path)
            bad += 1
    if args.pin:
        with open(MANIFEST, "w", encoding="utf-8") as f:
            f.write("\n".join(header) + "\n" if header else "")
            f.write("".join("\t".join(r) + "\n" for r in rows))
    print(f"corpus: {len(todo) - bad} of {len(todo)} files in {cache}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
