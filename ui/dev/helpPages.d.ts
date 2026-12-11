// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Plugin } from "vite";

import type { HelpIndex } from "../src/help/search";

export function helpRoot(): string;
export function readHelp(root?: string): HelpIndex;
export function helpPages(root?: string): Plugin;
