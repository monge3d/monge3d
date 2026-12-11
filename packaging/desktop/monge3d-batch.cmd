@echo off
rem SPDX-FileCopyrightText: 2026 Monge3D contributors
rem SPDX-License-Identifier: AGPL-3.0-or-later
rem
rem monge3d-batch <journal.js or .py> [--params name=value ...] [--save] [--report <file>] <part files...>
rem A program without a console writes nowhere a console sees: its report is shown from a file.
setlocal
set "report=%TEMP%\monge3d-batch-%RANDOM%%RANDOM%.txt"
"%~dp0Monge3D.exe" --batch %* --report "%report%"
set "code=%ERRORLEVEL%"
if exist "%report%" (
  type "%report%"
  del "%report%"
)
exit /b %code%
