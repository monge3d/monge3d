# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Helpers for the scripts that run inside the toolchain container.

LOG_DIR=/work/.logs
mkdir -p "$LOG_DIR"

# Runs a step quietly: one line when it passes, a digest of its log when it fails.
# The full output is always kept in $LOG_DIR.
step() {
  local name="$1" log="$LOG_DIR/$1.log"
  shift
  if "$@" >"$log" 2>&1; then
    printf 'ok    %s\n' "$name"
    return 0
  fi
  printf 'FAIL  %s  (full log: .logs/%s.log)\n' "$name" "$name"
  digest "$log"
  return 1
}

# Compiler output is dominated by template notes; the first error of each file is
# what a reader needs. Test and sanitizer verdicts are kept line by line. A log
# with none of these falls back to its tail.
digest() {
  local errors
  errors="$(sed 's/\x1b\[[0-9;]*m//g' "$1" | grep -v '✓' | grep -E '(^|[^[:alnum:]])(error|Error|ERROR)[: ]|FAILED|undefined reference|\*\*\*(Failed|Exception)|^SUMMARY: |×|AssertionError' \
    | awk '{ key = match($0, /^[^ :]+:[0-9]+:/) ? substr($0, 1, index($0, ":") - 1) : $0 } !seen[key]++' \
    | head -n 25)"
  if [ -n "$errors" ]; then
    printf '%s\n' "$errors" | sed 's/^/      /'
  else
    tail -n 25 "$1" | sed 's/^/      /'
  fi
}

ui_install() {
  if [ -f /work/ui/pnpm-lock.yaml ]; then
    pnpm --dir /work/ui install --frozen-lockfile
  else
    pnpm --dir /work/ui install
  fi
}
