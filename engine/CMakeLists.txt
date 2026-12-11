# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
list(APPEND CMAKE_MODULE_PATH "${CMAKE_CURRENT_SOURCE_DIR}/cmake")
# A build folder configured in another image keeps that image's library paths in its cache, which
# the finds below would trust: they are looked up again whenever the prefix of the image changes.
if(NOT "$ENV{CMAKE_PREFIX_PATH}" STREQUAL "${MONGE3D_DEPS_PREFIX}")
  get_cmake_property(_cached CACHE_VARIABLES)
  foreach(_var IN LISTS _cached)
    if(_var MATCHES "^(OCCT|Netgen|NETGEN)_")
      unset(${_var} CACHE)
    endif()
  endforeach()
  set(MONGE3D_DEPS_PREFIX "$ENV{CMAKE_PREFIX_PATH}" CACHE INTERNAL "")
endif()
find_package(OCCT REQUIRED)
# A Linux package carries Open CASCADE and Netgen beside the engine (scripts/linux/package); in the
# build tree the run path CMake adds finds them in the image's prefix.
if(UNIX)
  set(CMAKE_BUILD_RPATH "\$ORIGIN/lib")
endif()

find_library(SLVS_LIBRARY NAMES slvs REQUIRED)
find_path(SLVS_INCLUDE_DIR slvs.h REQUIRED)
find_package(nlohmann_json 3 REQUIRED)

# osifont is compiled into the engine as bytes, so that an exported PDF embeds the font the
# interface draws with, whatever directory the engine runs from.
set(OSIFONT_FILE "${PROJECT_SOURCE_DIR}/ui/public/fonts/osifont.ttf")
set(OSIFONT_SOURCE "${CMAKE_CURRENT_BINARY_DIR}/osifont_data.cpp")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${OSIFONT_FILE}")
file(READ "${OSIFONT_FILE}" osifont_hex HEX)
string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," osifont_bytes "${osifont_hex}")
file(WRITE "${OSIFONT_SOURCE}.in" "#include <span>\nstd::span<const unsigned char> osifontBytes();\nnamespace {\nconst unsigned char data[] = {${osifont_bytes}};\n}\nstd::span<const unsigned char> osifontBytes() { return data; }\n")
configure_file("${OSIFONT_SOURCE}.in" "${OSIFONT_SOURCE}" COPYONLY)

# Liberation Sans is compiled in the same way: the font a text of a part is written in by default.
set(TEXT_FONT_FILE "${CMAKE_CURRENT_SOURCE_DIR}/fonts/LiberationSans-Regular.ttf")
set(TEXT_FONT_SOURCE "${CMAKE_CURRENT_BINARY_DIR}/liberation_sans_data.cpp")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${TEXT_FONT_FILE}")
file(READ "${TEXT_FONT_FILE}" text_font_hex HEX)
string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," text_font_bytes "${text_font_hex}")
file(WRITE "${TEXT_FONT_SOURCE}.in" "#include <span>\nstd::span<const unsigned char> liberationSansBytes();\nnamespace {\nconst unsigned char data[] = {${text_font_bytes}};\n}\nstd::span<const unsigned char> liberationSansBytes() { return data; }\n")
configure_file("${TEXT_FONT_SOURCE}.in" "${TEXT_FONT_SOURCE}" COPYONLY)

add_library(kernel STATIC src/kernel_occt.cpp src/kernel_sweep.cpp src/kernel_modify.cpp src/kernel_step.cpp src/kernel_step_pmi.cpp src/kernel_stl.cpp src/kernel_3mf.cpp src/kernel_sync.cpp src/kernel_sheet.cpp src/kernel_rib.cpp src/kernel_surface.cpp src/kernel_varoffset.cpp src/kernel_varoffsetface.cpp src/kernel_shaping.cpp src/kernel_faceblend.cpp src/kernel_conicblend.cpp src/kernel_overflow.cpp src/kernel_fill.cpp src/kernel_curve.cpp src/kernel_drawing.cpp src/kernel_section.cpp src/sketch_solver.cpp src/sketch_spline.cpp src/kernel_curvature.cpp src/kernel_nearest.cpp src/kernel_thread.cpp
            src/expressions.cpp src/features.cpp src/features_datum.cpp src/features_wire.cpp src/features_sync.cpp src/features_sheet.cpp src/features_form.cpp src/features_rib.cpp src/features_sheetmetal.cpp src/features_link.cpp src/standards.cpp src/document.cpp src/facets.cpp src/materials.cpp src/visual_materials.cpp src/session.cpp
            src/kernel_place.cpp src/kernel_seams.cpp src/assembly.cpp src/assembly_constraints.cpp src/assembly_solver.cpp src/mass.cpp src/assembly_links.cpp src/assembly_patterns.cpp src/assembly_sets.cpp src/session_assembly.cpp src/session_files.cpp src/session_family.cpp src/session_library.cpp src/fastener_tables.cpp src/session_import.cpp src/session_links.cpp src/drawing.cpp src/drawing_sheets.cpp src/drawing_dimensions.cpp src/session_drawing.cpp src/session_animation.cpp
            src/drawing_export.cpp src/drawing_frame.cpp src/drawing_pdf.cpp src/drawing_dxf.cpp src/drawing_section.cpp src/drawing_break.cpp src/drawing_tolerance.cpp src/drawing_annotations.cpp src/drawing_notes.cpp src/drawing_symbols.cpp src/drawing_sketch.cpp src/dxf_import.cpp "${OSIFONT_SOURCE}")
target_sources(kernel PRIVATE src/curvature.cpp)
target_sources(kernel PRIVATE src/font_outline.cpp src/features_text.cpp "${TEXT_FONT_SOURCE}")
target_sources(kernel PRIVATE src/drawing_holes.cpp src/drawing_hole_analysis.cpp src/drawing_tables.cpp)
target_sources(kernel PRIVATE src/select_query.cpp src/select_nearest.cpp src/face_finder.cpp src/pmi.cpp)
target_sources(kernel PRIVATE src/kernel_interruption.cpp src/loaded_modules.cpp)
target_sources(kernel PRIVATE src/drawing_partslist.cpp src/drawing_table.cpp src/drawing_revisions.cpp src/drawing_crosshatch.cpp src/drawing_shading.cpp)
target_sources(kernel PRIVATE src/simulation_study.cpp src/session_simulation.cpp src/simulation_glue.cpp)
target_include_directories(kernel PUBLIC include)
find_package(Threads REQUIRED)
target_link_libraries(kernel PUBLIC nlohmann_json::nlohmann_json PRIVATE OCCT::OCCT "${SLVS_LIBRARY}" Threads::Threads)
target_include_directories(kernel SYSTEM PRIVATE "${SLVS_INCLUDE_DIR}")
target_compile_options(kernel PRIVATE -Wall -Wextra -Wpedantic)
if(WIN32)
  # The Windows test build links a static libslvs, which carries mimalloc: these
  # are the system libraries mimalloc calls.
  target_link_libraries(kernel PRIVATE bcrypt psapi advapi32)
endif()

# The simulation: meshing through the mesher program, linear statics on its meshes. It knows no
# geometry library. Without the linear algebra libraries it is built without a solver, and without
# Netgen there is no mesher: studies are kept, and meshing and solving are refused in words.
find_package(Eigen)
find_package(AMGCL)
find_package(CHOLMOD)
find_package(Spectra)
find_package(Netgen)
add_library(simulation STATIC src/simulation/mesh.cpp src/simulation/check.cpp src/simulation/solve.cpp src/simulation/thermal.cpp src/simulation/glue.cpp)
target_include_directories(simulation PRIVATE src)
target_link_libraries(simulation PRIVATE nlohmann_json::nlohmann_json Threads::Threads)
target_compile_options(simulation PRIVATE -Wall -Wextra -Wpedantic)
if(Eigen_FOUND AND AMGCL_FOUND AND CHOLMOD_FOUND)
  target_compile_definitions(simulation PRIVATE MONGE3D_SOLVER)
  target_link_libraries(simulation PRIVATE Eigen::Eigen AMGCL::AMGCL CHOLMOD::CHOLMOD)
  if(Spectra_FOUND)
    target_link_libraries(simulation PRIVATE Spectra::Spectra)
  endif()
  # AMGCL's builtin backend runs its setup and products on OpenMP threads (decision 383); without
  # OpenMP it is serial.
  find_package(OpenMP COMPONENTS CXX)
  if(OpenMP_CXX_FOUND AND WIN32)
    # -fopenmp at link time makes ld prefer libgomp.dll.a, hence a libgomp-1.dll import; the static
    # archive is linked by path instead (GCC runtime exception).
    execute_process(COMMAND ${CMAKE_CXX_COMPILER} -print-file-name=libgomp.a
      OUTPUT_VARIABLE MONGE3D_LIBGOMP_A OUTPUT_STRIP_TRAILING_WHITESPACE)
    target_compile_options(simulation PRIVATE ${OpenMP_CXX_FLAGS})
    target_link_libraries(simulation PRIVATE "${MONGE3D_LIBGOMP_A}" Threads::Threads)
  elseif(OpenMP_CXX_FOUND)
    target_link_libraries(simulation PRIVATE OpenMP::OpenMP_CXX)
  endif()
  if(CHOLMOD_OPENBLAS_LIBRARY)
    target_compile_definitions(simulation PRIVATE MONGE3D_OPENBLAS)
  endif()
else()
  message(STATUS "simulation: no solver (Eigen ${Eigen_FOUND}, AMGCL ${AMGCL_FOUND}, CHOLMOD ${CHOLMOD_FOUND})")
endif()
target_link_libraries(kernel PRIVATE simulation)
if(Netgen_FOUND)
  add_executable(mesher mesher/main.cpp mesher/heal.cpp)
  set_target_properties(mesher PROPERTIES OUTPUT_NAME "${PROJECT_NAME}-mesher")
  target_link_libraries(mesher PRIVATE Netgen::nglib nlohmann_json::nlohmann_json Threads::Threads)
  # A static nglib already carries OCCT::OCCT; naming it here too would put the toolkits before nglib.
  if(NOT (WIN32 AND Netgen_NGLIB_LIBRARY MATCHES "\\.a$"))
    target_link_libraries(mesher PRIVATE OCCT::OCCT)
  endif()
  target_compile_options(mesher PRIVATE -Wall -Wextra -Wpedantic)
  if(Netgen_HAS_OCC_SECOND_ORDER)
    target_compile_definitions(mesher PRIVATE MONGE3D_MESHER_OCC_SECOND_ORDER)
  endif()
else()
  message(STATUS "simulation: no mesher, Netgen with its Open CASCADE interface not found")
endif()

add_executable(engine app/main.cpp)
set_target_properties(engine PROPERTIES OUTPUT_NAME "${PROJECT_NAME}-engine")
target_link_libraries(engine PRIVATE kernel)
target_compile_options(engine PRIVATE -Wall -Wextra -Wpedantic)
target_compile_definitions(engine PRIVATE ENGINE_VERSION="${PROJECT_VERSION}")

add_subdirectory(tools/mesh_spike)
add_subdirectory(tools/step_parts)
# The timing tool reads its peak memory through `getrusage`, which Windows lacks.
if(NOT WIN32)
  add_subdirectory(tools/import_timing)
  add_subdirectory(tools/solver_bench)
endif()

if(BUILD_TESTING)
  find_package(Catch2 3 REQUIRED)
  add_executable(kernel_tests tests/kernel_test.cpp tests/curvature_test.cpp tests/sketch_test.cpp tests/sketch_spline_test.cpp tests/sketch_ellipse_test.cpp tests/document_test.cpp tests/session_test.cpp
                 tests/modeling_test.cpp tests/bodies_test.cpp tests/history_test.cpp tests/sketch_relations_test.cpp tests/sketch_mechanism_test.cpp
                 tests/additions_test.cpp tests/defects_test.cpp tests/synchronous_test.cpp tests/sheet_test.cpp tests/surface_edit_test.cpp tests/global_shaping_test.cpp tests/surface_sections_test.cpp tests/surface_fill_test.cpp tests/surface_mesh_test.cpp tests/form_test.cpp tests/thread_test.cpp tests/rib_test.cpp tests/sheetmetal_test.cpp tests/sheetmetal_contour_test.cpp tests/sheetmetal_bend_test.cpp tests/pattern_test.cpp tests/partdata_test.cpp tests/blend_test.cpp tests/blend_options_test.cpp tests/rational_measure_test.cpp tests/features_table_test.cpp tests/wireframe_test.cpp tests/reference_test.cpp tests/wireframe_use_test.cpp tests/counter_review_test.cpp tests/selection_rules_test.cpp tests/feature_sets_test.cpp
                 tests/assembly_test.cpp tests/stl_import_test.cpp tests/assembly_constraints_test.cpp tests/assembly_review_test.cpp tests/assembly_corpus_test.cpp tests/review2_test.cpp
                 tests/context_test.cpp tests/wave_test.cpp tests/leftovers_test.cpp tests/links_review_test.cpp tests/layers_test.cpp
                 tests/embedded_test.cpp tests/arrangement_test.cpp tests/synchronous_cases_test.cpp tests/moveface_consume_test.cpp tests/direct_edits_test.cpp tests/drawing_test.cpp tests/drawing_document_test.cpp tests/drawing_dimension_test.cpp tests/drawing_export_test.cpp tests/drawing_frame_test.cpp tests/drawing_annotation_test.cpp tests/drawing_section_test.cpp tests/drawing_assembly_test.cpp tests/drawing_break_test.cpp tests/drawing_reassociate_test.cpp tests/drawing_sketch_test.cpp)
  target_sources(kernel_tests PRIVATE tests/drawing_holes_test.cpp tests/materials_test.cpp tests/centre_of_mass_test.cpp tests/visual_materials_test.cpp tests/pattern_batch_test.cpp)
  target_sources(kernel_tests PRIVATE tests/drawing_partslist_test.cpp tests/units_test.cpp)
  target_sources(kernel_tests PRIVATE tests/raster_image_test.cpp tests/reference_data_test.cpp)
  target_sources(kernel_tests PRIVATE tests/sketch_projection_test.cpp tests/replay_resume_test.cpp tests/hole_sketch_test.cpp)
  target_sources(kernel_tests PRIVATE tests/drawing_crosshatch_test.cpp tests/import_test.cpp tests/drawing_shading_test.cpp tests/frozen_body_test.cpp)
  target_sources(kernel_tests PRIVATE tests/step_assembly_test.cpp tests/replace_component_test.cpp tests/make_unique_test.cpp tests/component_pattern_edit_test.cpp tests/nested_pattern_test.cpp tests/component_properties_test.cpp tests/component_clipboard_test.cpp tests/body_clipboard_test.cpp tests/assembly_cut_test.cpp tests/faceblend_test.cpp)
  target_sources(kernel_tests PRIVATE tests/select_query_test.cpp tests/select_nearest_test.cpp tests/face_finder_test.cpp tests/measure_test.cpp tests/pmi_test.cpp tests/step_pmi_test.cpp tests/sheetmetal_drawing_test.cpp)
  target_sources(kernel_tests PRIVATE tests/sheetmetal_unbend_test.cpp tests/sheetmetal_hem_test.cpp tests/sheetmetal_corner_test.cpp)
  target_sources(kernel_tests PRIVATE tests/work_part_move_test.cpp)
  target_sources(kernel_tests PRIVATE tests/fault_test.cpp tests/mesh_test.cpp tests/bare_face_test.cpp tests/synth_step_test.cpp tests/big_assembly_test.cpp tests/timing_test.cpp tests/edit_time_limit.cpp)
  target_sources(kernel_tests PRIVATE tests/sketch_expressions_test.cpp tests/assembly_close_test.cpp tests/part_files_test.cpp tests/interpart_expressions_test.cpp tests/refresh_test.cpp)
  target_sources(kernel_tests PRIVATE tests/animation_test.cpp tests/deformable_test.cpp tests/part_family_test.cpp tests/fastener_library_test.cpp)
  target_sources(kernel_tests PRIVATE tests/interruption_test.cpp tests/direct_corpus_test.cpp tests/offset_input_test.cpp tests/imported_blend_test.cpp tests/blend_rescue_test.cpp tests/blend_overflow_test.cpp)
  target_sources(kernel_tests PRIVATE tests/exchange_test.cpp)
  target_sources(kernel_tests PRIVATE tests/text_test.cpp)
  target_sources(kernel_tests PRIVATE tests/step_parts_test.cpp tests/sequence_test.cpp)
  target_sources(kernel_tests PRIVATE tests/simulation_test.cpp tests/thermal_test.cpp tests/thermal_stress_test.cpp tests/glue_test.cpp tests/contact_test.cpp tests/close_test.cpp)
  # The mesher's healing needs only the geometry library: it is tested without Netgen.
  target_sources(kernel_tests PRIVATE mesher/heal.cpp)
  if(TARGET mesher)
    add_dependencies(kernel_tests mesher)
  endif()
  # The solver of assemblies is tested as such, beside an oracle built on the solver of sketches.
  target_include_directories(kernel_tests PRIVATE src mesher)
  target_include_directories(kernel_tests SYSTEM PRIVATE "${SLVS_INCLUDE_DIR}")
  target_link_libraries(kernel_tests PRIVATE kernel step_parts_lib OCCT::OCCT Catch2::Catch2WithMain "${SLVS_LIBRARY}")
  # Bench tool, not a gate: writes a synthetic STEP assembly for the big-assembly measurements.
  add_executable(synth_step tests/synth_step_main.cpp)
  set_target_properties(synth_step PROPERTIES OUTPUT_NAME "synth-step")
  target_link_libraries(synth_step PRIVATE OCCT::OCCT)
  target_compile_options(synth_step PRIVATE -Wall -Wextra -Wpedantic)
  include(Catch)
  # A test that hangs holds the build lock of the whole machine until ctest gives up on it.
  catch_discover_tests(kernel_tests PROPERTIES TIMEOUT 300)
  # Read by ctest after the discovered list, which it amends.
  set_property(DIRECTORY APPEND PROPERTY TEST_INCLUDE_FILES "${CMAKE_CURRENT_SOURCE_DIR}/tests/long_tests.cmake")
endif()
