// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Force-included before every engine translation unit of the Windows build
// (preset windows-release). Open CASCADE headers pull in <windows.h>, whose
// minwindef.h defines `near` and `far` as empty macros, which breaks ordinary
// identifiers of the engine. <windows.h> is included once here, after
// Standard_Macro.hxx has switched off what it can (NOGDI, NOMINMAX, ...), so that
// its include guard keeps the macros undefined below. Targets that do not see
// Open CASCADE (the executable's `main`) skip it.
#pragma once
#if defined(_WIN32) && __has_include(<Standard_Macro.hxx>)
#include <Standard_Macro.hxx>
#include <windows.h>
#undef near
#undef far
#endif
