// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// What a journal sees: its whole body runs inside an async function given these three.
import type { JournalApi } from "./api";

export declare const part: JournalApi;
export declare function print(...values: unknown[]): void;
export declare const console: { log: typeof print; info: typeof print; warn: typeof print; error: typeof print };
