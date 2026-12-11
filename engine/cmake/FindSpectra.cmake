# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Locates the Spectra headers as the target Spectra::Spectra, for the eigenproblems of vibration modes.

find_path(Spectra_INCLUDE_DIR Spectra/SymGEigsShiftSolver.h)

include(FindPackageHandleStandardArgs)
find_package_handle_standard_args(Spectra REQUIRED_VARS Spectra_INCLUDE_DIR)

if(Spectra_FOUND AND NOT TARGET Spectra::Spectra)
  add_library(Spectra::Spectra INTERFACE IMPORTED)
  target_include_directories(Spectra::Spectra SYSTEM INTERFACE "${Spectra_INCLUDE_DIR}")
endif()
