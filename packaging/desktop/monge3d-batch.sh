#!/bin/sh
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# monge3d-batch <journal.js or .py> [--params name=value ...] [--save] [--report <file>] <part files...>
# Runs Monge3D without a window; the exit status is 0 when every part ran.
here=$(dirname "$(readlink -f "$0")")
exec "$here/monge3d" --ozone-platform=headless --batch "$@"
