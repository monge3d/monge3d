# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests that take most of the common limit alone under the sanitizers (decision 676).
set_tests_properties(
  "Describing 20000 occurrences, flat and in rows, takes a time that grows with them"
  "a cantilever of two glued halves still bends as the whole beam on a finer mesh"
  PROPERTIES TIMEOUT 900)
