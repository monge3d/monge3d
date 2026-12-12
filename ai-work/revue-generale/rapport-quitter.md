# Quitting without saving (desktop build)

Bug: closing the main window of the installed program quit at once, losing changes no file held.

## Done
- `packaging/desktop/quit.mjs` (new, wired in `main.mjs`): once the page says it listens (`monge3d:close-listening`), the main window's `close` and the app's `before-quit` are held and the page is sent `monge3d:close-requested` (window restored and focused). The page answers `monge3d:quit`, which allows and closes. A page that never listened, stopped (`render-process-gone`) or is unresponsive does not hold the close. Holding `before-quit` keeps the floating windows after a Cancel of a system quit.
- Page (`ui/src/app/saveParts.ts`, `guardQuitting` called from `App.tsx`): `askBeforeExit` reuses the Close All Parts list with every part open, title Exit, buttons Save and Exit / Exit Without Saving / Cancel. Nothing to save: quits at once. A refused or failed save, or a cancelled member Save As, does not quit. A second close while the question is open or while Save and Exit writes does nothing. Refused during a sketch with changes, as Close All is. If the engine cannot list the files, the question comes with no row (Save and Exit disabled) so Exit Without Saving is still there.
- Browser: `beforeunload` guard (not on the desktop, where it would cancel the close silently), from the tabs' dirty flags (`unsavedChanges`). `ui/dev/capture.js` accepts the browser's question so the scenarios' reloads go on.
- French strings added; DECISIONS.md: Shape line of the desktop shell and decision 193 amended (no new number).
- Tests: `ui/src/app/saveParts.exit.test.ts` (11), `ui/dev/desktopQuit.test.js` (5); scenario `exitprogram` (fake shell + browser guard); `packaging/desktop/smoke.mjs` now closes the window, expects Exit, a second close, Cancel, then Exit Without Saving and the process exit.

## Gates
- lint --changed: ok. test (local bench): GREEN, engine 1720, ui 3277.
- Captures ok and looked at: exitprogram, closeall, saveparts, assemblyclose, labels, restart, windows, autosave.

## Not verified
- The real Electron close (close box, Alt+F4, OS quit, logoff) and the extended `smoke.mjs`: they need a staged desktop build; not run here.
- The the Windows bench bench was unreachable; gates ran on the local bench.
