#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Usage: bash scripts/server/smoke.sh <image>
# Runs on the machine that holds the image built from docker/Dockerfile.server (`scripts/remote
# server` sends it there on stdin). Checks that the server refuses to start without a token, then
# starts it with the settings of the compose example of docs/SELF-HOSTING.md, without any network
# nor published port, and from inside the container: without the cookie the page, the engine and a
# connection upgrade are refused, a wrong token too; with it the page loads and the engine answers
# `hello`. Removes only its own container.
set -uo pipefail
image="${1:?image}"
name="monge3d-server-smoke-$$"
fail() { printf 'FAIL  %s\n' "$1" >&2; docker logs "$name" 2>&1 | tail -n 20 >&2; exit 1; }
trap 'docker rm -f "$name" >/dev/null 2>&1' EXIT

run=(--init --user 10001:10001 --read-only --tmpfs /tmp:size=1g,mode=1777
  --cap-drop ALL --security-opt no-new-privileges:true --pids-limit 512 --cpus 2 --memory 6g
  --network none --label org.monge3d.project=monge3d)

out="$(docker run --rm "${run[@]}" "$image" 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && grep -q 'MONGE3D_SERVER_TOKEN' <<<"$out" || fail "started without a token (exit $rc): $out"
echo "ok    refuses to start without a token"

token="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
docker run -d --name "$name" "${run[@]}" -e MONGE3D_SERVER_TOKEN="$token" "$image" >/dev/null || fail "the container did not start"
for _ in $(seq 1 50); do
  docker logs "$name" 2>&1 | grep -q 'listening on' && break
  sleep 0.2
done
docker logs "$name" 2>&1 | grep -q 'listening on 0.0.0.0:8080' || fail "the server does not listen"
echo "ok    listens"

docker exec -i "$name" node --input-type=module - <<'EOF' || fail "the checks through the server failed"
import http from "node:http";
const base = "http://127.0.0.1:8080";
const origin = { Origin: base };
const token = process.env.MONGE3D_SERVER_TOKEN;
let failed = false;
function send(path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(base + path, { method, headers });
    request.on("response", (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    request.on("upgrade", (response, socket) => (socket.destroy(), resolve({ status: 101, headers: response.headers, body: Buffer.alloc(0) })));
    request.on("error", reject);
    request.end(body);
  });
}
function check(label, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${ok ? "" : ` ${detail}`}`);
  if (!ok) failed = true;
}
// A Call frame as the page sends it: request id, operation 1, then the JSON padded to 4 bytes.
const json = Buffer.from(JSON.stringify({ method: "hello", params: {} }));
const hello = Buffer.alloc(12 + Math.ceil(json.length / 4) * 4);
hello.writeUInt32LE(1, 0);
hello.writeUInt16LE(1, 4);
hello.writeUInt32LE(json.length, 8);
json.copy(hello, 12);
const upgrade = { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", ...origin };

let answer = await send("/");
check("page refused without the cookie", answer.status === 303 && answer.headers.location === "/login", answer.status);
answer = await send("/engine", { method: "POST", headers: origin, body: hello });
check("engine refused without the cookie", answer.status === 401, answer.status);
answer = await send("/engine", { headers: upgrade });
check("upgrade refused without the cookie", answer.status !== 101 && answer.status >= 400, answer.status);
const form = { ...origin, "Content-Type": "application/x-www-form-urlencoded" };
answer = await send("/login", { method: "POST", headers: form, body: "token=wrong-token-of-some-length" });
check("wrong token refused", answer.status === 403 && !answer.headers["set-cookie"], answer.status);
answer = await send("/login", { method: "POST", headers: { "Content-Type": form["Content-Type"], Origin: "https://elsewhere.example" }, body: `token=${token}` });
check("login from another site refused", answer.status === 403, answer.status);

answer = await send("/login", { method: "POST", headers: form, body: `token=${encodeURIComponent(token)}` });
const cookie = String(answer.headers["set-cookie"]?.[0] ?? "").split(";")[0];
check("login with the token", answer.status === 303 && cookie.startsWith("monge3d_session="), answer.status);
answer = await send("/", { headers: { Cookie: cookie } });
check("page served with the cookie", answer.status === 200 && answer.body.toString().includes("<script") && answer.headers["content-security-policy"] !== undefined, answer.status);
const script = /src="(\/assets\/[^"]+\.js)"/.exec(answer.body.toString())?.[1];
answer = script ? await send(script, { headers: { Cookie: cookie } }) : { status: 0 };
check("interface script served", answer.status === 200, `${script} ${answer.status}`);
answer = await send("/engine", { headers: { ...upgrade, Cookie: cookie } });
check("upgrade refused with the cookie", answer.status !== 101 && answer.status >= 400, answer.status);
answer = await send("/engine", { method: "POST", headers: { Cookie: cookie }, body: hello });
check("engine request without Origin refused", answer.status === 403, answer.status);
answer = await send("/engine", { method: "POST", headers: { ...origin, Cookie: cookie }, body: hello });
const text = answer.body.toString("latin1");
check("engine answers hello", answer.status === 200 && text.includes('"geometryLibrary":"Open CASCADE'), `${answer.status} ${text.slice(0, 200)}`);
if (answer.status === 200) console.log(`      ${/\{.*\}/.exec(text)?.[0]}`);
process.exit(failed ? 1 : 0);
EOF
# The notices packaging/server/THIRD-PARTY.txt names.
notices="$(docker exec "$name" sh -c 'cd /opt/monge3d/licenses || exit 1
  for f in THIRD-PARTY.txt AGPL-3.0-or-later.txt LiberationSans-OFL-1.1.txt OpenCASCADE.LGPL-2.1.txt \
      Netgen.LGPL-2.1.txt node-LICENSE.txt system-packages.txt ui/pyodide.txt pyodide/CPython-PSF-2.0.txt \
      pyodide/CPython-LICENSE.txt pyodide/Emscripten-LICENSE.txt nlohmann-json3-dev.copyright.txt; do
    [ -s "$f" ] || { echo "missing $f"; exit 1; }
  done
  [ -s ../ui/pyodide/pyodide.asm.wasm ] || { echo "no ui/pyodide"; exit 1; }
  grep -q contact@monge3d.org THIRD-PARTY.txt || { echo "no source offer"; exit 1; }
  echo "$(ls ui | wc -l) interface packages, $(wc -l <system-packages.txt) system packages"')" \
  || fail "licence notices: $notices"
echo "ok    licence notices: $notices"
uid="$(docker exec "$name" id -u)"
[ "$uid" = 10001 ] || fail "the server runs as uid $uid"
echo "ok    runs as uid 10001"
docker stop -t 10 "$name" >/dev/null || fail "the server did not stop"
code="$(docker inspect -f '{{.State.ExitCode}}' "$name")"
[ "$code" = 0 ] || fail "the server ended with $code on SIGTERM"
echo "ok    stops on SIGTERM"
docker image inspect -f 'size {{.Size}}' "$image" | awk '{ printf "ok    image size %.0f MB\n", $2 / 1e6 }'
