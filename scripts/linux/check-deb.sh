#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage, as root in a clean container of a supported release (Debian 12 or 13, Ubuntu 24.04 or
# later): check-deb.sh <monge3d_*.deb>
# Installs the package as a user would, with apt, then checks that every library the engine, the
# mesher, the libraries they carry and the shell need is there, that the engine answers `hello` over
# its standard streams, and that it meshes and solves a thermal study by its direct and its iterative
# solver, and a modal one.
set -euo pipefail
deb="${1:?package}"
die() { printf 'FAIL  %s\n' "$1" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null
cp "$deb" /tmp/ && apt-get install -y -qq "/tmp/${deb##*/}" >/tmp/apt.log 2>&1 \
  || { tail -n 20 /tmp/apt.log; die "apt could not install ${deb##*/}"; }
. /etc/os-release
echo "ok    apt install on $PRETTY_NAME: $(dpkg-query -W -f '${Package} ${Version}, ${Installed-Size} KiB installed' monge3d)"

for f in /opt/monge3d/monge3d /opt/monge3d/resources/app/engine/monge3d-engine /opt/monge3d/resources/app/engine/monge3d-mesher \
  /opt/monge3d/resources/app/engine/lib/*.so* /opt/monge3d/chrome_crashpad_handler /opt/monge3d/*.so*; do
  missing="$(ldd "$f" | grep 'not found' || true)"
  [ -z "$missing" ] || die "$f: $missing"
done
echo "ok    ldd: no library missing"

# One Call frame (operation 1): u32 size, u32 id, u16 operation, u16 0, string JSON padded to 4 bytes.
json='{"method":"hello","params":{}}'
reply="$( { printf '\x2c\0\0\0\x01\0\0\0\x01\0\0\0\x1e\0\0\0'; printf '%s\0\0' "$json"; } |
  timeout 30 /opt/monge3d/resources/app/engine/monge3d-engine --serve | tr -d '\0' | grep -ao '{.*}' || true)"
case "$reply" in *'"geometryLibrary":"Open CASCADE '*) echo "ok    hello: $reply" ;; *) die "no answer to hello: $reply" ;; esac

# One Call frame to the engine on fd 4, then the frames from fd 3 up to the response of that id,
# progress frames (status 2) skipped; the result JSON is left in $reply.
le32() { printf "\\x$(printf %02x $(($1 & 255)))\\x$(printf %02x $(($1 >> 8 & 255)))\\x$(printf %02x $(($1 >> 16 & 255)))\\x$(printf %02x $(($1 >> 24)))"; }
rpc_id=0 reply=
rpc() {
  local json="$1" pad size id status
  rpc_id=$((rpc_id + 1))
  pad=$(((4 - ${#json} % 4) % 4))
  { le32 $((12 + ${#json} + pad)); le32 "$rpc_id"; printf '\x01\0\0\0'; le32 "${#json}"; printf '%s' "$json"; head -c "$pad" /dev/zero; } >&4
  while :; do
    size="$(dd bs=4 count=1 iflag=fullblock status=none <&3 | od -An -tu4 | tr -d ' ')"
    [ -n "$size" ] || die "the engine stopped answering $json"
    dd bs="$size" count=1 iflag=fullblock status=none <&3 >/tmp/frame
    id="$(od -An -tu4 -N4 /tmp/frame | tr -d ' ')"
    status="$(od -An -tu2 -j4 -N2 /tmp/frame | tr -d ' ')"
    [ "$id" = "$rpc_id" ] && [ "$status" != 2 ] && break
  done
  reply="$(tail -c +13 /tmp/frame | tr -d '\0')"
  [ "$status" = 0 ] || { tail -n 5 /tmp/engine.err >&2; die "refused $json: $reply"; }
}
field() { grep -o "\"$1\":[^,}]*" <<<"$reply" | head -n 1 | cut -d: -f2- | tr -d '"'; }

# A 100 x 20 x 20 mm steel slab between 373.15 K and 293.15 K: q = k dT / L = 50 x 80 / 0.1 W/m²
# exactly, the profile being linear. MONGE3D_DIRECT_LIMIT=1 sends the second solve to AMGCL.
simulate() {
  coproc ENGINE { env "$@" /opt/monge3d/resources/app/engine/monge3d-engine --serve 2>/tmp/engine.err; }
  exec 3<&"${ENGINE[0]}" 4>&"${ENGINE[1]}"
  rpc_id=0
  rpc '{"method":"doc.create","params":{"name":"Slab"}}'
  local doc; doc="$(field doc)"
  rpc '{"method":"feature.add","params":{"doc":'"$doc"',"type":"block","params":{"dx":100,"dy":20,"dz":20}}}'
  rpc '{"method":"material.save","params":{"doc":'"$doc"',"material":{"name":"Bench steel","category":"Steel","density":7850,"youngsModulus":210e9,"poissonRatio":0.3,"thermalExpansion":12e-6,"thermalConductivity":50,"color":[0.5,0.5,0.5]}}}'
  rpc '{"method":"material.assign","params":{"doc":'"$doc"',"part":true,"material":"Bench steel"}}'
  rpc '{"method":"study.save","params":{"doc":'"$doc"',"study":{"name":"Wall","type":"thermal","mesh":{"size":5},"constraints":[{"name":"Hot","type":"temperature","faces":["box:1:xmin"],"temperature":373.15},{"name":"Cold","type":"temperature","faces":["box:1:xmax"],"temperature":293.15}],"loads":[]}}}'
  rpc '{"method":"solve.run","params":{"doc":'"$doc"',"study":"Wall"}}'
  thermal="$reply"
  rpc '{"method":"study.save","params":{"doc":'"$doc"',"study":{"name":"Modes","type":"modal","mesh":{"size":5},"modes":{"count":8},"constraints":[],"loads":[]}}}'
  rpc '{"method":"solve.run","params":{"doc":'"$doc"',"study":"Modes"}}'
  modal="$reply"
  exec 3<&- 4>&-
  kill "$ENGINE_PID" 2>/dev/null || true
}
check_thermal() {
  reply="$thermal"
  local method flux; method="$(field method)"
  flux="$(grep -o '"heatFlux":{[^}]*}' <<<"$reply" | grep -o '"max":[^,}]*' | cut -d: -f2)"
  [ "$method" = "$1" ] || die "thermal solved by ${method:-nothing}, not $1: ${reply:0:400}"
  awk -v q="$flux" 'BEGIN { exit !(q != "" && (q - 40000 < 4 && 40000 - q < 4)) }' \
    || die "thermal by $1: heat flux $flux W/m², not 40000"
  echo "ok    thermal study by $1: heat flux $flux W/m² (40000 exact)"
}
simulate
check_thermal cholmod
reply="$modal"
[ "$(field type)" = modal ] && [ "$(field rigidModes)" = 6 ] || die "modal study: ${reply:0:400}"
freq="$(grep -o '"frequency":[^,}]*' <<<"$reply" | sed -n 7p | cut -d: -f2)"
awk -v f="$freq" 'BEGIN { exit !(f > 1000) }' || die "modal study: first elastic mode at ${freq:-nothing} Hz"
echo "ok    modal study: 6 rigid modes, first elastic one at $freq Hz"
simulate MONGE3D_DIRECT_LIMIT=1
check_thermal amg-cg

for f in /usr/share/applications/monge3d.desktop /usr/share/mime/packages/monge3d-part.xml \
  /usr/share/thumbnailers/monge3d.thumbnailer /usr/share/icons/hicolor/scalable/apps/monge3d.svg \
  /usr/bin/monge3d /usr/bin/monge3d-thumbnailer /usr/share/doc/monge3d/copyright /opt/monge3d/licenses/THIRD-PARTY.txt; do
  [ -e "$f" ] || die "missing $f"
done
grep -q 'application/x-monge3d-part' /usr/share/mime/types 2>/dev/null || echo "note  the MIME database was not refreshed (shared-mime-info trigger)"
echo "ok    menu entry, icon, MIME type, thumbnailer, notices"
