/* SPDX-FileCopyrightText: 2026 Monge3D contributors */
/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Stands for the POSIX header that METIS, compiled into CHOLMOD, includes without using it there
   (its timers are left out of CHOLMOD); mingw-w64 has none. Seen only by the SuiteSparse build of
   scripts/windows/build-engine.sh. */
#pragma once
