// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LlmShell } from "./llm/completer";
import type { ToolBridge } from "./llm/serve";
import type { SplashEvent } from "./splash/sequence";

export interface FileFilter {
  name: string;
  /** Without the dot; `*` for every file. */
  extensions: string[];
}

/** What the desktop shell gives the page (`packaging/desktop/preload.cjs`); absent in a browser. */
export interface DesktopShell {
  readonly platform: "win32" | "linux" | "darwin";
  /** The path chosen in the system's Open dialog, or null when it was cancelled. */
  openFile(options?: { title?: string; filters?: FileFilter[] }): Promise<string | null>;
  /** The path chosen in the system's Save dialog, or null when it was cancelled. */
  saveFile(options?: { title?: string; defaultPath?: string; filters?: FileFilter[] }): Promise<string | null>;
  /** The work folder and the search folders, absolute; only the user chooses them, in a system dialog. */
  folders(): Promise<Folders>;
  chooseWorkFolder(): Promise<Folders>;
  /** `refused` says why the folder chosen was not added. */
  addSearchFolder(): Promise<Folders & { refused?: string }>;
  removeSearchFolder(folder: string): Promise<Folders>;
  /** Whether a search folder is also searched below its own level. */
  setSearchSubfolders?(folder: string, below: boolean): Promise<Folders>;
  /** Where the members of the reuse library are written, for every work folder. */
  chooseLibraryFolder?(): Promise<Folders>;
  /** Every other path is relative to the work folder, with `/`. Null when there is no such file. */
  readPart(path: string): Promise<string | null>;
  /** The size of a part, STEP, IGES or STL file in those folders; null when there is none. */
  modelInfo?(path: string): Promise<{ size: number } | null>;
  /** Such a file's bytes, whatever its size. */
  readModel?(path: string): Promise<Uint8Array>;
  /** The part files of the work folder, then of each search folder unless `searchFolders` is false, whose `id` is one of those wanted: by identity. */
  findParts(wanted: { part: string; name: string }[], options?: { searchFolders?: boolean }): Promise<Record<string, PartFile>>;
  /** A part file chosen in the system's Open dialog; `added`, its folder made a search folder. */
  pickPart(title?: string): Promise<(PartFile & { added?: string }) | null>;
  /** File > Open: outside the work folder, `path` is the file name and `folder` waits for `adoptOpenedFolder`. */
  openPart(title?: string): Promise<(PartFile & { inWork: boolean; folder: string; file: string }) | null>;
  /** The real path of a file dropped on the page (`webUtils.getPathForFile`), or an empty string when it has none. */
  pathOfFile?(file: File): string;
  /** Like `openPart`, for a `.mprt` file already chosen by a drop. */
  openPath(path: string): Promise<(PartFile & { inWork: boolean; folder: string; file: string }) | null>;
  /** Part files the system asks to open (a double click in the file explorer, the command line of this or a later launch); `openPath` accepts them. */
  onOpenFiles?(callback: (paths: string[]) => void): void;
  /** The recent files list as the page wrote it, in the user data folder; null when none was saved. The shell also tells it to the system's recent documents. */
  readRecent?(): Promise<string | null>;
  writeRecent?(text: string): Promise<void>;
  /** Whether each file still exists and the picture it carries (base64 PNG); `openPath` accepts these files. */
  recentInfo?(paths: string[]): Promise<{ path: string; missing: boolean; thumbnail: string | null }[]>;
  /** Makes the folder of the file last opened the work folder. */
  adoptOpenedFolder(): Promise<Folders>;
  /** Writes inside the work folder only, leaves first; a file that is not this part is never overwritten. */
  writeParts(files: { path: string; content: string; part: string }[]): Promise<{ written: string[]; error?: string }>;
  /** Export Assembly: into a folder chosen in the system's dialog, paths relative to it; null when cancelled. */
  exportParts?(files: { path: string; content: string; part: string }[]): Promise<{ folder: string; written: string[]; error?: string } | null>;
  /** Removes these member files of the work folder, each only while it holds the same member as `kept`, its copy in the standard parts folder. */
  removeParts?(files: { path: string; part: string; kept: string }[]): Promise<{ removed: string[] }>;
  /** The `.js` files at the top of the work folder, by name. */
  listJournals?(): Promise<string[]>;
  readJournal?(name: string): Promise<string | null>;
  writeJournal?(name: string, content: string): Promise<void>;
  /** The macro buttons' saved text, in the user's settings folder; null when none was saved. */
  readMacroButtons?(): Promise<string | null>;
  writeMacroButtons?(text: string): Promise<void>;
  /** What the page loaded as it started, which the shell shows in its splash window. */
  startup?(event: SplashEvent): void;
  /** Kept for the next start of the shell, which then asks Chromium for the high-performance graphics card or not. */
  setHighPerformanceGpu?(on: boolean): Promise<void>;
  /** Starts the program again with these part files open; the page has offered to save what changed first. */
  restart?(files: string[]): Promise<void>;
  /** Once called, a close of the main window or a quit of the program is held and `callback` asked in its place. */
  onCloseRequested?(callback: () => void): void;
  /** Closes the main window, and so quits, without asking again. */
  quit?(): Promise<void>;
  /** The graphics adapters Chromium found, the one it draws with marked. */
  graphicsCards?(): Promise<GraphicsAdapter[]>;
  /** The work area of every screen, in screen coordinates. */
  screens?(): Promise<{ x: number; y: number; width: number; height: number }[]>;
  /**
   * Moves or sizes the window of a dialog dragged out of the main one, by the name the page opened it
   * under, in screen coordinates. The page's own `moveTo` is kept on the screen of the main window.
   */
  placeDialog?(name: string, bounds: { x?: number; y?: number; width?: number; height?: number }): void;
  /** Windows only: what Chromium draws through, OpenGL or Direct3D 11; a choice counts from the next start. */
  graphicsInterface?(): Promise<GraphicsInterface>;
  setGraphicsInterface?(chosen: GraphicsInterface): Promise<void>;
  /** One line for the shell's log file in its user data, `desktop.log`. */
  log?(line: string): void;
  /** Called after the window is restored, shown or maximized; returns the function that stops listening. */
  onWindowShown?(callback: () => void): () => void;
  /** Heard only by a shell started with `--gpu-report`: what the ray trace probe measured; the shell then writes its report and quits. */
  probeResult?(result: unknown): void;
  /** Different at each start of the program, the same across reloads of its window. */
  launch?(): Promise<string>;
  /** Where a `--mcp --attach` client calls the window's tools. */
  mcp?: ToolBridge;
  /** The language model endpoint of the conversation panel. */
  llm?: LlmShell;
}

export type GraphicsInterface = "gl" | "d3d11";

export interface GraphicsAdapter {
  name: string;
  active: boolean;
}

export interface Folders {
  work: string | null;
  search: string[];
  /** The search folders also searched below their own level, nearest first. */
  subfolders?: string[];
  /** The standard parts folder, absolute, and as a path relative to the work folder: null when none reaches it. */
  library?: string;
  libraryLink?: string | null;
}

export interface PartFile {
  path: string;
  content: string;
}

export const desktop: DesktopShell | undefined = (globalThis as { monge3dDesktop?: DesktopShell }).monge3dDesktop;
