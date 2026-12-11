// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The command line of a restarted shell, apart from Electron so that it is tested anywhere.

const MAX_FILES = 200;

/**
 * The part files the page asks to reopen: strings naming `.mprt` files, no more than `MAX_FILES`.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
export function reopenFiles(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((file) => typeof file === "string" && /\.mprt$/i.test(file)).slice(0, MAX_FILES);
}

/**
 * The arguments of the relaunch: those of this start without the part files it was launched with,
 * then the parts that were open.
 *
 * @param {readonly string[]} argv `process.argv`
 * @param {readonly string[]} files
 * @returns {string[]}
 */
export function relaunchArguments(argv, files) {
  return [...argv.slice(1).filter((arg) => arg.startsWith("-") || !/\.mprt$/i.test(arg)), ...files];
}
