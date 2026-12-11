# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Locates the Eigen headers as the target Eigen::Eigen. Eigen's own package configuration is not used,
# so that every dependency of the simulation is found the same way.

find_path(Eigen_INCLUDE_DIR signature_of_eigen3_matrix_library PATH_SUFFIXES eigen3)

include(FindPackageHandleStandardArgs)
find_package_handle_standard_args(Eigen REQUIRED_VARS Eigen_INCLUDE_DIR)

if(Eigen_FOUND AND NOT TARGET Eigen::Eigen)
  add_library(Eigen::Eigen INTERFACE IMPORTED)
  target_include_directories(Eigen::Eigen SYSTEM INTERFACE "${Eigen_INCLUDE_DIR}")
endif()
