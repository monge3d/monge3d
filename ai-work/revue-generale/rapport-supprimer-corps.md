# Delete Body in the interface

**Done.** The engine's `deleteBody` feature now has a command: Home > Feature > More > Trim > Delete Body, and in the Command Finder (French "Supprimer le corps"). The dialog has one Body block, Select Body, multiple bodies, by view, Part Navigator or list. Nothing is inferred and there is no Settings block, because the reference names no options. The preview draws the part without the bodies. While the preview is on, the picked bodies are not highlighted; otherwise the highlight would draw them over it. OK adds "Delete Body (n)" with its own icon. Edit Parameters reopens it. Suppress brings the bodies back. A later feature on a deleted body fails with "the body it was applied to no longer exists". Edit > Delete on bodies alone now points to Delete Body. The engine deletes a body named twice once instead of refusing.

**Tests.**
- `bodies_test.cpp`, three blocks with two deleted, asserts:
  - the remaining body's count, volume, faces, edges and validity;
  - undo and redo;
  - suppression;
  - Scale Body and Offset Face on deleted bodies fail;
  - Unite is refused;
  - deleting every body works;
  - the refusals.
- A round-trip case in `features.test.ts`.
- Scenario `deletebody`: pick by view and by navigator, result preview, OK, reopen, suppress, a later feature fails.

**Left.**
- The help page `commands/delete-body` has no picture yet. `scripts/help-shots` needs Pillow, which is on neither the host nor the build image. The page is listed in `awaitingPicture` and the shot `delete-body-preview` of `deletebody` is ready to cut.
- The ribbon place is unverified (the reference gives none).
- The decision is headed NNN, like the other pending lots.
