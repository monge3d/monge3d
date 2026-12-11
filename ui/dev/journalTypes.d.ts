// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Plugin } from "vite";

import type { JournalTypes } from "../src/macro/complete";

export function journalDeclarations(): string;
export function readJournalTypes(file?: string): JournalTypes;
export function journalTypes(file?: string): Plugin;
