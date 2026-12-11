#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
set -uo pipefail
. "$(dirname "$0")/common.sh"
preset="${1:-dev}"

step "configure-$preset" cmake --preset "$preset" || exit 1
step "build-$preset" cmake --build --preset "$preset" || exit 1
