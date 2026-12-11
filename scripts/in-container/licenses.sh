#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Fails when a dependency shipped with the UI carries a licence outside the
# allowlist. Adding an entry is a deliberate act: check AGPL compatibility first.
set -euo pipefail
allowed='["MIT","ISC","BSD-2-Clause","BSD-3-Clause","Apache-2.0","MPL-2.0","0BSD","CC0-1.0","BlueOak-1.0.0","AGPL-3.0-or-later"]'
report="$(pnpm --dir /work/ui licenses list --prod --json)"
printf '%s' "$report" | jq -r 'to_entries[] | "\(.key): \(.value | map(.name) | unique | join(", "))"'
rejected="$(printf '%s' "$report" | jq -r --argjson allowed "$allowed" 'keys - $allowed | .[]')"
if [ -n "$rejected" ]; then
  printf 'licence not in the allowlist: %s\n' $rejected >&2
  exit 1
fi
