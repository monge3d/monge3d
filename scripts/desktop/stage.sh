#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage (in the toolchain container): scripts/desktop/stage.sh <win32-x64|linux-x64> <folder>
# Lays out the desktop shell in <folder>, without the engine: the official Electron build pinned in
# scripts/windows/deps.lock with its executable renamed Monge3D.exe or monge3d, the main process and preload under
# resources/app/, the interface built by vite in resources/app/ui/, BUILD.txt and the licence texts.
# The caller puts the engine in resources/app/engine/. No step runs a program of the target
# platform, so a Windows folder is made on Linux without wine.
set -euo pipefail
platform="${1:?platform}"
stage="${2:?folder}"
die() { printf 'error: %s\n' "$1" >&2; exit 1; }
case "$platform" in
  win32-x64) key=ELECTRON_WIN32_X64_ZIP_SHA256 exe=electron.exe program=Monge3D.exe ;;
  linux-x64) key=ELECTRON_LINUX_X64_ZIP_SHA256 exe=electron program=monge3d ;;
  *) die "unknown platform $platform" ;;
esac

lock_value() {
  sed -n '/^# --- section: desktop shell runtime/,/^# --- end section: desktop shell runtime/p' /work/scripts/windows/deps.lock |
    sed -n "s/^$1=//p"
}
version="$(lock_value ELECTRON_VERSION)"
sha="$(lock_value "$key")"
[ -n "$version" ] && [ -n "$sha" ] || die "ELECTRON_VERSION or $key missing from scripts/windows/deps.lock"

# The download goes into a directory of its own, checked before anything in it is read.
name="electron-v$version-$platform"
downloads="/work/build/desktop/downloads/$name"
if ! { [ -f "$downloads/$name.zip" ] && printf '%s  %s\n' "$sha" "$downloads/$name.zip" | sha256sum -c --quiet - >/dev/null 2>&1; }; then
  rm -rf "$downloads"
  mkdir -p "$downloads"
  echo "download $name.zip"
  base="https://github.com/electron/electron/releases/download/v$version"
  curl -fsSL --proto '=https' -o "$downloads/SHASUMS256.txt" "$base/SHASUMS256.txt"
  curl -fsSL --proto '=https' -o "$downloads/$name.zip" "$base/$name.zip"
fi
[ -r "$downloads/SHASUMS256.txt" ] || die "no $downloads/SHASUMS256.txt: the cached download is incomplete, delete $downloads and run again"
listed="$(awk -v file="*$name.zip" '$2 == file { print $1 }' "$downloads/SHASUMS256.txt")"
[ "$listed" = "$sha" ] || die "the Electron release lists $listed for $name.zip, deps.lock pins $sha"
printf '%s  %s\n' "$sha" "$downloads/$name.zip" | sha256sum -c --quiet - || die "$name.zip does not match its SHA-256"
echo "ok    electron $version $platform"

[ -r /work/.build-info.json ] || die "no /work/.build-info.json: run scripts/build-info on the host first"
build_line="$(jq -r '"Monge3D \(if .version then "\(.version) " else "" end)build \(.number)\(if .dirty then "+" else "" end), \(.date), commit \(.commit)"' /work/.build-info.json)"
app_version="$(jq -r '.version // "0.0.\(.number)"' /work/.build-info.json)"

rm -rf "$stage"
mkdir -p "$stage"
# zipfile keeps no Unix mode: the executable bits are taken from the entries' external attributes.
python3 -I -c '
import os, sys, zipfile
archive, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(archive) as z:
    for info in z.infolist():
        target = os.path.realpath(os.path.join(out, info.filename))
        if not target.startswith(os.path.realpath(out) + os.sep):
            sys.exit("unsafe path in archive: " + info.filename)
        z.extract(info, out)
        mode = info.external_attr >> 16 & 0o777
        if mode and not info.is_dir():
            os.chmod(target, mode)
' "$downloads/$name.zip" "$stage"
mv "$stage/$exe" "$stage/$program"
rm -f "$stage/resources/default_app.asar" "$stage/version"
mkdir -p "$stage/licenses/ui" "$stage/resources/app/engine"
mv "$stage/LICENSE" "$stage/licenses/electron-LICENSE.txt"
mv "$stage/LICENSES.chromium.html" "$stage/licenses/chromium-LICENSES.html"
printf '%s\r\n' "$build_line" >"$stage/BUILD.txt"

app="$stage/resources/app"
jq -n --arg version "$app_version" \
  '{name: "monge3d", productName: "Monge3D", version: $version, license: "AGPL-3.0-or-later", type: "module", main: "main.mjs"}' \
  >"$app/package.json"
cp /work/packaging/desktop/preload.cjs /work/packaging/desktop/splashPreload.cjs /work/packaging/desktop/batchPreload.cjs /work/packaging/desktop/mcpPreload.cjs "$app/"
if [ "$platform" = win32-x64 ]; then
  sed 's/$/\r/' /work/packaging/desktop/monge3d-batch.cmd >"$stage/monge3d-batch.cmd"
else
  install -m 755 /work/packaging/desktop/monge3d-batch.sh "$stage/monge3d-batch"
fi
node /work/scripts/desktop/icons.mjs /work/packaging/linux/monge3d.svg "$app"

pnpm --dir /work/ui install --frozen-lockfile >/dev/null
mkdir -p /work/build/desktop
pnpm --dir /work/ui run build --outDir "$app/ui" --emptyOutDir >/work/build/desktop/ui-build.log 2>&1 ||
  { tail -n 30 /work/build/desktop/ui-build.log; die "the interface did not build"; }
echo "ok    interface"

if [ "$platform" = win32-x64 ]; then
  # resedit rewrites the resource section in JavaScript, so no program of the target platform runs.
  (cd /work/ui && node --input-type=module -e '
import { readFileSync, writeFileSync } from "node:fs";
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit";
const [exePath, icoPath] = process.argv.slice(1);
const exe = NtExecutable.from(readFileSync(exePath));
const resources = NtExecutableResource.from(exe);
const icons = Data.IconFile.from(readFileSync(icoPath)).icons.map((item) => item.data);
const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
if (groups.length === 0) throw new Error("no icon group in " + exePath);
for (const group of groups) Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons);
resources.outputResource(exe);
writeFileSync(exePath, Buffer.from(exe.generate()));
' "$stage/$program" "$app/icon.ico")
  echo "ok    icon of $program"
fi

# The main process and the modules it shares with the development server, as one file.
bundle="/work/build/desktop/main-bundle-$platform"
(cd /work/ui && node --input-type=module -e '
import { build } from "vite";
await build({
  configFile: false,
  logLevel: "warn",
  build: {
    ssr: process.argv[1],
    outDir: process.argv[2],
    emptyOutDir: true,
    target: "node22",
    rollupOptions: { external: ["electron"], output: { format: "es", entryFileNames: "main.mjs" } },
  },
});
' /work/packaging/desktop/main.mjs "$bundle")
mv "$bundle/main.mjs" "$app/main.mjs"
rm -rf "$bundle"
echo "ok    main process"

cp /work/LICENSES/AGPL-3.0-or-later.txt "$stage/licenses/Monge3D-AGPL-3.0-or-later.txt"
cp /work/LICENSES/GPL-3.0-only.txt "$stage/licenses/osifont-GPL-3.0-only.txt"
cp /work/LICENSES/Font-exception-2.0.txt "$stage/licenses/osifont-Font-exception-2.0.txt"
cp /work/LICENSES/OFL-1.1.txt "$stage/licenses/ibm-plex-OFL-1.1.txt"
cp /work/engine/fonts/LiberationSans-LICENSE.txt "$stage/licenses/LiberationSans-OFL-1.1.txt"
cp /work/scripts/windows/THIRD-PARTY.txt "$stage/licenses/THIRD-PARTY.txt"
node /work/scripts/desktop/ui-licenses.mjs "$stage/licenses"
echo "ok    staged $stage ($build_line)"
